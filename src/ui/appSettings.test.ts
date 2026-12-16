import { describe, expect, it } from "vitest";
import { closesToTray, comboFromKey, createShortcutQueue, parseAppSettings, shortcutLabel, type AppSettings } from "./appSettings";

const DEFAULT_COMBO = "CommandOrControl+Alt+KeyM";

describe("parseAppSettings", () => {
  it("defaults: tray on, close to tray, shortcut on", () => {
    expect(parseAppSettings(null)).toEqual({ tray: true, closeToTray: true, shortcut: true, combo: DEFAULT_COMBO });
  });

  it("keeps stored values and fills missing ones", () => {
    expect(parseAppSettings('{"closeToTray":false}')).toEqual({ tray: true, closeToTray: false, shortcut: true, combo: DEFAULT_COMBO });
  });

  it("falls back to defaults on garbage", () => {
    expect(parseAppSettings("not json")).toEqual(parseAppSettings(null));
    expect(parseAppSettings('{"tray":"yes"}')).toEqual(parseAppSettings(null));
  });
});

describe("closesToTray", () => {
  it("never hides to a tray that is not shown", () => {
    expect(closesToTray({ tray: false, closeToTray: true, shortcut: true, combo: DEFAULT_COMBO })).toBe(false);
    expect(closesToTray({ tray: true, closeToTray: true, shortcut: true, combo: DEFAULT_COMBO })).toBe(true);
  });
});

function press(code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>>) {
  return { code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods };
}

describe("comboFromKey", () => {
  it("needs a modifier and a non-modifier key", () => {
    expect(comboFromKey(press("KeyK", {}))).toBeUndefined();
    expect(comboFromKey(press("ShiftLeft", { shiftKey: true }))).toBeUndefined();
    expect(comboFromKey(press("KeyK", { ctrlKey: true, shiftKey: true }))).toBe("CommandOrControl+Shift+KeyK");
    expect(comboFromKey(press("Space", { altKey: true }))).toBe("Alt+Space");
  });

  it("is shown the way people write it", () => {
    expect(shortcutLabel("CommandOrControl+Shift+KeyK")).toBe("Ctrl+Shift+K");
    expect(shortcutLabel("Alt+Digit1")).toBe("Alt+1");
    expect(shortcutLabel(DEFAULT_COMBO)).toBe("Ctrl+Alt+M");
  });
});

describe("createShortcutQueue", () => {
  it("rolls back a conflicting combo in storage, preserves concurrent tray changes, and clears status()", async () => {
    let stored: AppSettings = { tray: true, closeToTray: true, shortcut: true, combo: DEFAULT_COMBO };
    const calls: string[] = [];

    const queue = createShortcutQueue({
      load: () => stored,
      save: (next) => {
        stored = next;
      },
      register: async (enabled, combo) => {
        calls.push(`${enabled ? "on" : "off"}:${combo}`);

        return combo === "Alt+KeyA" ? "taken" : null;
      },
    });

    const first = queue.commit(true, "Alt+KeyA", { enabled: true, combo: DEFAULT_COMBO });

    // A concurrent tray toggle while registration is in flight must not be lost on rollback.
    stored = { ...stored, tray: false };

    expect(await first).toEqual({ combo: DEFAULT_COMBO, error: "taken" });
    expect(stored).toEqual({ tray: false, closeToTray: true, shortcut: true, combo: DEFAULT_COMBO });
    expect(await queue.status()).toBeNull();
    expect(calls).toEqual(["on:Alt+KeyA", `on:${DEFAULT_COMBO}`]);

    // A quick valid combo queued after a conflicting one still finishes with the valid combo persisted.
    const conflict = queue.commit(true, "Alt+KeyA", { enabled: true, combo: DEFAULT_COMBO });
    const valid = queue.commit(true, "Alt+KeyB", { enabled: true, combo: DEFAULT_COMBO });

    expect(await conflict).toEqual({ combo: DEFAULT_COMBO, error: "taken" });
    expect(await valid).toEqual({ combo: "Alt+KeyB", error: null });
    expect(stored.combo).toBe("Alt+KeyB");
    expect(await queue.status()).toBeNull();
  });
});
