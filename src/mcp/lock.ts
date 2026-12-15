// A lock file that makes calls in different processes on this PC take turns.
import { randomUUID } from "node:crypto";
import { link, open, readFile, rename, stat, unlink } from "node:fs/promises";

/** How old the lock file is, or 0 when it is gone (just released). */
function ageOf(path: string): Promise<number> {
  return stat(path).then((info) => Date.now() - info.mtimeMs, () => 0);
}

/**
 * Removes a lock left by a process that died holding it. Several waiters may find the same one stale, and the first to
 * clear it already holds a new lock: the file is moved aside first, and put back when what moved is not stale.
 * Node has no "delete if unchanged", so for that moment the new lock is missing: rare, and as short as it gets.
 */
export async function clearStale(lock: string, staleMs: number): Promise<void> {
  const aside = `${lock}.${randomUUID().slice(0, 8)}.stale`;

  try {
    await rename(lock, aside);
  } catch {
    // Another waiter cleared it first.
    return;
  }

  if ((await ageOf(aside)) <= staleMs) {
    // link, unlike rename, never replaces a lock taken meanwhile.
    await link(aside, lock).catch(() => undefined);
  }

  await unlink(aside).catch(() => undefined);
}

/** Runs `task` while holding `lock`. One held longer than `staleMs` was left by a dead process. */
export async function takeTurn<T>(lock: string, staleMs: number, task: () => Promise<T>): Promise<T> {
  const token = `${process.pid}:${randomUUID()}`;

  for (let waited = 0; ; waited += 50) {
    const handle = await open(lock, "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") {
        return undefined;
      }

      throw error;
    });

    if (handle !== undefined) {
      try {
        await handle.writeFile(token, "utf8");
      } finally {
        await handle.close();
      }

      break;
    }

    if ((await ageOf(lock)) > staleMs) {
      await clearStale(lock, staleMs);
    } else if (waited > staleMs) {
      throw new Error("다른 malplan 도구 호출이 끝나지 않았습니다. 잠시 뒤 다시 시도하세요.");
    } else {
      await new Promise((done) => setTimeout(done, 50));
    }
  }

  try {
    return await task();
  } finally {
    // Only remove the lock we still own: a stalled call must not delete another process's active lock.
    if ((await readFile(lock, "utf8").catch(() => undefined)) === token) {
      await unlink(lock).catch(() => undefined);
    }
  }
}
