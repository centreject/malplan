import { expect, test } from "vitest";
import { TOMBSTONE_KEEP_MS, TOMBSTONE_TTL_MS } from "./compact";
import { parseLog } from "./schema";
import { copyInto, MemoryBackend, Outbox, PRUNE_AFTER_MS, SyncStore } from "./store";

const DAY = 24 * 60 * 60 * 1000;

/** Devices sharing one folder, each with its own adjustable clock. */
function setup() {
  const backend = new MemoryBackend();
  const clocks = new Map<string, number>();

  const device = async (id: string, start: number) => {
    clocks.set(id, start);

    const store = new SyncStore(backend, id, () => clocks.get(id) ?? 0);
    await store.load();

    return store;
  };

  const tick = (id: string, ms: number) => clocks.set(id, (clocks.get(id) ?? 0) + ms);

  return { backend, device, tick };
}

const item = async (store: SyncStore, id = "i1") => {
  await store.refresh();

  return store.entities().item.find((r) => r.id === id)?.fields;
};

test("files: one log per device plus one snapshot", async () => {
  const { backend, device } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 1000);
  await a.set("item", "i1", "title", "x");
  await b.set("item", "i1", "done", ["done"]);
  await a.compact();

  expect((await backend.list()).toSorted()).toEqual(["log-A.jsonl", "log-B.jsonl", "snapshot.json"]);
});

test("A edits the time while B ticks done: both survive", async () => {
  const { device, tick } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 1000);
  await a.set("item", "i1", "title", "회의");
  await b.refresh();
  tick("A", 10);
  tick("B", 20);
  await a.set("item", "i1", "time", { kind: "exact", start: { h: 15, m: 0 } });
  await b.set("item", "i1", "done", ["done"]);

  const expected = { title: "회의", time: { kind: "exact", start: { h: 15, m: 0 } }, done: ["done"] };

  expect(await item(a)).toEqual(expected);
  expect(await item(b)).toEqual(expected);
});

test("concurrent edits to the same field resolve to the later ts, whatever the sync order", async () => {
  const { device } = setup();
  const b = await device("B", 2000);
  const a = await device("A", 1000);
  await b.set("item", "i1", "title", "B later");
  await a.set("item", "i1", "title", "A earlier"); // written after B, but older timestamp

  expect(await item(a)).toEqual({ title: "B later" });
  expect(await item(b)).toEqual({ title: "B later" });
});

test("own timestamps never go backwards, even if the clock does", async () => {
  const { device, tick } = setup();
  const a = await device("A", 1000);
  await a.set("item", "i1", "title", "first");
  tick("A", -500);
  await a.set("item", "i1", "title", "second");

  expect(await item(a)).toEqual({ title: "second" });
});

test("delete on A vs edit on B: decided by timestamp", async () => {
  const { device, tick } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 1000);
  await a.set("item", "i1", "title", "x");
  await b.refresh();

  // B edits offline before A's delete; it syncs afterwards but is older: stays deleted.
  tick("B", 5);
  await b.set("item", "i1", "note", "offline edit");
  tick("A", 10);
  await a.remove("item", "i1");

  expect(await item(a)).toBeUndefined();
  expect(await item(b)).toBeUndefined();

  // B edits again, now newer than the tombstone: the entity comes back with all fields.
  tick("B", 10);
  await b.set("item", "i1", "done", ["done"]);

  expect(await item(a)).toEqual({ title: "x", note: "offline edit", done: ["done"] });
});

test("compaction then further edits", async () => {
  const { backend, device, tick } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 1000);
  await a.set("item", "i1", "title", "x");
  await b.set("item", "i2", "title", "y");
  tick("A", 10);
  await a.compact();

  // Folded entries stay in A's own log for a while, then a load prunes them.
  expect(await backend.read("log-A.jsonl")).toContain("x");
  tick("A", PRUNE_AFTER_MS + 1);
  await a.load();
  expect(await backend.read("log-A.jsonl")).toBe("");

  tick("B", PRUNE_AFTER_MS + 30);
  await a.set("item", "i1", "place", "카페");
  await b.set("item", "i1", "title", "x2");

  for (const store of [a, b]) {
    expect(await item(store)).toEqual({ title: "x2", place: "카페" });
    expect(await item(store, "i2")).toEqual({ title: "y" });
  }

  // A fresh device sees the same state.
  const c = await device("C", 5000);

  expect(c.entities()).toEqual(a.entities());
});

