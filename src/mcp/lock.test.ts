import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { clearStale, takeTurn } from "./lock";

const STALE_MS = 30_000;

let [dir, lock] = ["", ""];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "malplan-lock-"));
  lock = join(dir, "a.lock");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

async function leaveStale() {
  const old = new Date(Date.now() - 2 * STALE_MS);

  await writeFile(lock, "dead");
  await utimes(lock, old, old);
}

test("a lock left by a dead process is removed", async () => {
  await leaveStale();
  await clearStale(lock, STALE_MS);
  expect(await readdir(dir)).toEqual([]);
});

test("a lock another waiter took meanwhile is put back, not removed", async () => {
  // This waiter saw the stale lock; by the time it clears it, another one has cleared it and holds a new lock.
  await writeFile(lock, "winner");
  await clearStale(lock, STALE_MS);
  expect(await readFile(lock, "utf8")).toBe("winner");
  expect(await readdir(dir)).toEqual(["a.lock"]);
});

test("calls racing on a stale lock still run one at a time", async () => {
  await leaveStale();

  let running = 0;
  let most = 0;

  const results = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      takeTurn(lock, STALE_MS, async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((done) => setTimeout(done, 5));
        running -= 1;

        return index;
      }),
    ),
  );

  expect(most).toBe(1);
  expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(await readdir(dir)).toEqual([]);
});

test("repeated stale-lock contention never deadlocks or resurrects a finished lock", async () => {
  for (let round = 0; round < 4; round += 1) {
    await leaveStale();

    let running = 0;
    let most = 0;

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        takeTurn(lock, STALE_MS, async () => {
          running += 1;
          most = Math.max(most, running);
          await new Promise((done) => setTimeout(done, 2));
          running -= 1;

          return index;
        }),
      ),
    );

    expect(most).toBe(1);
    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(await readdir(dir)).toEqual([]);
  }
});

test("a stale .clear guard left by a crashed waiter is recovered", async () => {
  const old = new Date(Date.now() - 2 * STALE_MS);

  await leaveStale();
  await writeFile(`${lock}.clear`, "");
  await utimes(`${lock}.clear`, old, old);

  const ran = await takeTurn(lock, STALE_MS, async () => "ok");

  expect(ran).toBe("ok");
  expect(await readdir(dir)).toEqual([]);
});
