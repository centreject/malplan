import { describe, expect, test } from "vitest";
import { driveFailureNote, syncWithDrive, type DriveFiles, type RemoteFile, type Synced } from "./driveSync";
import { TOMBSTONE_KEEP_MS } from "./compact";
import { parseSnapshot, type Snapshot } from "./schema";
import { copyInto, MemoryBackend, mergeSnapshots, SyncStore } from "./store";

/** Drive's appDataFolder in memory. A new md5 per content change, as Drive gives. */
class FakeDrive implements DriveFiles {
  readonly files: (RemoteFile & { content: string })[] = [];
  #next = 0;

  async list() {
    return this.files.map(({ id, name, md5 }) => ({ id, name, md5 }));
  }

  async download(id: string) {
    return this.#find(id).content;
  }

  async create(name: string, content: string) {
    const file = { id: `f${this.files.length}`, name, md5: this.#md5(), content };

    this.files.push(file);

    return { id: file.id, name, md5: file.md5 };
  }

  async update(id: string, content: string) {
    const file = this.#find(id);

    file.content = content;
    file.md5 = this.#md5();

    return { id, name: file.name, md5: file.md5 };
  }

  content(name: string) {
    return this.files.find((file) => file.name === name)?.content;
  }

  #find(id: string) {
    const file = this.files.find((f) => f.id === id);

    if (file === undefined) {
      throw new Error(`no ${id}`);
    }

    return file;
  }

  #md5() {
    this.#next += 1;

    return `md5-${this.#next}`;
  }
}

function title(store: SyncStore, id: string) {
  return store.entities().item.find((record) => record.id === id)?.fields.title;
}

function snapshotEntries(snapshot: Snapshot): string[] {
  return snapshot.entities.map((c) => `${c.entity}:${c.id}:${c.field}=${JSON.stringify(c.value)}`).toSorted();
}

/** A log line written by an MCP server (defaults to PC a's). */
const mcpLine = (ts: number, from = "mcp-pc-a") => `${JSON.stringify({ ts, device: from, entity: "item", id: `m${ts}`, field: "title", value: `MCP ${ts}` })}\n`;

const titled = (ts: number, from: string, id: string) => ({ ts, device: from, entity: "item", id, field: "title", value: id });

const categoryLine = (ts: number, id: string, field: string, value: string | number) => `${JSON.stringify({ ts, device: "a", entity: "category", id, field, value })}\n`;

/** One device: its folder, its store and what it last synced. */
function device(id: string, drive: FakeDrive) {
  const folder = new MemoryBackend();
  let clock = 1_000;
  const store = new SyncStore(folder, id, () => (clock += 1));
  let synced: Synced = {};

  return {
    folder,
    store,
    async sync() {
      const result = await syncWithDrive(folder, drive, id, synced);

      synced = result.synced;

      return result;
    },
  };
}

/** Drive's snapshot, from device a's folder Y, has folded a's lines up to ts ~1000; folder X holds a's lines at ~500. */
async function anotherHistory(compactX: boolean) {
  const drive = new FakeDrive();
  const a = device("a", drive);

  await a.store.load();
  await a.store.set("item", "y1", "title", "Y 일정");
  await a.store.compact();
  await a.sync();

  const x = new MemoryBackend();
  let clock = 500;
  const inX = new SyncStore(x, "a", () => (clock += 1));

  await inX.load();

  if (compactX) {
    await inX.set("item", "x0", "title", "X 압축된 일정");
    await inX.compact();
  }

  await inX.set("item", "x1", "title", "X 일정");

  return { drive, x };
}