test("compaction race: entries folded by another device are ignored, newer ones are not", async () => {
  const { backend, device, tick } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 1000);
  await b.set("item", "gone", "title", "b-old");
  tick("A", 10);
  await a.set("item", "i1", "title", "a");
  await a.remove("item", "gone");
  tick("B", 20);
  await b.set("item", "i2", "title", "b"); // B has now passed the tombstone
  tick("A", 20);
  await a.compact(); // folds B's entries and drops "gone"'s fields

  // A never writes B's log, so it still holds entries that are now in the snapshot...
  expect(await backend.read("log-B.jsonl")).toContain("b-old");
  expect(await backend.read("snapshot.json")).not.toContain("b-old");
  // ...but they are skipped on load; replaying them would resurrect "gone".
  expect(await item(a, "gone")).toBeUndefined();

  // B writes after A's compaction: newer ts, so it counts.
  tick("B", 20);
  await b.set("item", "i1", "note", "after");

  expect(await item(a)).toEqual({ title: "a", note: "after" });

  // Once they are old enough, B prunes entries already in the snapshot from its own log.
  tick("B", PRUNE_AFTER_MS);
  await b.load();

  expect(await backend.read("log-B.jsonl")).not.toContain("b-old");
  expect(await item(b)).toEqual({ title: "a", note: "after" });
  expect(await item(b, "gone")).toBeUndefined();
});

test("a device offline for a long time merges by edit time, not sync time", async () => {
  const { device, tick } = setup();
  const a = await device("A", 1000);
  const c = await device("C", 1000);
  await a.set("item", "i1", "title", "x");
  await a.set("item", "gone", "title", "to delete");
  await c.refresh();

  // C goes offline. Meanwhile A keeps working, deletes and compacts a month later.
  tick("A", 20);
  await a.set("item", "i1", "title", "A later");
  await a.remove("item", "gone");
  tick("A", 30 * DAY);
  await a.compact();

  // C edited offline at 1010; those edits reach the folder only now.
  tick("C", 10);
  await c.set("item", "i1", "title", "C offline");
  await c.set("item", "i1", "place", "집");
  tick("C", 40 * DAY);

  expect(await item(a)).toEqual({ title: "A later", place: "집" });
  expect(await item(c)).toEqual({ title: "A later", place: "집" });
  expect(await item(c, "gone")).toBeUndefined();
});

test("tombstones survive compaction while a known device lags; fields go after 90 days, the mark after a year", async () => {
  const { backend, device, tick } = setup();
  const a = await device("A", 1000);
  const c = await device("C", 1000);
  await c.set("item", "x", "title", "C was here"); // C is a known device that then goes quiet
  tick("A", 10);
  await a.set("item", "i1", "title", "x");
  await a.remove("item", "i1");
  tick("A", 10);
  await a.compact();

  expect(await backend.read("snapshot.json")).toContain("_deleted");

  tick("A", TOMBSTONE_TTL_MS);
  await a.compact();

  expect(await backend.read("snapshot.json")).toContain("_deleted");
  expect(await backend.read("snapshot.json")).not.toContain('"value":"x"');

  tick("A", TOMBSTONE_KEEP_MS);
  await a.compact();

  expect(await backend.read("snapshot.json")).not.toContain("_deleted");
  expect(await item(c, "x")).toEqual({ title: "C was here" });
});

test("a corrupt log line is skipped and reported; other changes still load", async () => {
  const { backend, device } = setup();
  const a = await device("A", 1000);
  await a.set("item", "i1", "title", "x");
  await backend.append("log-A.jsonl", "{broken\n");
  await a.set("item", "i1", "place", "p");

  const b = await device("B", 2000);

  expect(b.entities().item).toEqual([{ id: "i1", fields: { title: "x", place: "p" } }]);
  expect(b.errors).toHaveLength(1);
  expect(b.errors[0]).toMatch(/^log-A\.jsonl line 2:/);
});

test("a corrupt snapshot is reported and never overwritten by compaction", async () => {
  const { backend, device } = setup();
  await backend.write("snapshot.json", "{oops");

  const a = await device("A", 1000);

  expect(a.errors).toHaveLength(1);
  await expect(a.compact()).rejects.toThrow(/snapshot/);
  expect(await backend.read("snapshot.json")).toBe("{oops");
});

test("compactIfDue: only the designated device (smallest id) compacts, and only past the threshold", async () => {
  const { backend, device, tick } = setup();
  const a = await device("a", 1_000);
  const b = await device("b", 1_000);

  for (let i = 0; i < 5; i++) {
    tick("a", 10);
    await a.set("item", `i${i}`, "title", `t${i}`);
  }

  // No snapshot yet: a device compacts only once its own entries are a day old (see the joining-device test).
  tick("a", DAY);
  await b.load();
  expect(await b.compactIfDue(3)).toBe(false);
  expect(await a.compactIfDue(100)).toBe(false);
  expect(await a.compactIfDue(3)).toBe(true);
  expect(await backend.read("snapshot.json")).toBeDefined();
  expect(a.entities().item).toHaveLength(5);
});

