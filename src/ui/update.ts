import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useSyncExternalStore } from "react";
import { report } from "./report";

export type UpdateHandle = Pick<Update, "version" | "downloadAndInstall">;

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "latest" }
  | { phase: "available"; update: UpdateHandle }
  | { phase: "installing"; percent: number | undefined }
  | { phase: "failed"; action: "check" | "install"; message: string };

export type UpdateControl = {
  enabled: () => boolean;
  check: () => Promise<UpdateHandle | null>;
  relaunch: () => Promise<void>;
  report: (message: string) => void;
};

export type UpdateStore = {
  state: () => UpdateState;
  subscribe: (listener: () => void) => () => void;
  find: () => Promise<void>;
  install: (update: UpdateHandle) => Promise<void>;
};

/** Shared updater state so the startup notice and 마이페이지 → 정보 stay in sync and never install twice. */
export function createUpdateStore(control: UpdateControl): UpdateStore {
  let state: UpdateState = { phase: "idle" };
  let checkRun = 0;

  const listeners = new Set<() => void>();

  const set = (next: UpdateState) => {
    state = next;

    for (const listener of listeners) {
      listener();
    }
  };

  const find = async () => {
    if (!control.enabled() || state.phase === "checking" || state.phase === "installing") {
      return;
    }

    const run = ++checkRun;

    set({ phase: "checking" });

    try {
      const update = await control.check();

      if (checkRun !== run || state.phase === "installing") {
        return;
      }

      set(update === null ? { phase: "latest" } : { phase: "available", update });
    } catch (error) {
      if (checkRun !== run || state.phase === "installing") {
        return;
      }

      control.report(`update check failed: ${String(error)}`);
      set({ phase: "failed", action: "check", message: "업데이트를 확인하지 못했습니다. 인터넷 연결을 확인해 주세요." });
    }
  };

  const install = async (update: UpdateHandle) => {
    if (state.phase === "installing") {
      return;
    }

    checkRun += 1;

    let total = 0;
    let received = 0;

    set({ phase: "installing", percent: undefined });

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          set({ phase: "installing", percent: total > 0 ? Math.round((received / total) * 100) : undefined });
        }
      });
      await control.relaunch();
    } catch (error) {
      control.report(`update install failed: ${String(error)}`);
      set({ phase: "failed", action: "install", message: "업데이트를 설치하지 못했습니다. 잠시 후 다시 시도해 주세요." });
    }
  };

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    find,
    install,
  };
}

const updateStore = createUpdateStore({ enabled: isTauri, check, relaunch, report });

/** Checks GitHub Releases for a newer signed build and installs it (the installer closes and reopens the app). */
export function useUpdate() {
  const state = useSyncExternalStore(updateStore.subscribe, updateStore.state);

  return { state, find: updateStore.find, install: updateStore.install };
}
