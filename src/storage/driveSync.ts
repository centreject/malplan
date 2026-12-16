// Google Drive as a transport: the local sync folder stays the store (the app and the MCP server read it), and this
// copies its sync files to and from the Drive appDataFolder. Merging is the store's job, as for any synced folder.
import * as v from "valibot";
import { parseLog, parseSnapshot, type Change } from "./schema";
import { assertValidSnapshot, isOwnSyncFile, logName, mergeLogTexts, mergeSnapshots, sameSnapshot, snapshotCovers, type Backend } from "./store";

/** A file in the Drive appDataFolder. `md5` changes whenever its content does. */
export type RemoteFile = { id: string; name: string; md5: string };

/** The few Drive calls the transport needs; the app passes the REST client, tests an in-memory fake. */
export interface DriveFiles {
  list(): Promise<RemoteFile[]>;
  download(id: string): Promise<string>;
  create(name: string, content: string): Promise<RemoteFile>;
  update(id: string, content: string): Promise<RemoteFile>;
}

/** What each file held when the two sides last matched: a hash of the local text, Drive's md5 and which Drive file. */
export const SyncedSchema = v.record(v.string(), v.object({ local: v.string(), remote: v.string(), id: v.optional(v.string()) }));

export type Synced = v.InferOutput<typeof SyncedSchema>;

export type DriveSyncResult = { synced: Synced; pushed: string[]; pulled: string[] };

type PendingPrune = { name: string; id: string; content: string };

async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The lines of `from` that `into` lacks, each once and ending in a newline, except folded ones. Compared as text. */
function newLines(from: string, into: string, folded: (line: string) => boolean): string {
  const known = new Set(into.split("\n"));
  let lines = "";

  for (const line of from.split("\n")) {
    if (line !== "" && !known.has(line) && !folded(line)) {
      known.add(line);
      lines += `${line}\n`;
    }
  }

  return lines;
}

/**
 * Whether a log line is already folded into this folder's snapshot: no log needs it any more, so one that lacks it
 * pruned it on purpose. A missing or unreadable snapshot folds nothing.
 */
function foldedBy(snapshotText: string | undefined): (line: string) => boolean {
  const seen = new Map(Object.entries(snapshotText === undefined ? {} : parseSnapshot(snapshotText).snapshot.seen));

  return (line) => {
    const [change] = parseLog(line).changes;

    return change !== undefined && change.ts <= (seen.get(change.device) ?? -Infinity);
  };
}

/** `remote`'s lines without the folded ones `local` has pruned: Drive's copy of a log only this PC writes. */
function withoutPruned(remote: string, local: string, folded: (line: string) => boolean): string {
  const here = new Set(local.split("\n"));

  return remote
    .split("\n")
    .filter((line) => line !== "" && (here.has(line) || !folded(line)))
    .map((line) => `${line}\n`)
    .join("");
}

/** `text` after appending `lines`, as Backend.append does it: on a fresh line. */
function appended(text: string, lines: string): string {
  return lines === "" ? text : `${text}${text !== "" && !text.endsWith("\n") ? "\n" : ""}${lines}`;
}

/** The local log's changes that Drive's copy does not hold (by device and time). */
function changesDriveLacks(localText: string, remoteText: string): Change[] {
  const onDrive = new Set(parseLog(remoteText).changes.map((c) => `${c.device}\t${c.ts}`));

  return parseLog(localText).changes.filter((c) => !onDrive.has(`${c.device}\t${c.ts}`));
}

/**
 * One round: each sync file goes the way it changed since the last round. What this device writes (its own log, the
 * snapshot) goes up when changed here. Any other log changed here is merged line by line with Drive's copy, never
 * overwritten: it may be this PC's MCP server log (written here, so it must keep going up) or a stale copy of
 * another device's log (whose missing lines come back from Drive). The snapshot changed on both sides (a second
 * device connecting, two devices compacting) is merged, not overwritten: what only the other one held may already be
 * pruned from the logs. Drive may hold two files of one name (two first uploads at once); the first listed is used, and
 * a device whose last round used the other copy merges into it.
 * Nothing is deleted: a log only grows or is pruned in place, and the snapshot is rewritten.
 */