test("a device that just joined and sees logs but no snapshot yet does not compact", async () => {
  // The cloud has delivered B's log to the new device A, but not snapshot.json, which alone holds B's older items.
  const { backend, device, tick } = setup();
  const b = await device("b", 1_000_000);

  for (let i = 0; i < 5; i++) {
    tick("b", 10);
    await b.set("item", `i${i}`, "title", `t${i}`);
  }

  const a = await device("a", 1_000_100);

  await a.set("item", "mine", "title", "방금 추가");
  expect(await a.compactIfDue(3)).toBe(false);
  expect(await backend.read("snapshot.json")).toBeUndefined();

  // A day on with still no snapshot, there never was one: A may write the first.
  tick("a", DAY);
  expect(await a.compactIfDue(3)).toBe(true);
});

test("a snapshot that disappears or breaks between reads keeps the last good one, and nothing is compacted", async () => {
  const { backend, device, tick } = setup();
  const a = await device("a", 1_000_000);

  await a.set("item", "old", "title", "스냅샷에만 남은 항목");
  await a.compact();
  // Past the grace, A prunes its folded entry: the item now lives only in snapshot.json.
  tick("a", PRUNE_AFTER_MS + DAY);
  await a.refresh();
  expect(await backend.read("log-a.jsonl")).toBe("");

  for (const broken of [undefined, "{half writ"]) {
    if (broken === undefined) {
      backend.files.delete("snapshot.json");
    } else {
      await backend.write("snapshot.json", broken);
    }

    await a.refresh();
    expect(a.entities().item.map((entity) => entity.id)).toEqual(["old"]);
    expect(a.errors.join()).toContain("snapshot.json");
    expect(await a.compactIfDue(0)).toBe(false);
  }
});

test("setMany writes all fields with one append, in strictly increasing ts, and they reload", async () => {
  const backend = new MemoryBackend();
  let appends = 0;
  const append = backend.append.bind(backend);

  backend.append = async (name, line) => {
    appends += 1;
    await append(name, line);
  };

  const a = new SyncStore(backend, "A", () => 1000);
  await a.load();
  await a.setMany([
    { entity: "item", id: "i1", field: "title", value: "x" },
    { entity: "item", id: "i1", field: "place", value: "p" },
    { entity: "item", id: "i2", field: "_deleted", value: true },
  ]);

  expect(appends).toBe(1);

  const ts = ((await backend.read("log-A.jsonl")) ?? "").trim().split("\n").map((line) => JSON.parse(line).ts);

  expect(ts).toEqual([1000, 1001, 1002]);
  expect(await item(a)).toEqual({ title: "x", place: "p" });
  expect(await item(a, "i2")).toBeUndefined();
});

test("merging into a folder that has its own snapshot keeps what this device had compacted", async () => {
  const from = new MemoryBackend();
  const a = new SyncStore(from, "A", () => 1000);
  await a.load();
  await a.set("item", "i1", "title", "compacted in the old folder");
  await a.compact();
  await a.set("item", "i2", "title", "still in the old log");

  const to = new MemoryBackend();
  const b = new SyncStore(to, "B", () => 2000);
  await b.load();
  await b.set("item", "i3", "title", "already in the new folder");
  await b.compact();

  await copyInto(from, to);

  const merged = new SyncStore(to, "B", () => 3000);
  await merged.load();

  expect(merged.entities().item.map((r) => r.id)).toEqual(["i1", "i2", "i3"]);
  expect(merged.errors).toEqual([]);
});

test("merging folders refuses to overwrite a corrupt snapshot", async () => {
  const from = new MemoryBackend();
  const to = new MemoryBackend();
  await from.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 0, seen: {}, entities: [] }));
  await to.write("snapshot.json", "{ cut short");

  await expect(copyInto(from, to)).rejects.toThrow("corrupt");
  expect(await to.read("snapshot.json")).toBe("{ cut short");
});

/** A folder where some files cannot be read (a copy still locked by the cloud client, an odd name): only plain names read. */
class DesktopNames extends MemoryBackend {
  override async read(name: string) {
    if (!/^[\w.-]+$/.test(name)) {
      throw new Error(`invalid sync file name: ${name}`);
    }

    return super.read(name);
  }
}

test("a copy of a log that cannot be read is skipped, so loading still works", async () => {
  const backend = new DesktopNames();
  const a = new SyncStore(backend, "A", () => 1000);
  await a.load();
  await a.set("item", "i1", "title", "x");
  backend.files.set("log-A (1).jsonl", backend.files.get("log-A.jsonl") ?? "");
  backend.files.set("새 텍스트 문서.txt", "memo");

  const b = new SyncStore(backend, "B", () => 2000);
  await b.load();

  expect(b.entities().item.find((r) => r.id === "i1")?.fields.title).toBe("x");
});

