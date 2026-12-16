// A lock file that makes calls in different processes on this PC take turns.
import { randomUUID } from "node:crypto";
import { open, readFile, stat, unlink, utimes } from "node:fs/promises";

/** Windows NTFS can return EPERM/EBUSY briefly while a just-unlinked file is delete-pending. */
const CONTENTION_CODES = new Set(["EEXIST", "EPERM", "EBUSY"]);

/** How old the lock file is, or 0 when it is gone (just released). */
function ageOf(path: string): Promise<number> {
  return stat(path).then((info) => Date.now() - info.mtimeMs, () => 0);
}

/**
 * Removes a lock left by a process that died holding it. Serialized behind a separate guard file (`<lock>.clear`)
 * and re-checked inside the guard so a waiter never moves or removes a fresh lock another waiter just acquired.
 * Returns true when this call entered the guard and ran the check, false when another waiter is clearing right now.
 */
export async function clearStale(lock: string, staleMs: number): Promise<boolean> {
  const clearing = `${lock}.clear`;

  const guard = await open(clearing, "wx").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== undefined && CONTENTION_CODES.has(error.code)) {
      return undefined;
    }

    throw error;
  });

  if (guard === undefined) {
    // A process that died mid-cleanup must not block recovery forever.
    if ((await ageOf(clearing)) > staleMs) {
      await unlink(clearing).catch(() => undefined);
    }

    return false;
  }

  await guard.close();

  try {
    if ((await ageOf(lock)) > staleMs) {
      await unlink(lock).catch(() => undefined);
    }
  } finally {
    await unlink(clearing).catch(() => undefined);
  }

  return true;
}

/** Runs `task` while holding `lock`. One held longer than `staleMs` was left by a dead process. */
export async function takeTurn<T>(lock: string, staleMs: number, task: () => Promise<T>): Promise<T> {
  const token = `${process.pid}:${randomUUID()}`;

  for (let waited = 0; ; waited += 50) {
    const handle = await open(lock, "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== undefined && CONTENTION_CODES.has(error.code)) {
        return undefined;
      }

      throw error;
    });

    if (handle !== undefined) {
      try {
        await handle.writeFile(token, "utf8");
      } catch (error) {
        await handle.close().catch(() => undefined);
        await unlink(lock).catch(() => undefined);

        throw error;
      }

      await handle.close();
      break;
    }

    if ((await ageOf(lock)) > staleMs) {
      if (!(await clearStale(lock, staleMs))) {
        await new Promise((done) => setTimeout(done, 50));
      }
    } else if (waited > staleMs) {
      throw new Error("다른 malplan 도구 호출이 끝나지 않았습니다. 잠시 뒤 다시 시도하세요.");
    } else {
      await new Promise((done) => setTimeout(done, 50));
    }
  }

  // Keep a genuinely live long task from being declared stale while it runs.
  const heartbeat = staleMs >= 300
    ? setInterval(() => {
        const now = new Date();

        void utimes(lock, now, now).catch(() => undefined);
      }, Math.floor(staleMs / 3)).unref()
    : undefined;

  try {
    return await task();
  } finally {
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
    }

    // Only remove the lock we still own: a stalled call must not delete another process's active lock.
    if ((await readFile(lock, "utf8").catch(() => undefined)) === token) {
      await unlink(lock).catch(() => undefined);
    }
  }
}