export async function syncWithDrive(local: Backend, drive: DriveFiles, device: string, synced: Synced): Promise<DriveSyncResult> {
  const next: Synced = { ...synced };
  const pushed: string[] = [];
  const pulled: string[] = [];
  /** Log lines only this folder held, merged into Drive's logs this round: the snapshot merge must not hide them. */
  const localOnly: Change[] = [];
  /** MCP log prunes deferred until Drive's snapshot.json is up to date, so a failed snapshot upload never drops folded lines. */
  const pendingPrunes: PendingPrune[] = [];
  const snapshotText = await local.read("snapshot.json");
  const folded = foldedBy(snapshotText);
  const remote = new Map<string, RemoteFile>();

  for (const file of await drive.list()) {
    if (isOwnSyncFile(file.name) && !remote.has(file.name)) {
      remote.set(file.name, file);
    }
  }

  const snapshotFile = remote.get("snapshot.json");
  const snapshotRecorded = synced["snapshot.json"];
  const snapshotLast = snapshotFile === undefined || (snapshotRecorded?.id !== undefined && snapshotRecorded.id !== snapshotFile.id) ? undefined : snapshotRecorded;
  const snapshotHash = snapshotText === undefined ? undefined : await hash(snapshotText);
  const snapshotOnDrive = snapshotFile !== undefined && snapshotHash !== undefined && snapshotHash === snapshotLast?.local && snapshotFile.md5 === snapshotLast?.remote;
  let snapshotSynced = snapshotOnDrive;

  const names = new Set([...(await local.list()).filter(isOwnSyncFile), ...remote.keys()]);

  // Sorted, so every log-*.jsonl comes before snapshot.json and localOnly is complete when the snapshot is merged.
  for (const name of [...names].toSorted()) {
    const text = await local.read(name);
    const localHash = text === undefined ? undefined : await hash(text);
    const file = remote.get(name);
    const recorded = synced[name];
    // Recorded for another Drive file of this name, or a file no longer on Drive: compare from scratch so missing
    // Drive files are re-uploaded and diverged copies are merged rather than overwritten.
    const last = file === undefined || (recorded?.id !== undefined && recorded.id !== file.id) ? undefined : recorded;
    const localChanged = localHash !== undefined && localHash !== last?.local;
    const remoteChanged = file !== undefined && file.md5 !== last?.remote;
    const ours = name === logName(device) || name === "snapshot.json";

    if (name === "snapshot.json") {
      if (remoteChanged && file !== undefined) {
        const remoteText = await drive.download(file.id);
        const remoteSnap = assertValidSnapshot(remoteText);
        const localSnap = text === undefined ? undefined : assertValidSnapshot(text);

        // Normal compaction pulled from another device: accept it directly so purged fields and expired tombstones
        // from the newer snapshot are never resurrected by merging our older snapshot back over it.
        const fastForward =
          !localChanged &&
          last !== undefined &&
          localOnly.length === 0 &&
          localSnap !== undefined &&
          snapshotCovers(remoteSnap, localSnap);

        if (!fastForward && (text !== undefined || (last === undefined && localOnly.length > 0))) {
          const merged = mergeSnapshots(text, remoteText, localOnly);
          const mergedSnap = parseSnapshot(merged).snapshot;

          if (!sameSnapshot(mergedSnap, remoteSnap)) {
            await local.write(name, merged);

            const sent = await drive.update(file.id, merged);

            next[name] = { local: await hash(merged), remote: sent.md5, id: sent.id };
            pushed.push(name);
          } else {
            if (text !== remoteText) {
              await local.write(name, remoteText);
              pulled.push(name);
            }

            next[name] = { local: await hash(remoteText), remote: file.md5, id: file.id };
          }
        } else {
          if (text !== remoteText) {
            await local.write(name, remoteText);
            pulled.push(name);
          }

          next[name] = { local: await hash(remoteText), remote: file.md5, id: file.id };
        }

        snapshotSynced = true;
      } else if (localChanged && text !== undefined && localHash !== undefined) {
        assertValidSnapshot(text);

        const sent = file === undefined ? await drive.create(name, text) : await drive.update(file.id, text);

        next[name] = { local: localHash, remote: sent.md5, id: sent.id };
        pushed.push(name);
        snapshotSynced = true;
      }
    } else if (name === logName(device) && last === undefined && localChanged && file !== undefined && text !== undefined) {
      // No prior sync watermark (folder switch, reconnect, cleared localStorage): merge with Drive's existing log
      // for this device instead of overwriting uncompacted history with a fresh seed log.
      const remoteText = await drive.download(file.id);
      const merged = mergeLogTexts(text, remoteText);

      localOnly.push(...changesDriveLacks(text, remoteText));
      await local.write(name, merged);

      const sent = await drive.update(file.id, merged);

      next[name] = { local: await hash(merged), remote: sent.md5, id: sent.id };
      pushed.push(name);
    } else if (!ours && localChanged && file !== undefined && text !== undefined) {
      // Each side gets only the lines it lacks. The local file is appended to, never rewritten: this PC's MCP server
      // may append to its log meanwhile, and a rewrite of what was read before the download would drop that line.
      // Folded lines go nowhere: one side lacking them pruned them (the MCP server prunes its log as a device does).
      const remoteText = await drive.download(file.id);
      const toDrive = newLines(text, remoteText, folded);
      const toLocal = newLines(remoteText, text, folded);
      // An MCP log changed since the last synced round is this PC's (without a watermark, reconnect/folder switch may
      // hold another PC's MCP log, so only add to Drive). Wait until Drive's snapshot matches ours before pruning Drive.
      const canPruneDrive = name.startsWith("log-mcp-") && last !== undefined && snapshotText !== undefined;
      const driveAppendOnly = appended(remoteText, toDrive);
      const drivePruned = canPruneDrive ? appended(withoutPruned(remoteText, text, folded), toDrive) : driveAppendOnly;
      const deferPrune = !snapshotOnDrive && drivePruned !== driveAppendOnly;
      const driveText = deferPrune ? driveAppendOnly : drivePruned;
      let remoteMd5 = file.md5;

      if (last === undefined) {
        localOnly.push(...changesDriveLacks(text, remoteText));
      }

      if (toLocal !== "") {
        await local.append(name, toLocal);
        pulled.push(name);
      }

      if (driveText !== remoteText) {
        remoteMd5 = (await drive.update(file.id, driveText)).md5;
        pushed.push(name);
      }

      // What the file holds unless the MCP server wrote meanwhile; if it did, the next round sees a change and sends it.
      next[name] = { local: await hash(appended(text, toLocal)), remote: remoteMd5, id: file.id };

      if (deferPrune) {
        pendingPrunes.push({ name, id: file.id, content: drivePruned });
      }
    } else if (localChanged && (ours || file === undefined) && text !== undefined && localHash !== undefined) {
      const sent = file === undefined ? await drive.create(name, text) : await drive.update(file.id, text);

      next[name] = { local: localHash, remote: sent.md5, id: sent.id };
      pushed.push(name);
    } else if (remoteChanged && file !== undefined) {
      const received = await drive.download(file.id);

      if (name.startsWith("log-mcp-")) {
        // Never rewrite an MCP log: this PC's MCP server may append while the download is in flight.
        const toLocal = newLines(received, text ?? "", folded);

        if (toLocal !== "") {
          await local.append(name, toLocal);
          pulled.push(name);
        }

        next[name] = { local: await hash(appended(text ?? "", toLocal)), remote: file.md5, id: file.id };
      } else {
        await local.write(name, received);
        next[name] = { local: await hash(received), remote: file.md5, id: file.id };
        pulled.push(name);
      }
    }
  }

  if (snapshotSynced) {
    for (const prune of pendingPrunes) {
      const sent = await drive.update(prune.id, prune.content);
      const entry = next[prune.name];

      if (entry !== undefined) {
        next[prune.name] = { ...entry, remote: sent.md5 };
      }

      if (!pushed.includes(prune.name)) {
        pushed.push(prune.name);
      }
    }
  }

  return { synced: next, pushed, pulled };
}