test("a merge copies only sync files, not whatever else the folder holds", async () => {
  const from = new MemoryBackend();
  const a = new SyncStore(from, "A", () => 1000);
  await a.load();
  await a.set("item", "i1", "title", "x");
  from.files.set("새 텍스트 문서.txt", "memo");
  from.files.set("log-A (1).jsonl", "");

  const to = new DesktopNames();
  await copyInto(from, to);

  expect([...to.files.keys()]).toEqual(["log-A.jsonl"]);
});

test("first-run defaults never override the folder they are merged into", async () => {
  const { backend: shared, device } = setup();
  const a = await device("A", 5000);
  await a.set("category", "work", "name", "회사");
  await a.set("category", "contest", "name", "공모전");
  await a.set("category", "work", "name", "직장");
  await a.remove("category", "contest");
  // The tombstone is purged here, so only the defaults' age can keep 공모전 from coming back.
  await a.compact();

  const local = new MemoryBackend();
  const b = new SyncStore(local, "B", () => 9000);
  await b.load();
  await b.seed([
    { entity: "category", id: "work", field: "name", value: "회사" },
    { entity: "category", id: "contest", field: "name", value: "공모전" },
  ]);
  await b.set("item", "i9", "title", "B에서 만든 일정");
  await copyInto(local, shared);

  const merged = new SyncStore(shared, "A", () => 10_000);
  await merged.load();
  const categories = merged.entities().category;

  expect(categories.find((r) => r.id === "work")?.fields.name).toBe("직장");
  expect(categories.find((r) => r.id === "contest")).toBeUndefined();
  expect(merged.entities().item.find((r) => r.id === "i9")?.fields.title).toBe("B에서 만든 일정");
});

test("defaults merged into an empty folder are kept", async () => {
  const local = new MemoryBackend();
  const b = new SyncStore(local, "B", () => 9000);
  await b.load();
  await b.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);

  const empty = new MemoryBackend();
  await copyInto(local, empty);
  const merged = new SyncStore(empty, "B", () => 10_000);
  await merged.load();

  expect(merged.entities().category.find((r) => r.id === "work")?.fields.name).toBe("회사");
});

/** A folder that refuses appends while `locked` (OneDrive or NAS holding the file). */
class LockableFolder extends MemoryBackend {
  locked = true;

  override async append(name: string, line: string) {
    if (this.locked) {
      throw new Error("locked");
    }

    return super.append(name, line);
  }
}

test("writes that fail stay in the outbox and go out on the next flush", async () => {
  const backend = new LockableFolder();
  const store = new SyncStore(backend, "A", () => 1000);
  await store.load();
  const outbox = new Outbox();

  outbox.add([{ entity: "item", id: "i1", field: "title", value: "x" }], 1000);
  await expect(outbox.flush(store)).rejects.toThrow("locked");
  expect(outbox.size).toBe(1);

  backend.locked = false;
  await outbox.flush(store);
  await store.refresh();

  expect(outbox.size).toBe(0);
  expect(store.entities().item.find((r) => r.id === "i1")?.fields.title).toBe("x");
});

test("with no store yet (still loading or switching folders), writes wait in the outbox", async () => {
  const outbox = new Outbox();

  outbox.add([{ entity: "item", id: "i1", field: "title", value: "x" }], 1000);
  await outbox.flush(undefined);

  expect(outbox.size).toBe(1);
});

test("a write saved on a retry keeps its edit time, so a later edit elsewhere still wins", async () => {
  const { device, tick } = setup();
  const a = await device("A", 1000);
  const b = await device("B", 2000);
  const outbox = new Outbox();

  // A edits at 1000 but the save fails; B edits the same field at 2000; A's retry succeeds at 3000.
  outbox.add([{ entity: "item", id: "i1", field: "title", value: "A at 1000" }], 1000);
  await b.set("item", "i1", "title", "B at 2000");
  tick("A", 2000);
  await outbox.flush(a);

  expect((await item(a))?.title).toBe("B at 2000");
});

test("waiting writes are handed over for safekeeping and a restart picks them up with their edit time", async () => {
  const kept: unknown[] = [];
  const outbox = new Outbox([], (pending) => kept.push(pending));

  outbox.add([{ entity: "item", id: "i1", field: "title", value: "x" }], 1000);
  expect(kept.at(-1)).toEqual([{ entity: "item", id: "i1", field: "title", value: "x", at: 1000 }]);

  // The app quits with the write unsaved; the next run starts from what was kept.
  const { device } = setup();
  const store = await device("A", 5000);
  const restarted = new Outbox([{ entity: "item", id: "i1", field: "title", value: "x", at: 1000 }], (pending) => kept.push(pending));

  expect(restarted.size).toBe(1);
  await restarted.flush(store);
  expect(kept.at(-1)).toEqual([]);
  expect((await item(store))?.title).toBe("x");
});

