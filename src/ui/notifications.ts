import { isTauri } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useEffect, useRef } from "react";
import * as v from "valibot";
import type { Item } from "../domain/item";
import { checkFrom, diffFreshItems, dueReminders, type SeenItems } from "../domain/reminders";
import { loadStored, saveStored } from "../storage/localStore";
import type { Now } from "./useNow";

const SettingsSchema = v.object({
  enabled: v.optional(v.boolean(), false),
  lead: v.optional(v.number(), 10),
});

export type NotificationSettings = v.InferOutput<typeof SettingsSchema>;

const SETTINGS_KEY = "malplan.notifications";

const SENT_KEY = "malplan.sentReminders";

export function loadNotificationSettings(): NotificationSettings {
  return loadStored(SETTINGS_KEY, SettingsSchema, v.parse(SettingsSchema, {}));
}

export function saveNotificationSettings(settings: NotificationSettings): void {
  saveStored(SETTINGS_KEY, settings);
}

/** Ask the OS (or browser) for permission. Returns whether notifications may be shown. */
export async function ensurePermission(): Promise<boolean> {
  if (isTauri()) {
    return (await isPermissionGranted()) || (await requestPermission()) === "granted";
  }

  if (!("Notification" in window)) {
    return false;
  }

  return Notification.permission === "granted" || (await Notification.requestPermission()) === "granted";
}

export function notify(title: string, body: string): void {
  if (isTauri()) {
    sendNotification({ title, body });
  } else if ("Notification" in window && Notification.permission === "granted") {
    const shown = new Notification(title, { body });

    shown.addEventListener("click", () => window.focus());
  }
}

/** Keys already fired, kept for two days so a restart never repeats a reminder. */
function loadSent(): Set<string> {
  return new Set(loadStored(SENT_KEY, v.array(v.string()), []));
}

function saveSent(sent: Set<string>, today: string): void {
  // Keys end with "@YYYY-MM-DD"; keep today's and later. Without storage a reminder may repeat after a restart.
  saveStored(SENT_KEY, [...sent].filter((key) => (key.split("@").at(-1) ?? "") >= today));
}

/** Fires reminders as the clock passes them. Checks once per minute via `now`, from when the board is `ready` on. */
export function useReminders(items: Item[], now: Now, settings: NotificationSettings, ready = true): void {
  const last = useRef<Now | undefined>(undefined);
  const seenItems = useRef<SeenItems | undefined>(undefined);

  useEffect(() => {
    // Wait for the board to finish loading (startup or folder switch) so the initial empty board
    // never makes every loaded item look newly added.
    if (!ready) {
      return;
    }

    const previous = last.current;

    last.current = now;

    const { seen, fresh } = diffFreshItems(seenItems.current, items);

    seenItems.current = seen;

    if (!settings.enabled) {
      return;
    }

    // After a gap (the app was off, or the PC slept), dueReminders skips items that already started, so the gap never replays as a
    // burst of stale reminders.
    const from = checkFrom(previous, now.today);
    const sent = loadSent();
    const due = dueReminders(items, now.today, from, now.minutes, settings.lead, fresh).filter((r) => !sent.has(r.key));

    for (const reminder of due) {
      notify(reminder.title, reminder.body);
      sent.add(reminder.key);
    }

    if (due.length > 0) {
      saveSent(sent, now.today);
    }
  }, [items, now, settings, ready]);
}