describe("syncWithDrive", () => {
  test("an edit on one device reaches the other through Drive", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    await a.store.load();
    await a.store.set("item", "i1", "title", "치과");

    expect((await a.sync()).pushed).toEqual(["log-a.jsonl"]);
    expect((await b.sync()).pulled).toEqual(["log-a.jsonl"]);

    await b.store.load();
    expect(title(b.store, "i1")).toBe("치과");
  });

  test("nothing moves when nothing changed", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.store.load();
    await a.store.set("item", "i1", "title", "치과");
    await a.sync();

    expect(await a.sync()).toMatchObject({ pushed: [], pulled: [] });
  });

  test("both devices editing: each pushes its own log and pulls the other's, and both see both edits", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    await a.store.load();
    await b.store.load();
    await a.store.set("item", "i1", "title", "치과");
    await b.store.set("item", "i2", "title", "회의");
    await a.sync();
    await b.sync();
    await a.sync();

    for (const d of [a, b]) {
      await d.store.load();
      expect([title(d.store, "i1"), title(d.store, "i2")]).toEqual(["치과", "회의"]);
    }
  });

  test("another device's log changed on both sides is merged line by line; this device's own log goes up", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.folder.write("log-a.jsonl", "mine\n");
    await a.folder.write("log-b.jsonl", "old\n");
    await a.sync();
    await a.folder.write("log-a.jsonl", "mine, edited here\n");
    await a.folder.write("log-b.jsonl", "old\nonly here\n");
    await drive.update(drive.files.find((f) => f.name === "log-a.jsonl")?.id ?? "", "mine, changed on Drive\n");
    await drive.update(drive.files.find((f) => f.name === "log-b.jsonl")?.id ?? "", "old\nb's new lines\n");

    const result = await a.sync();

    expect(result).toMatchObject({ pushed: ["log-a.jsonl", "log-b.jsonl"], pulled: ["log-b.jsonl"] });
    expect(drive.content("log-a.jsonl")).toBe("mine, edited here\n");
    expect(drive.content("log-b.jsonl")).toBe("old\nb's new lines\nonly here\n");
    expect(await a.folder.read("log-b.jsonl")).toBe("old\nonly here\nb's new lines\n");
    expect(await a.sync()).toMatchObject({ pushed: [], pulled: [] });
  });

  test("another device's log emptied here never overwrites Drive's: Drive's lines come back", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await drive.create("log-b.jsonl", "b's lines\n");
    await a.sync();
    await a.folder.write("log-b.jsonl", "");

    expect(await a.sync()).toMatchObject({ pushed: [], pulled: ["log-b.jsonl"] });
    expect(drive.content("log-b.jsonl")).toBe("b's lines\n");
    expect(await a.folder.read("log-b.jsonl")).toBe("b's lines\n");
  });

  test("this PC's MCP log keeps reaching the other device after its first upload", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);
    // The MCP server on PC a writes its own log into a's folder; the app on a is device "a".
    const mcp = new SyncStore(a.folder, "mcp-pc-a", () => 50_000);

    await mcp.load();
    await mcp.set("item", "m1", "title", "MCP 일정 1");
    await a.sync();
    await mcp.set("item", "m2", "title", "MCP 일정 2");

    expect((await a.sync()).pushed).toEqual(["log-mcp-pc-a.jsonl"]);

    await b.sync();
    await b.store.load();
    expect([title(b.store, "m1"), title(b.store, "m2")]).toEqual(["MCP 일정 1", "MCP 일정 2"]);
  });

  test("this PC's MCP log is only appended to, never rewritten: a line the MCP server appends meanwhile stays", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.folder.write("log-mcp-pc-a.jsonl", "l1\nl2\n");
    await a.sync();
    // The MCP server pruned l1; while the round downloads Drive's copy, it appends m3.
    await a.folder.write("log-mcp-pc-a.jsonl", "l2\n");

    const download = drive.download.bind(drive);

    drive.download = async (id) => {
      const text = await download(id);

      await a.folder.append("log-mcp-pc-a.jsonl", "m3\n");

      return text;
    };

    await a.sync();
    expect(await a.folder.read("log-mcp-pc-a.jsonl")).toContain("m3");
  });

  test("an MCP log the MCP server pruned stays pruned, here and on Drive", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    // Lines 1 and 2 are folded into this folder's snapshot.
    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 0, seen: { "mcp-pc-a": 2 }, entities: [] }));
    await a.folder.write("log-mcp-pc-a.jsonl", mcpLine(1) + mcpLine(2) + mcpLine(3));
    await a.sync();
    // The MCP server prunes the folded lines and writes line 4.
    await a.folder.write("log-mcp-pc-a.jsonl", mcpLine(3) + mcpLine(4));

    expect(await a.sync()).toMatchObject({ pushed: ["log-mcp-pc-a.jsonl"], pulled: [] });
    expect(await a.folder.read("log-mcp-pc-a.jsonl")).toBe(mcpLine(3) + mcpLine(4));
    expect(drive.content("log-mcp-pc-a.jsonl")).toBe(mcpLine(3) + mcpLine(4));
    expect(await a.sync()).toMatchObject({ pushed: [], pulled: [] });
  });

  test("MCP log pruning on Drive waits until Drive's snapshot has those lines, so a failed snapshot upload drops nothing", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 0, seen: { "mcp-pc-a": 1 }, entities: [] }));
    await a.folder.write("log-mcp-pc-a.jsonl", mcpLine(1) + mcpLine(2) + mcpLine(3));
    await a.sync();

    // Local snapshot now folds line 2 and the MCP server pruned lines 1-2, but snapshot.json has not reached Drive yet.
    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 10, seen: { "mcp-pc-a": 2 }, entities: [] }));
    await a.folder.write("log-mcp-pc-a.jsonl", mcpLine(3) + mcpLine(4));

    const realUpdate = drive.update.bind(drive);
    const snapshotId = drive.files.find((f) => f.name === "snapshot.json")?.id;
    let failSnapshot = true;

    drive.update = async (id, content) => {
      if (failSnapshot && id === snapshotId) {
        throw new Error("Drive HTTP 503");
      }

      return realUpdate(id, content);
    };

    await expect(a.sync()).rejects.toThrow("Drive HTTP 503");
    // Line 2 is not in Drive's snapshot yet, so Drive's MCP log must still hold lines 1 and 2 alongside the new line 4.
    expect(drive.content("log-mcp-pc-a.jsonl")).toBe(mcpLine(1) + mcpLine(2) + mcpLine(3) + mcpLine(4));

    failSnapshot = false;
    await a.sync();
    expect(drive.content("log-mcp-pc-a.jsonl")).toBe(mcpLine(3) + mcpLine(4));
    expect(parseSnapshot(drive.content("snapshot.json") ?? "").snapshot.seen["mcp-pc-a"]).toBe(2);
    expect(await a.sync()).toMatchObject({ pushed: [], pulled: [] });
  });

  test("reconnecting without a watermark never strips another PC's MCP log on Drive", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const otherLines = mcpLine(1, "mcp-pc-b") + mcpLine(2, "mcp-pc-b");

    await drive.create("snapshot.json", JSON.stringify({ version: 1, compactedAt: 0, seen: {}, entities: [] }));
    await drive.create("log-mcp-pc-b.jsonl", otherLines);
    // PC a holds a newer local snapshot and a stale empty copy of PC b's MCP log when reconnecting with no watermark.
    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 10, seen: { "mcp-pc-b": 2 }, entities: [] }));
    await a.folder.write("log-mcp-pc-b.jsonl", "");

    await syncWithDrive(a.folder, drive, "a", {});
    expect(drive.content("log-mcp-pc-b.jsonl")).toBe(otherLines);
  });

  test("reconnecting without a watermark keeps MCP lines Drive does not have yet", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const mcp = new SyncStore(a.folder, "mcp-pc-a", () => 50_000);

    await mcp.load();
    await mcp.set("item", "m1", "title", "MCP 일정 1");
    await a.sync();
    await mcp.set("item", "m2", "title", "MCP 일정 2");

    // Disconnect and sign in again (forgetDriveSync): the round starts with no watermark.
    await syncWithDrive(a.folder, drive, "a", {});

    const reopened = new SyncStore(a.folder, "a", () => 90_000);

    await reopened.load();
    expect(title(reopened, "m2")).toBe("MCP 일정 2");
    expect(drive.content("log-mcp-pc-a.jsonl")).toContain("MCP 일정 2");
  });

  test("only the app's own sync files travel: no cloud copies, no other files", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.folder.write("log-a (1).jsonl", "copy\n");
    await a.folder.write("notes.txt", "x");
    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 0, seen: {}, entities: [] }));

    expect((await a.sync()).pushed).toEqual(["snapshot.json"]);
  });

  test("a second device connecting with its own snapshot merges both snapshots instead of overwriting one", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    for (const [d, id, name] of [[a, "i1", "치과"], [b, "i2", "회의"]] as const) {
      await d.store.load();
      await d.store.set("item", id, "title", name);
      await d.store.compact();
    }

    await a.sync();
    expect((await b.sync()).pushed).toContain("snapshot.json");

    // Only the snapshots count: the logs could already be pruned.
    for (const d of [a, b]) {
      for (const name of await d.folder.list()) {
        if (name.startsWith("log-")) await d.folder.write(name, "");
      }
    }

    await a.sync();

    for (const d of [a, b]) {
      await d.store.load();
      expect([title(d.store, "i1"), title(d.store, "i2")]).toEqual(["치과", "회의"]);
    }
  });

  test("two devices uploading their first snapshot at once: the one whose copy is not used merges into the other", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    for (const [d, id, name] of [[a, "i1", "치과"], [b, "i2", "회의"]] as const) {
      await d.store.load();
      await d.store.set("item", id, "title", name);
      await d.store.compact();
    }

    // Both listed Drive before either upload: b created its snapshot, and a's, created first, is listed first.
    await b.sync();
    drive.files.unshift({ id: "fa", name: "snapshot.json", md5: "md5-a", content: (await a.folder.read("snapshot.json")) ?? "" });

    // Only the snapshots count: the logs could already be pruned.
    for (const d of [a, b]) {
      for (const name of await d.folder.list()) {
        if (name.startsWith("log-")) await d.folder.write(name, "");
      }
    }

    for (const file of drive.files.filter((f) => f.name.startsWith("log-"))) {
      await drive.update(file.id, "");
    }

    await b.sync();
    await a.sync();

    for (const d of [a, b]) {
      await d.store.load();
      expect([title(d.store, "i1"), title(d.store, "i2")]).toEqual(["치과", "회의"]);
    }
  });

  describe("switching to a folder that holds another history of this device", () => {
    for (const compactX of [false, true]) {
      test(`its lines are not hidden by Drive's higher watermark (${compactX ? "with" : "without"} a snapshot there)`, async () => {
        const { drive, x } = await anotherHistory(compactX);

        // forgetDriveSync: the first round in the new folder has no watermark.
        await syncWithDrive(x, drive, "a", {});

        const reopened = new SyncStore(x, "a", () => 9_000);

        await reopened.load();
        expect([title(reopened, "y1"), title(reopened, "x1")]).toEqual(["Y 일정", "X 일정"]);
        expect(snapshotEntries(parseSnapshot(drive.content("snapshot.json") ?? "").snapshot)).toContain('item:x1:title="X 일정"');
      });
    }
  });

  test("a file Drive holds twice: the first listed is used", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await drive.create("log-b.jsonl", "first\n");
    await drive.create("log-b.jsonl", "second\n");
    await a.sync();

    expect(await a.folder.read("log-b.jsonl")).toBe("first\n");
  });

  test("diverged snapshots from two known devices keep the higher seen watermark per device", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    // Both devices start knowing each other via a shared snapshot.
    const base = JSON.stringify({ version: 1, compactedAt: 1000, seen: { a: 1000, b: 1000 }, entities: [] });

    await a.folder.write("snapshot.json", base);
    await a.sync();
    await b.sync();

    // Both compact offline: A advances seen.a to 5000, B advances seen.b to 6000 and purges a deleted item's tombstone.
    const snapA = JSON.stringify({
      version: 1,
      compactedAt: 5000,
      seen: { a: 5000, b: 1000 },
      entities: [{ ts: 5000, device: "a", entity: "item", id: "i1", field: "title", value: "치과" }],
    });

    const snapB = JSON.stringify({
      version: 1,
      compactedAt: 6000,
      seen: { a: 1000, b: 6000 },
      entities: [{ ts: 6000, device: "b", entity: "item", id: "i2", field: "title", value: "회의" }],
    });

    await a.folder.write("snapshot.json", snapA);
    await b.folder.write("snapshot.json", snapB);
    await b.sync();
    await a.sync();

    const merged = parseSnapshot((await a.folder.read("snapshot.json")) ?? "").snapshot;

    expect(merged.seen).toEqual({ a: 5000, b: 6000 });
    expect(merged.compactedAt).toBe(6000);
    // An old creation line from B at ts=2000 (<= 6000) must stay skipped instead of resurrecting a purged item.
    await a.folder.write("log-b.jsonl", `${JSON.stringify({ ts: 2000, device: "b", entity: "item", id: "purged", field: "title", value: "유령" })}\n`);
    await a.store.load();
    expect(title(a.store, "purged")).toBeUndefined();
    expect([title(a.store, "i1"), title(a.store, "i2")]).toEqual(["치과", "회의"]);
  });

  test("first sync without a watermark merges with Drive's existing log for this device instead of overwriting it", async () => {
    const drive = new FakeDrive();
    const remoteLine = `${JSON.stringify({ ts: 5000, device: "a", entity: "item", id: "old1", field: "title", value: "기존 일정" })}\n`;
    const localSeed = `${JSON.stringify({ ts: 1, device: "a", entity: "category", id: "work", field: "name", value: "회사" })}\n`;

    await drive.create("log-a.jsonl", remoteLine);

    const a = device("a", drive);

    await a.folder.write("log-a.jsonl", localSeed);
    await a.sync();
    await a.store.load();

    expect(title(a.store, "old1")).toBe("기존 일정");
    expect(drive.content("log-a.jsonl")).toContain("기존 일정");
  });

  test("switching to an empty folder with merge keeps unpushed local edits on the next Drive round", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.store.set("item", "i1", "title", "기존 일정");
    await a.sync();

    // Local edit made offline (not yet pushed to Drive) before switching to a new empty folder with "merge".
    await a.store.set("item", "i2", "title", "미전송 일정");

    const nextFolder = new MemoryBackend();

    await copyInto(a.folder, nextFolder);

    // Folder switch forgets the Drive watermark but keeps the device id so Drive merges instead of overwriting.
    await syncWithDrive(nextFolder, drive, "a", {});

    const reopened = new SyncStore(nextFolder, "a", () => 9_000);

    await reopened.load();
    expect([title(reopened, "i1"), title(reopened, "i2")]).toEqual(["기존 일정", "미전송 일정"]);
    expect(drive.content("log-a.jsonl")).toContain("미전송 일정");
  });

  test("mergeSnapshots keeps untouched starter categories from either side symmetrically", () => {
    const withStarter = JSON.stringify({
      version: 1,
      compactedAt: 5000,
      seen: { a: 5000 },
      entities: [
        { ts: 1, device: "a", entity: "category", id: "work", field: "name", value: "회사" },
        { ts: 5000, device: "a", entity: "item", id: "i1", field: "title", value: "회의" },
      ],
    });

    const customOnly = JSON.stringify({
      version: 1,
      compactedAt: 6000,
      seen: { b: 6000 },
      entities: [
        { ts: 6000, device: "b", entity: "category", id: "custom", field: "name", value: "직접" },
      ],
    });

    const ab = parseSnapshot(mergeSnapshots(customOnly, withStarter, [])).snapshot;
    const ba = parseSnapshot(mergeSnapshots(withStarter, customOnly, [])).snapshot;

    expect(ab.seen).toEqual({ a: 5000, b: 6000 });
    expect(snapshotEntries(ab)).toEqual(snapshotEntries(ba));
    expect(snapshotEntries(ab)).toContain('category:work:name="회사"');
    expect(snapshotEntries(ab)).toContain('category:custom:name="직접"');
  });

  test("corrupt local or remote snapshot.json is never uploaded to Drive or written over a healthy local copy", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    await a.store.load();
    await a.store.set("item", "i1", "title", "정상 일정");
    await a.store.compact();
    await a.sync();
    await b.sync();

    const healthy = drive.content("snapshot.json");

    // Local snapshot corrupts on A: Drive must keep the healthy snapshot.
    await a.folder.write("snapshot.json", "{half-written");
    await expect(a.sync()).rejects.toThrow("snapshot.json is corrupt");
    expect(drive.content("snapshot.json")).toBe(healthy);

    // Drive's snapshot corrupts externally: B must keep its healthy local copy.
    const snapId = drive.files.find((f) => f.name === "snapshot.json")?.id ?? "";

    await drive.update(snapId, "{corrupt on drive");
    await expect(b.sync()).rejects.toThrow("snapshot.json is corrupt");
    expect(await b.folder.read("snapshot.json")).toBe(healthy);
  });

  test("concurrent Drive PATCH clobber on snapshot.json is merged instead of overwriting local snapshot-only items", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.store.load();
    await a.store.set("item", "i1", "title", "A 스냅샷 전용");
    await a.store.compact();
    await a.sync();
    // Simulate pruned logs so i1 lives only in A's snapshot.json.
    await a.folder.write("log-a.jsonl", "");

    // Another device clobbers Drive's snapshot.json with only i2 while A has no new local snapshot change.
    const snapId = drive.files.find((f) => f.name === "snapshot.json")?.id ?? "";

    await drive.update(
      snapId,
      JSON.stringify({
        version: 1,
        compactedAt: 2000,
        seen: { b: 2000 },
        entities: [{ ts: 2000, device: "b", entity: "item", id: "i2", field: "title", value: "B 스냅샷" }],
      }),
    );

    expect((await a.sync()).pushed).toContain("snapshot.json");
    await a.store.load();
    expect([title(a.store, "i1"), title(a.store, "i2")]).toEqual(["A 스냅샷 전용", "B 스냅샷"]);
    expect(snapshotEntries(parseSnapshot(drive.content("snapshot.json") ?? "").snapshot)).toContain('item:i1:title="A 스냅샷 전용"');
  });

  test("missing Drive files are re-uploaded even when synced still holds old watermarks", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await a.store.load();
    await a.store.set("item", "i1", "title", "치과");
    await a.store.compact();
    await a.sync();

    // Hidden app data is cleared on Drive while local files and synced watermarks remain.
    drive.files.length = 0;

    const result = await a.sync();

    expect(result.pushed.toSorted()).toEqual(["log-a.jsonl", "snapshot.json"]);
    expect(drive.content("snapshot.json")).toContain("치과");
  });

  test("pulling a remote MCP log appends instead of overwriting lines written by this PC's MCP server mid-download", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);

    await drive.create("log-mcp-pc-a.jsonl", mcpLine(1));
    await a.sync();
    await drive.update(drive.files.find((f) => f.name === "log-mcp-pc-a.jsonl")?.id ?? "", mcpLine(1) + mcpLine(2));

    const realDownload = drive.download.bind(drive);

    drive.download = async (id) => {
      const content = await realDownload(id);

      await a.folder.append("log-mcp-pc-a.jsonl", mcpLine(3));

      return content;
    };

    await a.sync();
    const localLog = (await a.folder.read("log-mcp-pc-a.jsonl")) ?? "";

    expect(localLog).toContain("MCP 2");
    expect(localLog).toContain("MCP 3");
  });

  test("pulling a newer compacted snapshot fast-forwards instead of resurrecting purged fields or expired tombstones", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    const beforePurge = JSON.stringify({
      version: 1,
      compactedAt: 1000,
      seen: { a: 1000, b: 1000 },
      entities: [
        { ts: 1000, device: "a", entity: "item", id: "gone", field: "title", value: "지운 일정" },
        { ts: 1000, device: "a", entity: "item", id: "keep", field: "title", value: "남은 일정" },
      ],
    });

    await a.folder.write("snapshot.json", beforePurge);
    await a.sync();
    await b.sync();

    // Device A deleted "gone", and compacts once even its tombstone has expired.
    const expired = 5000 + TOMBSTONE_KEEP_MS;

    const afterPurge = JSON.stringify({
      version: 1,
      compactedAt: expired,
      seen: { a: expired, b: expired },
      entities: [
        { ts: 1000, device: "a", entity: "item", id: "keep", field: "title", value: "남은 일정" },
      ],
    });

    await a.folder.write("snapshot.json", afterPurge);
    await a.sync();

    const pulledByB = await b.sync();

    expect(pulledByB.pushed).toEqual([]);
    expect(pulledByB.pulled).toEqual(["snapshot.json"]);
    expect(drive.content("snapshot.json")).toBe(afterPurge);
    await b.store.load();
    expect(title(b.store, "gone")).toBeUndefined();
    expect(title(b.store, "keep")).toBe("남은 일정");
  });

  test("an item another PC's overwrite dropped from Drive's snapshot is merged back, not lost with the fast-forward", async () => {
    const drive = new FakeDrive();
    const base = { version: 1, compactedAt: 50_000, seen: { a: 50_000, b: 50_000 }, entities: [titled(49_000, "b", "y")] };

    await drive.create("snapshot.json", JSON.stringify(base));
    await drive.create("log-a.jsonl", "");

    // A folder switch: this folder's log holds another history of device a, hidden by Drive's higher watermark.
    const local = new MemoryBackend();

    await local.write("log-a.jsonl", `${JSON.stringify(titled(40_000, "a", "x"))}\n`);

    const first = await syncWithDrive(local, drive, "a", {});
    const uploaded = (await drive.list()).find((file) => file.name === "snapshot.json");

    expect(drive.content("snapshot.json")).toContain('"x"');

    // PC b compacted at the same moment from what it had read before, and its upload came last.
    await drive.update(uploaded?.id ?? "", JSON.stringify({ ...base, compactedAt: 50_010, seen: { a: 50_000, b: 50_005 } }));
    await syncWithDrive(local, drive, "a", first.synced);

    const store = new SyncStore(local, "a", () => 60_000);

    await store.load();
    expect(store.entities().item.map((record) => record.id)).toEqual(["x", "y"]);
    expect(drive.content("snapshot.json")).toContain('"x"');
  });

  test("a renamed starter category keeps its colour and order when its folder is merged into Drive", async () => {
    const drive = new FakeDrive();

    await drive.create("snapshot.json", JSON.stringify({ version: 1, compactedAt: 50_000, seen: { a: 50_000 }, entities: [] }));
    await drive.create("log-a.jsonl", "");

    const local = new MemoryBackend();

    await local.write("log-a.jsonl", [
      categoryLine(1, "fitness", "name", "운동"),
      categoryLine(2, "fitness", "colorSlot", 3),
      categoryLine(3, "fitness", "order", 1),
      categoryLine(4, "work", "name", "회사"),
      categoryLine(40_000, "fitness", "name", "헬스장"),
    ].join(""));

    await syncWithDrive(local, drive, "a", {});

    const store = new SyncStore(local, "a", () => 60_000);

    await store.load();
    // The untouched one ("work") stays out: Drive's side deleted it.
    expect(store.entities().category).toEqual([{ id: "fitness", fields: { name: "헬스장", colorSlot: 3, order: 1 } }]);
  });

  test("two-way snapshot merge does not resurrect older fields of a tombstone already purged on either side", () => {
    const purgedSide = JSON.stringify({
      version: 1,
      compactedAt: 5000,
      seen: { a: 5000, b: 2000 },
      entities: [
        { ts: 2000, device: "a", entity: "item", id: "gone", field: "_deleted", value: true },
      ],
    });

    const staleSide = JSON.stringify({
      version: 1,
      compactedAt: 4000,
      seen: { a: 1000, b: 4000 },
      entities: [
        { ts: 1000, device: "a", entity: "item", id: "gone", field: "title", value: "지운 일정" },
        { ts: 4000, device: "b", entity: "item", id: "live", field: "title", value: "새 일정" },
      ],
    });

    const merged = parseSnapshot(mergeSnapshots(staleSide, purgedSide, [])).snapshot;

    expect(snapshotEntries(merged)).not.toContain('item:gone:title="지운 일정"');
    expect(snapshotEntries(merged)).toContain("item:gone:_deleted=true");
    expect(snapshotEntries(merged)).toContain('item:live:title="새 일정"');
  });

  test("steady-state MCP writes alongside a remote snapshot update do not fold MCP lines into snapshot.json", async () => {
    const drive = new FakeDrive();
    const a = device("a", drive);
    const b = device("b", drive);

    await a.folder.write("snapshot.json", JSON.stringify({ version: 1, compactedAt: 1000, seen: { a: 1000 }, entities: [] }));
    await a.folder.write("log-mcp-pc-b.jsonl", mcpLine(1, "mcp-pc-b"));
    await a.sync();
    await b.sync();

    // A compacts a newer snapshot while B's MCP server appends a new line.
    const nextSnap = JSON.stringify({
      version: 1,
      compactedAt: 2000,
      seen: { a: 2000 },
      entities: [{ ts: 2000, device: "a", entity: "item", id: "a1", field: "title", value: "A 일정" }],
    });

    await a.folder.write("snapshot.json", nextSnap);
    await a.sync();
    await b.folder.append("log-mcp-pc-b.jsonl", mcpLine(2, "mcp-pc-b"));

    const round = await b.sync();

    expect(round.pushed).toEqual(["log-mcp-pc-b.jsonl"]);
    expect(drive.content("snapshot.json")).toBe(nextSnap);
  });

  test("starter defaults seeded into an empty folder never resurrect deleted categories in Drive's snapshot", async () => {
    const drive = new FakeDrive();

    await drive.create(
      "snapshot.json",
      JSON.stringify({ version: 1, compactedAt: 50_000, seen: { a: 50_000 }, entities: [] }),
    );
    await drive.create("log-a.jsonl", "");

    const local = new MemoryBackend();

    await local.write(
      "log-a.jsonl",
      `${JSON.stringify({ ts: 1, device: "a", entity: "category", id: "work", field: "name", value: "회사" })}\n`,
    );

    await syncWithDrive(local, drive, "a", {});

    const reopened = new SyncStore(local, "a", () => 60_000);

    await reopened.load();
    expect(reopened.entities().category).toEqual([]);
    expect(parseSnapshot(drive.content("snapshot.json") ?? "").snapshot.entities).toEqual([]);
  });
});

describe("driveFailureNote", () => {
  test("names Google's refusal, its outage and a damaged snapshot; anything else is the network", () => {
    expect(driveFailureNote(new Error("Drive HTTP 403"))).toContain("거절했습니다(HTTP 403)");
    expect(driveFailureNote(new Error("Drive HTTP 429"))).toContain("잠시 응답하지 못했습니다(HTTP 429)");
    expect(driveFailureNote(new Error("Google token HTTP 503"))).toContain("잠시 응답하지 못했습니다(HTTP 503)");
    expect(driveFailureNote(new Error("Drive HTTP 404"))).toContain("받지 않았습니다(HTTP 404)");
    expect(driveFailureNote(new Error("snapshot.json is corrupt; refusing to merge folders"))).toContain("snapshot.json");
    expect(driveFailureNote("error sending request for url")).toContain("인터넷 연결을 확인하세요");
  });
});