test("entries folded long after they were written still wait out the grace before pruning", async () => {
  const seenByA = new MemoryBackend();
  const seenByB = new MemoryBackend();
  let now = 1_000_000;
  const a = new SyncStore(seenByA, "A", () => now);
  const b = new SyncStore(seenByB, "B", () => now);

  await a.load();
  await b.load();
  await a.set("item", "a1", "title", "from A");
  await b.set("item", "b1", "title", "from B");
  // A month without compaction (the threshold was not reached), then both compact at once.
  now += 30 * DAY;
  await copyInto(seenByA, seenByB);
  await a.compact();
  await b.compact();

  expect(await seenByB.read("log-B.jsonl")).toContain("from B");

  const synced = new MemoryBackend();

  await synced.write("snapshot.json", (await seenByA.read("snapshot.json")) ?? "");
  await synced.write("log-A.jsonl", (await seenByA.read("log-A.jsonl")) ?? "");
  await synced.write("log-B.jsonl", (await seenByB.read("log-B.jsonl")) ?? "");

  const c = new SyncStore(synced, "C", () => now);

  await c.load();
  expect(c.entities().item.map((entity) => entity.id).toSorted()).toEqual(["a1", "b1"]);
});

test("two devices compacting at once (a cloud folder syncing late) lose nothing, whichever snapshot wins", async () => {
  // Each device sees the folder as its cloud client last synced it.
  const seenByA = new MemoryBackend();
  const seenByB = new MemoryBackend();
  const a = new SyncStore(seenByA, "A", () => 1000);
  const b = new SyncStore(seenByB, "B", () => 2000);

  await a.load();
  await b.load();
  await a.set("item", "a1", "title", "from A");
  await b.set("item", "b1", "title", "from B");
  // B has received A's log; A has not received B's.
  await copyInto(seenByA, seenByB);
  await a.compact();
  await b.compact();

  // The cloud keeps A's snapshot (written last) and each device's own log.
  const synced = new MemoryBackend();

  await synced.write("snapshot.json", (await seenByA.read("snapshot.json")) ?? "");
  await synced.write("log-A.jsonl", (await seenByA.read("log-A.jsonl")) ?? "");
  await synced.write("log-B.jsonl", (await seenByB.read("log-B.jsonl")) ?? "");

  const c = new SyncStore(synced, "C", () => 3000);

  await c.load();
  expect(c.entities().item.map((entity) => entity.id).toSorted()).toEqual(["a1", "b1"]);
});

const ids = (store: SyncStore) => store.entities().item.map((record) => record.id).toSorted();

test("merge: lines the source holds are not hidden by the target's watermark for the same device", async () => {
  // Device D wrote in the shared folder (1000), then in a local one (2000), then back in the shared one (3000),
  // where a compaction put seen[D] at 3000. Merging the local folder in must still bring its 2000 line.
  const local = new MemoryBackend();
  const shared = new MemoryBackend();
  let now = 1_000;
  const early = new SyncStore(shared, "D", () => now);

  await early.load();
  await early.set("item", "t1", "title", "shared, early");
  now = 2_000;

  const away = new SyncStore(local, "D", () => now);

  await away.load();
  await away.set("item", "s1", "title", "written in the local folder");
  now = 3_000;

  const back = new SyncStore(shared, "D", () => now);

  await back.load();
  await back.set("item", "t2", "title", "shared, late");
  await back.compact();
  await copyInto(local, shared);

  const merged = new SyncStore(shared, "D", () => now);

  await merged.load();
  expect(ids(merged)).toEqual(["s1", "t1", "t2"]);
});

test("merge: the source's watermark does not hide the target's own lines", async () => {
  const local = new MemoryBackend();
  const shared = new MemoryBackend();
  let now = 1_000;
  const there = new SyncStore(shared, "D", () => now);

  await there.load();
  await there.set("item", "t1", "title", "only in the shared folder");
  now = 2_000;

  const here = new SyncStore(local, "D", () => now);

  await here.load();
  await here.set("item", "s1", "title", "local");
  await here.compact();
  await copyInto(local, shared);

  const merged = new SyncStore(shared, "D", () => now);

  await merged.load();
  expect(ids(merged)).toEqual(["s1", "t1"]);
});

