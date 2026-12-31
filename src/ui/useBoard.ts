import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { ALL_TAB } from "../domain/tabs";
import { deviceId, loadSyncDir, openBackend, saveSyncDir } from "../storage/backends";
import { connectDrive, disconnectDrive, forgetDriveSync, savedDriveLink, type DriveLink } from "../storage/driveLink";
import { driveFailureNote } from "../storage/driveSync";
import { AuthExpiredError, GOOGLE_CLIENT } from "../storage/googleAuth";
import { boardChanges, boardFromEntities, boardWrites, reuseUnchanged, type Board } from "../storage/board";
import * as v from "valibot";
import { loadStored, saveStored } from "../storage/localStore";
import { EntityKindSchema, JsonSchema, type EntityKind } from "../storage/schema";
import { copyInto, Outbox, SyncStore, type Backend } from "../storage/store";
import { report } from "./report";

const EMPTY: Board = { items: [], categories: [], tabs: [ALL_TAB] };

/** How often other devices' changes are picked up while the window is open. */
const REFRESH_MS = 60_000;

/** A hidden window (tray) refreshes every this many minutes instead of every minute. */
const HIDDEN_REFRESH_EVERY = 5;

const PENDING_KEY = "malplan.pendingWrites";

/** After an edit, Drive is brought up to date this much later: a burst of edits goes up in one round. */
const DRIVE_AFTER_EDIT_MS = 5_000;

const PendingSchema = v.array(
  v.object({ entity: EntityKindSchema, id: v.string(), field: v.string(), value: JsonSchema, at: v.exactOptional(v.number()) }),
);

/** Pending log entries (all devices) before the designated device compacts on startup. */
const COMPACT_THRESHOLD = 2000;

export type FolderMode = "merge" | "replace";

/**
 * The board, persisted through the sync store. Each update writes only the changed fields to
 * this device's log; other devices' logs are re-read every minute and when the window regains focus.
 */
