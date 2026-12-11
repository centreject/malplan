import { addDays, type IsoDate } from "./date";
import type { Item } from "./item";
import { SLOT_START, formatClock, minutesOf, occurrencesOn, overdueTasks } from "./schedule";

export type Reminder = { key: string; title: string; body: string };

/** An item's `remindMinutes` meaning "no reminder"; leaving the field out means "the default lead". */
export const NO_REMINDER = -1;

const DAY = 24 * 60;

/** Morning summary of today's undecided items. */
const UNDECIDED_SUMMARY_AT = 8 * 60;

/** The summary is a morning nudge: an undecided item added in the afternoon does not set it off. */
const UNDECIDED_SUMMARY_UNTIL = 12 * 60;

/**
 * Where the next check starts (exclusive), given the last check. The minute last checked is checked again: an item
 * added or a setting changed within that minute would otherwise miss a reminder due in it. Crossing midnight from
 * yesterday keeps negative offsets relative to `today` so 00:00 and late-evening reminders are never skipped.
 * On start or after a multi-day gap, only the current minute.
 */
export function checkFrom(previous: { today: IsoDate; minutes: number } | undefined, today: IsoDate, minutes: number): number {
  if (previous === undefined) {
    return minutes - 1;
  }

  if (previous.today === today) {
    return previous.minutes - 1;
  }

  if (previous.today === addDays(today, -1)) {
    return previous.minutes - DAY - 1;
  }

  return minutes - 1;
}

/**
 * Reminders whose fire time falls in (fromMinutes, toMinutes] of `today`.
 * Exact times fire `remindMinutes` (or the default) before the start, possibly on the day before;
 * slots fire when the slot starts (or their own lead before it); undecided items get one morning summary. The key identifies the
 * occurrence and its time, so the caller can avoid firing twice yet a moved item reminds again. Unfinished tasks from
 * earlier days get one morning summary too.
 * After a gap (the PC slept), items that have already started are skipped and the label says the time
 * actually left.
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

        if (lead !== NO_REMINDER && inWindow(start - lead, item.id) && start >= toMinutes) {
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
  const overdue = morning ? overdueTasks(items, today) : [];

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
