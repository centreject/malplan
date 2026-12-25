import { addDays, type IsoDate } from "./date";
import type { Item } from "./item";
import type { Recurrence } from "./recurrence";
import { SLOT_START, formatClock, minutesOf, occurrencesOn, overdueTasks } from "./schedule";
import type { Slot } from "../parse/parseKorean";

export type Reminder = { key: string; title: string; body: string };

/** An item's `remindMinutes` meaning "no reminder"; leaving the field out means "the default lead". */
export const NO_REMINDER = -1;

const DAY = 24 * 60;

/** Morning summary of today's undecided items. */
const UNDECIDED_SUMMARY_AT = 8 * 60;

/** The summary is a morning nudge: an undecided item added in the afternoon does not set it off. */
const UNDECIDED_SUMMARY_UNTIL = 12 * 60;

/** Until when a slot's reminder still makes sense if the app was off as the slot began. */
const SLOT_OVER: Record<Slot, number> = { morning: 12 * 60, lunch: 14 * 60, dinner: 21 * 60, night: DAY };

export type SeenItems = ReadonlyMap<string, string>;

export type FreshItems = { seen: Map<string, string>; fresh: Set<string> | undefined };

/**
 * Tracks items by id and content so newly added or edited items can catch up on missed lead-time reminders,
 * while initial load (no `previous`) and unchanged items reloaded on a folder switch stay quiet.
 */
export function diffFreshItems(previous: SeenItems | undefined, items: readonly Item[]): FreshItems {
  const seen = new Map(items.map((item) => [item.id, itemFingerprint(item)]));

  if (previous === undefined) {
    return { seen, fresh: undefined };
  }

  const fresh = new Set<string>();

  for (const [id, fingerprint] of seen) {
    if (previous.get(id) !== fingerprint) {
      fresh.add(id);
    }
  }

  return { seen, fresh };
}

/** Stable content fingerprint independent of object identity or key order (e.g. after a folder reload). */
function itemFingerprint(item: Item): string {
  const { when, time } = item;

  const whenKey = when.kind === "single"
    ? ["s", when.date]
    : when.kind === "range"
      ? ["r", when.start, when.end]
      : when.kind === "none"
        ? ["n"]
        : ruleKey(when.rule);

  const timeKey = time.kind === "exact"
    ? ["e", time.start.hour, time.start.minute, time.end?.hour ?? null, time.end?.minute ?? null]
    : time.kind === "slot"
      ? ["sl", time.slot]
      : [time.kind];

  return JSON.stringify([item.title, item.kind, whenKey, timeKey, item.place ?? "", item.remindMinutes ?? null, [...item.done].toSorted()]);
}

function ruleKey(rule: Recurrence): string {
  const common = [rule.freq, rule.start, rule.until ?? "", rule.interval ?? 1, [...(rule.except ?? [])].toSorted()];

  switch (rule.freq) {
    case "daily":
      return JSON.stringify(common);
    case "weekly":
      return JSON.stringify([...common, [...rule.weekdays].toSorted((a, b) => a - b)]);
    case "monthly":
      return JSON.stringify("day" in rule ? [...common, rule.day] : [...common, rule.nth, rule.weekday]);
    case "yearly":
    case "lunarYearly":
      return JSON.stringify([...common, rule.month, rule.day]);
  }
}

/**
 * Where the next check starts (exclusive), given the last check. The minute last checked is checked again: an item
 * added or a setting changed within that minute would otherwise miss a reminder due in it. Crossing midnight from
 * yesterday keeps negative offsets relative to `today` so 00:00 and late-evening reminders are never skipped.
 * On start or after a multi-day gap, from a day before today's 00:00 (the longest lead): a reminder missed while the
 * app was off still fires if its item has not started, and the caller's sent list stops a repeat after a restart.
 */
export function checkFrom(previous: { today: IsoDate; minutes: number } | undefined, today: IsoDate): number {
  if (previous?.today === today) {
    return previous.minutes - 1;
  }

  if (previous?.today === addDays(today, -1)) {
    return previous.minutes - DAY - 1;
  }

  return -DAY - 1;
}