test("merge: a deletion the target folded and pruned long ago does not come back", async () => {
  const shared = new MemoryBackend();
  let now = 1_000_000;
  const left = new SyncStore(shared, "left", () => now);
  const a = new SyncStore(shared, "A", () => now);

  // "left" (a PC no longer used) made x; A deleted it; "left" wrote once more, so every watermark passes the delete.
  await left.load();
  await left.set("item", "x", "title", "deleted long ago");
  await a.load();
  now += 10;
  await a.remove("item", "x");
  now += 10;
  await left.set("item", "keep", "title", "k");
  now += 30 * DAY;
  await a.compact();
  now += PRUNE_AFTER_MS + 1;
  await a.load();
  expect(ids(a)).toEqual(["keep"]);

  const other = new MemoryBackend();
  const b = new SyncStore(other, "B", () => now);

  await b.load();
  await b.set("item", "b1", "title", "b");
  await b.compact();
  await copyInto(other, shared);

  const merged = new SyncStore(shared, "A", () => now);

  await merged.load();
  expect(ids(merged)).toEqual(["b1", "keep"]);
});

test("merge: a deletion the source folded and purged does not come back from its unpruned log", async () => {
  const local = new MemoryBackend();
  let now = 1_000_000;
  const a = new SyncStore(local, "A", () => now);
  const c = new SyncStore(local, "C", () => now);

  await c.load();
  await c.set("item", "x", "title", "deleted");
  await a.load();
  now += 10;
  await a.remove("item", "x");
  now += 10;
  await c.set("item", "keep", "title", "k");
  now += DAY;
  // Every watermark passes the delete, so the tombstone is purged. A then prunes its log (the delete); C has not
  // loaded since, so its log still holds x's title.
  await a.compact();
  now += PRUNE_AFTER_MS + 1;
  await a.load();

  const shared = new MemoryBackend();
  const b = new SyncStore(shared, "B", () => now);

  await b.load();
  await b.set("item", "b1", "title", "b");
  await copyInto(local, shared);

  const merged = new SyncStore(shared, "B", () => now);

  await merged.load();
  expect(ids(merged)).toEqual(["b1", "keep"]);
});

test("a cloud copy of a log is read as that device's lines, not as a device of its own", async () => {
  const folder = new MemoryBackend();
  const b = new SyncStore(folder, "b", () => 1_000);

  await b.load();
  await b.set("item", "i1", "title", "x");
  // OneDrive-style copy holding a line the real log lost, plus an empty copy that sorts first.
  await folder.write("log-b-DESKTOP.jsonl", `${JSON.stringify({ ts: 900, device: "b", entity: "item", id: "only-in-copy", field: "title", value: "y" })}\n`);
  await folder.write("log-a (1).jsonl", "");

  const reader = new SyncStore(folder, "c", () => 2_000);

  await reader.load();
  expect(ids(reader)).toEqual(["i1", "only-in-copy"]);
  expect(reader.errors).toEqual([]);
});

test("a device that stopped writing does not stay the compactor", async () => {
  const folder = new MemoryBackend();
  let now = 1_000_000;
  const gone = new SyncStore(folder, "0gone", () => now);
  const live = new SyncStore(folder, "live", () => now);

  await gone.load();
  await gone.set("item", "i0", "title", "x");
  now += 400 * DAY;
  await live.load();

  for (let i = 0; i < 20; i++) await live.set("item", `i${i + 1}`, "title", "t");

  // The first compaction waits a day after this device's first write (no snapshot yet).
  now += DAY;
  expect(await live.compactIfDue(3)).toBe(true);
  expect(ids(live)).toContain("i0");
});

/** A folder whose stamp is its files' sizes, counting reads. */
class StampedBackend extends MemoryBackend {
  reads = 0;

  override async read(name: string) {
    this.reads++;

    return super.read(name);
  }

  async stamp() {
    return [...this.files].map(([name, text]) => `${name}:${text.length}`).join(",");
  }
}

test("refresh skips reading when nothing in the folder changed", async () => {
  const folder = new StampedBackend();
  const a = new SyncStore(folder, "a", () => 1_000);
  const b = new SyncStore(folder, "b", () => 2_000);

  await a.load();
  await b.load();
  await b.set("item", "b1", "title", "from b");
  expect(await a.refresh()).toBe(true);
  expect(ids(a)).toEqual(["b1"]);

  const before = folder.reads;

  expect(await a.refresh()).toBe(false);
  expect(folder.reads).toBe(before);

  // Our own write changes the folder too: the next refresh reads, and sees b's newer edit with it.
  await a.set("item", "a1", "title", "from a");
  await b.set("item", "b2", "title", "from b again");
  expect(await a.refresh()).toBe(true);
  expect(folder.reads).toBeGreaterThan(before);
  expect(ids(a)).toEqual(["a1", "b1", "b2"]);
});