export function useBoard(seed: () => Board) {
  const [board, setBoard] = useState<Board>(EMPTY);
  const [ready, setReady] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [dir, setDir] = useState(loadSyncDir);
  const current = useRef(EMPTY);
  const store = useRef<SyncStore>(undefined);
  /** Writes run one after another, in order. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Only used on first run; held in a ref so a new function identity never re-seeds. */
  const seedRef = useRef(seed);
  /** Counts local edits, so a reload that overlapped one does not overwrite the screen. */
  const edits = useRef(0);
  const reloading = useRef<Promise<void>>(undefined);
  // What waits is also kept in this device's own storage: a change that could not be saved before the app quit
  // (a locked or offline folder) is saved by the next run.
  const [outbox] = useState(() => new Outbox(loadStored(PENDING_KEY, PendingSchema, []), (waiting) => saveStored(PENDING_KEY, waiting)));
  const [unsaved, setUnsaved] = useState(outbox.size);
  /** Bumped to retry a failed load (an offline NAS, a locked file). */
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  /** The folder the store reads; Drive rounds copy files in and out of it. */
  const backend = useRef<Backend>(undefined);
  const [drive, setDrive] = useState<DriveLink>();
  const driveRef = useRef<DriveLink>(undefined);
  /** Pauses automatic Drive rounds once Google permanently rejects the token until the user reconnects. */
  const driveAuthExpired = useRef(false);
  /** The last disconnect's sign-out; a new sign-in waits for it. */
  const disconnecting = useRef<Promise<void>>(Promise.resolve());
  /** The last Drive round's failure, or undefined after a round that worked. */
  const [driveNote, setDriveNote] = useState<string>();
  /** Bumped by every edit: what the Drive push waits on. */
  const [editsToSend, setEditsToSend] = useState(0);
  /**
   * Whether the board has what Drive held when the app started, or there is no Drive to wait for. Before that a
   * reminder could be about an item moved, finished or deleted on another PC.
   */
  const [caughtUp, setCaughtUp] = useState(GOOGLE_CLIENT === undefined || !isTauri());

  const show = useCallback((next: Board) => {
    current.current = next;
    setBoard(next);
  }, []);

  /** Sends what waits in the outbox. A failure keeps it there for the next save, reload or load: nothing is dropped. */
  const flush = useCallback(async (target: SyncStore | undefined) => {
    try {
      // One append (one disk sync) per flush, not one per field.
      await outbox.flush(target);
    } catch (error) {
      report(`save failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    setUnsaved(outbox.size);
  }, [outbox]);

  /** Queues the change; it is written once the store is ready (still loading, a failed load, or a folder switch). */
  const write = useCallback(
    (prev: Board, next: Board) => {
      const known = (entity: EntityKind, id: string) => store.current?.storedFields(entity, id) ?? [];

      outbox.add(boardWrites(prev, next, known), Date.now());
      queue.current = queue.current.then(() => flush(store.current));
      setEditsToSend((n) => n + 1);
    },
    [flush, outbox],
  );

  const update = useCallback(
    (change: (board: Board) => Board) => {
      const prev = current.current;
      const next = change(prev);

      edits.current += 1;
      show(next);
      write(prev, next);
    },
    [show, write],
  );

  const reload = useCallback((): Promise<void> => {
    const target = store.current;

    if (target === undefined) {
      return Promise.resolve();
    }

    const editsBefore = edits.current;

    const apply = () => {
      const loaded = boardFromEntities(target.entities());
      const found = [...target.errors, ...loaded.errors];

      setErrors((list) => (sameList(list, found) ? list : found));

      // An edit made meanwhile, or one still waiting to be saved, is not in what was read; showing it
      // would revert the screen. The next reload shows both.
      if (edits.current !== editsBefore || outbox.size > 0) {
        return;
      }

      const next = reuseUnchanged(current.current, loaded.board);

      if (boardChanges(current.current, next).length > 0) {
        show(next);
      }
    };

    /** Reads the folder and shows it, unless nothing in it changed. */
    const refresh = async () => {
      if ((await target.refresh()) && store.current === target) {
        apply();
      }
    };

    // Focus and visibilitychange often fire together: share one reload.
    if (reloading.current !== undefined) {
      return reloading.current;
    }

    let withDrive = false;

    // Queued with the writes, so a write never runs while the store is reloading.
    const run = queue.current.then(async () => {
      // Switched to another folder since: its load reads it, and what waits in the outbox goes there, not here.
      if (store.current !== target) {
        return;
      }

      const activeDrive = driveAuthExpired.current ? undefined : driveRef.current;
      const folder = backend.current;

      withDrive = activeDrive !== undefined;

      await flush(target);
      // What is here first (an item the MCP server just added): a slow network must not hold it back.
      await refresh();

      // Offline or signed out at Google: the folder still works.
      if (activeDrive !== undefined && folder !== undefined) {
        try {
          await activeDrive.round(folder, () => driveRef.current === activeDrive);

          if (driveRef.current === activeDrive) {
            setDriveNote(undefined);
          }
        } catch (error) {
          if (driveRef.current === activeDrive) {
            report(`drive sync failed: ${errorText(error instanceof Error ? error : String(error))}`);

            if (error instanceof AuthExpiredError) {
              driveAuthExpired.current = true;
              setDriveNote("Google 연결이 만료되었거나 해제되었습니다. 연결 해제 후 다시 로그인하세요. 이 PC에는 그대로 저장됩니다.");
            } else {
              setDriveNote(driveFailureNote(error instanceof Error ? error : String(error)));
            }
          }
        }

        await refresh();
      }

      // Cheap unless due; the app stays open for days, so startup alone is not enough.
      await target.compactIfDue(COMPACT_THRESHOLD).catch(() => false);
    });

    queue.current = run.catch(() => undefined);

    // A failed read (an offline NAS, a locked file) shows on the main screen until a later reload succeeds.
    const settle = run.then(
      () => setLoadFailed(false),
      (error: Error | string) => {
        report(`reload failed: ${errorText(error)}`);
        setLoadFailed(true);
      },
    );

    reloading.current = settle.finally(() => {
      reloading.current = undefined;

      // Failed counts too: offline, the board as it is here is all there is.
      if (withDrive) {
        setCaughtUp(true);
      }
    });

    return reloading.current;
  }, [show, flush, outbox]);

  // Edits go up to Drive a little after the last one of a burst.
  useEffect(() => {
    if (drive === undefined || editsToSend === 0) {
      return;
    }

    const timer = window.setTimeout(() => void reload(), DRIVE_AFTER_EDIT_MS);

    return () => window.clearTimeout(timer);
  }, [drive, editsToSend, reload]);

  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;

    void (async () => {
      const editsBefore = edits.current;

      if (attempt > 0) {
        report(`load retry ${attempt}`);
      }

      const opened = await openBackend(dir);
      const target = new SyncStore(opened, deviceId(), Date.now);

      await target.load();
      // Keep the folder small: the designated device folds logs into the snapshot now and then.
      await target.compactIfDue(COMPACT_THRESHOLD).catch(() => false);

      if (cancelled) {
        return;
      }

      store.current = target;
      backend.current = opened;

      let editsAfterFlush = edits.current;

      // Edits made before the store was ready go out first, and seeding runs in the same queue so a concurrent
      // update() never interleaves with seed().
      const prepared = queue.current.then(async () => {
        await flush(target);

        // Drive connected on an empty folder: pull from Drive first so starter categories are never seeded over synced data.
        const activeDrive = driveRef.current;

        if (activeDrive !== undefined && !driveAuthExpired.current && target.isUnused("category") && target.isUnused("item")) {
          try {
            await activeDrive.round(opened, () => driveRef.current === activeDrive);

            if (driveRef.current === activeDrive) {
              setDriveNote(undefined);
            }

            await target.load();
          } catch {
            // Offline or auth error: fall through so the local empty folder still gets starter categories.
          }
        }

        // A folder that never held a category is new, even if an item typed before the load was saved first.
        // One whose categories the user deleted is not: they stay deleted.
        if (target.isUnused("category")) {
          await target.seed(boardWrites(EMPTY, seedRef.current()));
        }

        await flush(target);
        editsAfterFlush = edits.current;
      });

      queue.current = prepared.catch(() => undefined);
      await prepared;

      // Switched to another folder meanwhile: that load shows its own board.
      if (cancelled) {
        return;
      }

      const loaded = boardFromEntities(target.entities());

      setErrors([...target.errors, ...loaded.errors]);

      // Keep the screen when an in-session edit made during load has not flushed into `target` yet.
      if (edits.current === editsBefore || (edits.current === editsAfterFlush && outbox.size === 0)) {
        show(reuseUnchanged(current.current, loaded.board));
      }

      setLoadFailed(false);
      setReady(true);
    })().catch((error: Error | string) => {
      if (cancelled) {
        return;
      }

      report(`load failed: ${errorText(error)}`);
      setErrors([`불러오기 실패: ${errorText(error)}. 잠시 뒤 다시 시도합니다.`]);
      setLoadFailed(true);
      retry = window.setTimeout(() => setAttempt((n) => n + 1), REFRESH_MS);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [dir, attempt, show, flush, outbox]);

  useEffect(() => {
    if (!ready) {
      return;
    }

    // A hidden window (tray) refreshes every few minutes, not never: its reminders need what other devices, Drive or
    // the MCP server added meanwhile. An unchanged folder is not read again, so this costs little. Shown, it catches up.
    let hiddenMinutes = 0;

    const onMinute = () => {
      hiddenMinutes = document.hidden ? hiddenMinutes + 1 : 0;

      if (hiddenMinutes % HIDDEN_REFRESH_EVERY === 0) void reload();
    };

    const onShow = () => {
      if (!document.hidden) void reload();
    };

    const timer = window.setInterval(onMinute, REFRESH_MS);

    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onShow);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [ready, reload]);

  // A connection made before signs in again without asking.
  useEffect(() => {
    if (GOOGLE_CLIENT === undefined || !isTauri()) {
      return;
    }

    void savedDriveLink(GOOGLE_CLIENT, deviceId()).then((saved) => {
      driveRef.current = saved;
      setDrive(saved);

      if (saved === undefined) {
        setCaughtUp(true);
      }
    }, (error: Error | string) => {
      report(`drive token read failed: ${errorText(error)}`);
      setCaughtUp(true);
    });
  }, []);

  // Connected (now, or at start): bring the folder up to date with Drive at once. A reload already under way may have
  // begun before the connection was there.
  useEffect(() => {
    if (ready && drive !== undefined) {
      void Promise.resolve(reloading.current).then(() => reload());
    }
  }, [ready, drive, reload]);

  const connect = useCallback(async () => {
    if (GOOGLE_CLIENT === undefined) {
      return;
    }

    // A disconnect still waiting on a round would otherwise revoke and delete the token this sign-in saves.
    await disconnecting.current;

    const made = await connectDrive(GOOGLE_CLIENT, deviceId());

    driveAuthExpired.current = false;
    driveRef.current = made;
    setDrive(made);
    setDriveNote(undefined);
  }, []);

  const disconnect = useCallback(async () => {
    driveRef.current = undefined;
    driveAuthExpired.current = false;
    setDrive(undefined);
    setDriveNote(undefined);
    setCaughtUp(true);
    // Let any in-flight round finish before revoking the token and clearing SYNCED_KEY.
    const done = queue.current.then(() => disconnectDrive());

    disconnecting.current = done.catch(() => undefined);
    await done;
  }, []);

  /**
   * Switch to another sync folder. "merge" copies this device's data into it first (log lines are
   * idempotent, so overlapping copies are harmless); "replace" just uses what the folder holds.
   */
  const switchFolder = useCallback(
    async (next: string | undefined, mode: FolderMode) => {
      // In the queue, so no reload's Drive round runs meanwhile: one finishing after forgetDriveSync would save the
      // old folder's watermarks, and the new folder's first round would then overwrite Drive instead of merging.
      const run = queue.current.then(async () => {
        if (mode === "merge") {
          const from = await openBackend(dir);
          const to = await openBackend(next);

          await copyInto(from, to);
        }

        saveSyncDir(next);
        forgetDriveSync();
        store.current = undefined;
        backend.current = undefined;
      });

      queue.current = run.catch(() => undefined);
      await run;
      setReady(false);
      setDir(next);
    },
    [dir],
  );

  const unsavedText = `저장하지 못한 변경 ${unsaved}건: 폴더에 다시 쓸 수 있으면 저장합니다.`;
  const shownErrors = unsaved === 0 ? errors : [...errors, unsavedText];
  /** Shown on the main screen too: data is not where the user thinks it is. */
  const warning = unsaved > 0 ? unsavedText : loadFailed ? "저장 폴더를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다." : undefined;

  const driveState = { available: GOOGLE_CLIENT !== undefined && isTauri(), connected: drive !== undefined, note: driveNote, connect, disconnect };

  return { board, ready, caughtUp, errors: shownErrors, warning, unsaved, update, dir, switchFolder, reload, drive: driveState };
}

/** Folder holds sync data already? Used to ask merge vs replace. */
export async function folderHasData(dir: string | undefined): Promise<boolean> {
  const backend = await openBackend(dir);

  return (await backend.list()).some((name) => name === "snapshot.json" || (name.startsWith("log-") && name.endsWith(".jsonl")));
}

/** Tauri commands reject with the Rust error string, not an Error. */
function errorText(error: Error | string): string {
  return error instanceof Error ? error.message : error;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