const KEPT_HERE = "이 PC에는 그대로 저장됩니다.";

/** What the settings screen says after a failed round: Google's answer, a damaged snapshot, or else the network. */
export function driveFailureNote(error: Error | string): string {
  const message = error instanceof Error ? error.message : error;
  const status = Number(/^(?:Drive|Google token) HTTP (\d{3})/.exec(message)?.[1]);

  if (message.includes("snapshot.json is corrupt")) {
    return `동기화 스냅샷(snapshot.json)이 손상되어 Drive와 합치지 못했습니다. ${KEPT_HERE}`;
  }

  if (status === 403) {
    return `Google Drive가 요청을 거절했습니다(HTTP 403). 계속되면 연결 해제 후 다시 로그인하세요. ${KEPT_HERE}`;
  }

  if (status === 429 || status >= 500) {
    return `Google 쪽이 잠시 응답하지 못했습니다(HTTP ${status}). 잠시 뒤 다시 맞춥니다. ${KEPT_HERE}`;
  }

  if (status >= 400) {
    return `Google Drive가 요청을 받지 않았습니다(HTTP ${status}). ${KEPT_HERE}`;
  }

  return `Google Drive와 맞추지 못했습니다. 인터넷 연결을 확인하세요. ${KEPT_HERE}`;
}