test("merge: a deletion compacted away in one copy of a folder still deletes the item in the other copy", async () => {
  let now = 1_000_000;
  const original = new MemoryBackend();
  const a = new SyncStore(original, "A", () => now);

  await a.load();
  await a.set("item", "x", "title", "in both copies");
  await a.set("item", "keep", "title", "k");

  // The folder is copied; A keeps working in the original, deletes x and compacts it away.
  const copy = new MemoryBackend();

  await copyInto(original, copy);
  now += 10;
  await a.remove("item", "x");
  now += DAY;
  await a.compact();
  now += PRUNE_AFTER_MS + 1;
  await a.load();
  expect(await original.read("snapshot.json")).not.toContain("in both copies");

  for (const [from, to] of [[original, copy], [copy, original]] as const) {
    const target = new MemoryBackend();

    await copyInto(to, target);
    await copyInto(from, target);

    const merged = new SyncStore(target, "B", () => now);

    await merged.load();
    expect(ids(merged)).toEqual(["keep"]);
  }
});

test("a cloud copy holding folded lines does not make every load rewrite our log", async () => {
  const folder = new CountingWrites();
  let now = 1_000_000;
  const a = new SyncStore(folder, "a", () => now);

  await a.load();
  await a.set("item", "i1", "title", "x");
  folder.files.set("log-a (1).jsonl", folder.files.get("log-a.jsonl") ?? "");
  now += 2 * DAY;
  await a.compact();
  now += PRUNE_AFTER_MS + 1;
  folder.writes = [];

  for (let i = 0; i < 5; i++) await a.load();

  // Pruned once; the copy is never written, so its folded line is not a reason to write again.
  expect(folder.writes.filter((name) => name === "log-a.jsonl")).toHaveLength(1);
  expect(ids(a)).toEqual(["i1"]);
});

test("seed stays below DEFAULTS_BEFORE even after a real write so defaults never override real categories", async () => {
  const local = new MemoryBackend();
  const a = new SyncStore(local, "A", () => 50_000);

  await a.load();
  // A user edit flushes before initial seeding finishes (e.g. typed before load or pending outbox).
  await a.set("item", "early", "title", "먼저 적은 일정");
  await a.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);

  const lines = parseLog((await local.read("log-A.jsonl")) ?? "").changes;

  expect(lines.find((l) => l.id === "early")?.ts).toBe(50_000);
  expect(lines.find((l) => l.id === "work")?.ts).toBeLessThan(1000);

  // Subsequent real writes still advance monotonically above 50_000.
  await a.set("item", "after", "title", "뒤에 적은 일정");
  expect(await item(a, "after")).toEqual({ title: "뒤에 적은 일정" });

  // Merging into a folder where "work" was renamed keeps the real rename.
  const shared = new MemoryBackend();
  const b = new SyncStore(shared, "B", () => 10_000);

  await b.load();
  await b.set("category", "work", "name", "직장");
  await copyInto(local, shared);

  const merged = new SyncStore(shared, "B", () => 60_000);

  await merged.load();
  expect(merged.entities().category.find((c) => c.id === "work")?.fields.name).toBe("직장");
  expect(ids(merged)).toEqual(["after", "early"]);
});

test("compact and compactIfDue still account for active devices whose logs were pruned to empty", async () => {
  const { backend, device, tick } = setup();
  const a = await device("a", 1_000_000);
  const b = await device("b", 1_000_000);

  await a.set("item", "i1", "title", "초기");
  await b.set("item", "i2", "title", "B 항목");
  tick("a", DAY);
  tick("b", DAY);
  await a.compact();

  // After 7 days, both prune their logs to empty; both remain active (< 30 days) via snapshot.seen.
  tick("a", PRUNE_AFTER_MS + 1);
  tick("b", PRUNE_AFTER_MS + 1);
  await a.load();
  await b.load();
  expect(await backend.read("log-a.jsonl")).toBe("");
  expect(await backend.read("log-b.jsonl")).toBe("");

  // Device b writes many changes while device a's log is empty: a is still the designated compactor.
  for (let i = 0; i < 6; i++) {
    tick("b", 10);
    await b.set("item", `b${i}`, "title", `B-${i}`);
  }

  expect(await b.compactIfDue(3)).toBe(false);

  // Device a deletes i1 and compacts while b's log is empty (only in snapshot.seen): i1's fields must NOT be purged early.
  await backend.write("log-b.jsonl", "");
  await a.load();
  tick("a", 10);
  await a.remove("item", "i1");
  tick("a", 10);
  await a.compact();
  expect(await backend.read("snapshot.json")).toContain("초기");
});

test("copyInto into a folder without a snapshot stamps a real compactedAt for vanish protection", async () => {
  const from = new MemoryBackend();
  const a = new SyncStore(from, "A", () => 1_000_000);

  await a.load();
  await a.set("item", "i1", "title", "병합 항목");

  const to = new MemoryBackend();
  const b = new SyncStore(to, "B", () => 1_000_000);

  await b.load();
  await b.set("item", "i2", "title", "기존 항목");
  await copyInto(from, to, () => 2_000_000);

  const reader = new SyncStore(to, "B", () => 2_000_000);

  await reader.load();
  expect(ids(reader)).toEqual(["i1", "i2"]);

  // If snapshot.json transiently disappears, vanish protection keeps the merged item.
  to.files.delete("snapshot.json");
  await reader.refresh();
  expect(ids(reader)).toEqual(["i1", "i2"]);
  expect(reader.errors.join()).toContain("snapshot.json");
});