/**
 * Reminders whose fire time falls in (fromMinutes, toMinutes] of `today`.
 * Exact times fire `remindMinutes` (or the default) before the start, possibly on the day before;
 * slots fire when the slot starts (or their own lead before it); undecided items get one morning summary. The key identifies the
 * occurrence and its time, so the caller can avoid firing twice yet a moved item reminds again. Unfinished tasks from
 * earlier days get one morning summary too.
 * After a gap (the app was off, the PC slept), exact times that have passed are skipped and the label says the time
 * actually left; a slot still counts while it lasts.
 */
export function dueReminders(
  items: Item[],
  today: IsoDate,
  fromMinutes: number,
  toMinutes: number,
  defaultLead: number,
  fresh?: ReadonlySet<string>,
): Reminder[] {
  // Newly added or synced items (`fresh`) still fire if their lead time already passed before the item arrived,
  // as long as the item itself has not started yet (caller deduplicates via `sent`).
  const inWindow = (minute: number, id: string) => (fresh?.has(id) === true || minute > fromMinutes) && minute <= toMinutes;
  const reminders: Reminder[] = [];

  for (const offset of [0, 1]) {
    const date = addDays(today, offset);

    for (const { item, done } of occurrencesOn(items, date)) {
      if (done) {
        continue;
      }

      const time = item.time;

      if (time.kind === "exact") {
        const lead = item.remindMinutes ?? defaultLead;
        const start = offset * DAY + minutesOf(time.start);

        if (lead !== NO_REMINDER && inWindow(start - lead, item.id) && start >= toMinutes) {
          const where = item.place === undefined ? "" : ` · ${item.place}`;

          reminders.push({
            key: `${item.id}@${start - offset * DAY}-${lead}@${date}`,
            title: item.title,
            body: `${formatClock(time.start)}${where} (${leadLabel(start - toMinutes)})`,
          });
        }
      } else if (time.kind === "slot") {
        // When the slot starts, or the lead the item chose before it; "없음" is none, as for a set time.
        const lead = item.remindMinutes ?? 0;
        const start = offset * DAY + minutesOf(SLOT_START[time.slot]);
        const leadKey = lead === 0 ? "" : `-${lead}`;

        // Begun already: only for a reminder missed meanwhile, not for an item typed into a slot that is running.
        const due = start >= toMinutes ? inWindow(start - lead, item.id) : start - lead > fromMinutes && toMinutes < SLOT_OVER[time.slot];

        if (lead !== NO_REMINDER && due) {
          // At the slot: the place, as before. Ahead of it, when, as for a set time: "하루 전" must say it is tomorrow.
          const body = lead === 0 ? item.place ?? "" : `${formatClock(SLOT_START[time.slot])}${item.place === undefined ? "" : ` · ${item.place}`} (${leadLabel(start - toMinutes)})`;

          reminders.push({ key: `${item.id}@${start - offset * DAY}${leadKey}@${date}`, title: item.title, body });
        }
      }
    }
  }

  const undecided = occurrencesOn(items, today).filter((o) => !o.done && o.item.time.kind === "undecided" && o.item.remindMinutes !== NO_REMINDER);

  // Any minute of the morning, not only 08:00: a PC turned on at 9 still gets it. The key keeps it to once a day.
  if (undecided.length > 0 && toMinutes >= UNDECIDED_SUMMARY_AT && toMinutes < UNDECIDED_SUMMARY_UNTIL) {
    reminders.push({
      key: `undecided@${today}`,
      title: `오늘 시간 미정 ${undecided.length}건`,
      body: undecided.map((o) => o.item.title).join(", "),
    });
  }

  // Same morning window and once-a-day key; only looked up in that window, every minute would cost more.
  const morning = toMinutes >= UNDECIDED_SUMMARY_AT && toMinutes < UNDECIDED_SUMMARY_UNTIL;
  const overdue = morning ? overdueTasks(items, today).filter((o) => o.item.remindMinutes !== NO_REMINDER) : [];

  if (overdue.length > 0) {
    reminders.push({
      key: `overdue@${today}`,
      title: `밀린 할 일 ${overdue.length}건`,
      body: overdue.map((o) => o.item.title).join(", "),
    });
  }

  return reminders;
}

function leadLabel(minutes: number): string {
  if (minutes <= 0) {
    return "지금";
  }

  if (minutes >= DAY) {
    return "내일";
  }

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return hours === 0 ? `${rest}분 후` : rest === 0 ? `${hours}시간 후` : `${hours}시간 ${rest}분 후`;
}
