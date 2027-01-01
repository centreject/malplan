import { invoke, isTauri } from "@tauri-apps/api/core";
import { TrayIcon } from "@tauri-apps/api/tray";
import { register, unregister, type ShortcutEvent } from "@tauri-apps/plugin-global-shortcut";
import * as v from "valibot";
import { parseStored, readStored, saveStored } from "../storage/localStore";

/** Always-on window behaviour. Autostart is not stored here: the OS holds the truth. */
const AppSettingsSchema = v.object({
  tray: v.optional(v.boolean(), true),
  closeToTray: v.optional(v.boolean(), true),
  shortcut: v.optional(v.boolean(), true),
  /** Accelerator for the global shortcut, as the plugin parses it. Not Ctrl+Alt+Space: the Claude app holds that one. */
  combo: v.optional(v.string(), "CommandOrControl+Alt+KeyM"),
});

export type AppSettings = v.InferOutput<typeof AppSettingsSchema>;

/** "CommandOrControl+Alt+KeyK" as the user sees it: "Ctrl+Alt+K". */
export function shortcutLabel(combo: string): string {
  return combo
    .split("+")
    .map((part) => (part === "CommandOrControl" ? "Ctrl" : part.replace(/^(?:Key|Digit)(.)$/, "$1")))
    .join("+");
}

type KeyPress = { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };

/** A pressed combination as an accelerator, or undefined until it has a modifier and a non-modifier key. */
export function comboFromKey(key: KeyPress): string | undefined {
  const modifiers = [key.ctrlKey && "CommandOrControl", key.altKey && "Alt", key.shiftKey && "Shift", key.metaKey && "Super"].filter(
    (part): part is string => part !== false,
  );

  if (modifiers.length === 0 || key.code === "" || /^(?:Control|Alt|Shift|Meta|OS)(?:Left|Right)?$/.test(key.code)) {
    return undefined;
  }

  return [...modifiers, key.code].join("+");
}

const STORAGE_KEY = "malplan.appSettings";

/** Parses the stored JSON; anything missing or malformed falls back to defaults. */
export function parseAppSettings(raw: string | null): AppSettings {
  return parseStored(raw, AppSettingsSchema, v.parse(AppSettingsSchema, {}));
}

export function loadAppSettings(): AppSettings {
  return parseAppSettings(readStored(STORAGE_KEY));
}

export function saveAppSettings(settings: AppSettings): void {
  saveStored(STORAGE_KEY, settings);
}

/** Closing hides to the tray only while there is a tray icon to come back from. */
export function closesToTray(settings: AppSettings): boolean {
  return settings.tray && settings.closeToTray;
}

/** Puts the cursor in the sentence input. */
export function focusInput(): void {
  document.getElementById("quick-add-input")?.focus();
}

/** Rust shows and focuses the window on the same press; here we only move focus to the input. */
function focusQuickAdd(event: ShortcutEvent): void {
  if (event.state === "Pressed") {
    focusInput();
  }
}

/** The combo this app holds now, so a change releases the old one. */
let registered: string | undefined;

async function registerShortcut(enabled: boolean, combo: string): Promise<string | null> {
  if (!isTauri()) {
    return null;
  }

  if (registered !== undefined) {
    await unregister(registered).catch(() => undefined);
    registered = undefined;
  }

  // After a webview reload, JS forgets `registered` while Rust still holds our combo: release it before re-registering.
  await unregister(combo).catch(() => undefined);

  if (!enabled) {
    return null;
  }

  try {
    await register(combo, focusQuickAdd);
    registered = combo;

    return null;
  } catch {
    return `${shortcutLabel(combo)}를 다른 프로그램이 이미 쓰고 있어 등록하지 못했습니다. 다른 조합으로 바꿔 보세요.`;
  }
}

export type ShortcutIo = {
  register: (enabled: boolean, combo: string) => Promise<string | null>;
  load: () => AppSettings;
  save: (settings: AppSettings) => void;
};

export type ShortcutRollback = { enabled: boolean; combo: string };

export type ShortcutChange = { combo: string; error: string | null };

/**
 * Serialized global-shortcut queue. Persists a new combo only once registered; when a new combo is taken by
 * another program, restores `rollback` inside the same queue so closing the settings window never leaves a
 * broken combo in storage and `status()` reflects the settled registration.
 */
export function createShortcutQueue(io: ShortcutIo) {
  let latest: Promise<string | null> = Promise.resolve(null);

  const apply = (enabled: boolean, combo: string): Promise<string | null> => {
    // Queued, so a quick change never races the previous unregister.
    latest = latest.then(() => io.register(enabled, combo));

    return latest;
  };

  const commit = (enabled: boolean, combo: string, rollback?: ShortcutRollback): Promise<ShortcutChange> => {
    let settled: ShortcutChange = { combo, error: null };

    const run = latest.then(async () => {
      const error = await io.register(enabled, combo);

      if (error === null) {
        io.save({ ...io.load(), shortcut: enabled, combo });
        settled = { combo, error: null };

        return null;
      }

      if (rollback !== undefined && rollback.combo !== combo) {
        const restoredError = await io.register(rollback.enabled, rollback.combo);

        io.save({ ...io.load(), shortcut: rollback.enabled, combo: rollback.combo });
        settled = { combo: rollback.combo, error };

        // Main-window banner reflects whether the restored shortcut actually works, not the discarded attempt.
        return restoredError;
      }

      io.save({ ...io.load(), shortcut: enabled, combo });
      settled = { combo, error };

      return error;
    });

    latest = run;

    return run.then(() => settled);
  };

  return {
    status: () => latest,
    apply,
    commit,
  };
}

const shortcutQueue = createShortcutQueue({
  register: registerShortcut,
  load: loadAppSettings,
  save: saveAppSettings,
});

/** Error message from the latest shortcut registration (null when fine). Waits if one is in flight. */
export function shortcutStatus(): Promise<string | null> {
  return shortcutQueue.status();
}

/** Registers or releases the global shortcut. Resolves to an error message when the combo is taken. */
export function applyShortcut(enabled: boolean, combo: string): Promise<string | null> {
  return shortcutQueue.apply(enabled, combo);
}

/** Registers a shortcut change, persisting it on success or rolling back to `rollback` on conflict. */
export function commitShortcutChange(enabled: boolean, combo: string, rollback?: ShortcutRollback): Promise<ShortcutChange> {
  return shortcutQueue.commit(enabled, combo, rollback);
}

/** Pushes tray visibility and close behaviour to the native side. */
export async function applyWindowBehaviour(settings: AppSettings): Promise<void> {
  if (!isTauri()) {
    return;
  }

  await invoke("set_close_to_tray", { enabled: closesToTray(settings) });
  await (await TrayIcon.getById("main"))?.setVisible(settings.tray);
}

/** Startup: apply the persisted settings once. Call before the first render so shortcutStatus() sees it. */
export async function applyAppSettings(settings: AppSettings): Promise<void> {
  const shortcut = applyShortcut(settings.shortcut, settings.combo);

  await applyWindowBehaviour(settings);
  await shortcut;
}