class CountingWrites extends MemoryBackend {
  writes: string[] = [];

  override async write(name: string, content: string) {
    this.writes.push(name);

    return super.write(name, content);
  }
}

test("a folder whose categories were all deleted is not new: the defaults are not seeded again", async () => {
  const folder = new MemoryBackend();
  let now = 50_000;
  const a = new SyncStore(folder, "A", () => ++now);

  await a.load();
  await a.set("item", "early", "title", "먼저 적은 일정");
  expect(a.isUnused("category")).toBe(true);

  await a.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);
  expect(a.isUnused("category")).toBe(false);

  await a.remove("category", "work");

  const restarted = new SyncStore(folder, "A", () => ++now);

  await restarted.load();
  expect(restarted.entities().category).toEqual([]);
  expect(restarted.isUnused("category")).toBe(false);
});

test("an already-compacted folder whose category tombstones expired is never re-seeded", async () => {
  const folder = new MemoryBackend();
  let now = 50_000;
  const a = new SyncStore(folder, "A", () => ++now);

  await a.load();
  await a.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);
  await a.remove("category", "work");
  now += TOMBSTONE_KEEP_MS + DAY;
  await a.compact();

  const restarted = new SyncStore(folder, "A", () => ++now);

  await restarted.load();
  expect(restarted.entities().category).toEqual([]);
  expect(restarted.isUnused("category")).toBe(false);

  // Calling seed() directly on a compacted store is also a no-op so ts=1..N never pollutes the log.
  const logBefore = await folder.read("log-A.jsonl");

  await restarted.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);
  expect(restarted.entities().category).toEqual([]);
  expect(await folder.read("log-A.jsonl")).toBe(logBefore);
});

test("copyInto into a category-less target (e.g. MCP-only folder) preserves source starter categories", async () => {
  const from = new MemoryBackend();
  const a = new SyncStore(from, "A", () => 50_000);

  await a.load();
  await a.seed([{ entity: "category", id: "work", field: "name", value: "회사" }]);
  await a.set("item", "i1", "title", "회의");

  const to = new MemoryBackend();
  const mcp = new SyncStore(to, "mcp-pc", () => 60_000);

  await mcp.load();
  await mcp.set("item", "m1", "title", "MCP 일정");

  await copyInto(from, to, () => 70_000);

  const merged = new SyncStore(to, "A", () => 80_000);

  await merged.load();
  expect(merged.entities().category.find((c) => c.id === "work")?.fields.name).toBe("회사");
  expect(ids(merged)).toEqual(["i1", "m1"]);
});

test("compactIfDue ignores future-dated entries from a peer with a fast clock instead of re-compacting endlessly", async () => {
  const folder = new MemoryBackend();
  const base = 10_000_000_000;
  let clockA = base;
  const a = new SyncStore(folder, "A", () => clockA);

  await a.load();
  await a.set("item", "a1", "title", "A 일정");
  clockA += 2 * DAY;
  await a.compact();

  // Peer B writes entries dated 10 minutes ahead of A's clock: compact() leaves them unfolded.
  let clockB = clockA + 600_000;
  const b = new SyncStore(folder, "B", () => (clockB += 1));

  await b.load();
  await b.setMany([
    { entity: "item", id: "b1", field: "title", value: "미래 1" },
    { entity: "item", id: "b2", field: "title", value: "미래 2" },
    { entity: "item", id: "b3", field: "title", value: "미래 3" },
  ]);

  await a.load();
  expect(await a.compactIfDue(1)).toBe(false);
});

test("copyInto keeps a renamed starter category whole when the target has categories but not that one", async () => {
  const from = new MemoryBackend();
  const a = new SyncStore(from, "A", () => 50_000);

  await a.load();
  await a.seed([
    { entity: "category", id: "fitness", field: "name", value: "운동" },
    { entity: "category", id: "fitness", field: "colorSlot", value: 3 },
    { entity: "category", id: "work", field: "name", value: "회사" },
  ]);
  await a.set("category", "fitness", "name", "헬스장");

  const to = new MemoryBackend();
  const b = new SyncStore(to, "B", () => 60_000);

  await b.load();
  await b.set("category", "home", "name", "집");
  await copyInto(from, to, () => 70_000);

  const merged = new SyncStore(to, "B", () => 80_000);

  await merged.load();
  expect(merged.entities().category).toEqual([
    { id: "fitness", fields: { name: "헬스장", colorSlot: 3 } },
    { id: "home", fields: { name: "집" } },
  ]);
});
