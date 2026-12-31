// Data for the list page: every task by section, and recurring items grouped by the day they happen.
import { dayNumber, type IsoDate, type Weekday } from "./date";
import { WEEKDAY_NAMES, monthDayLabel, nthWeekdayLabel, recurrenceLabel } from "./format";
import type { Item } from "./item";
import { expand, type Recurrence } from "./recurrence";
import { firstOccurrence, isDone, missedDates } from "./schedule";

export type RecurringEntry = { item: Item; rule: string; next: IsoDate | undefined };

export type RecurringGroup = { key: string; label: string; entries: RecurringEntry[] };

const LOOKAHEAD_DAYS = 800;

const MAX_LOOKAHEAD_DAYS = 366 * 20;

/** Wide enough to find upcoming occurrences for multi-year intervals (e.g. every 2 or 3 years). */
export function lookaheadDays(rule: Recurrence, minimum = LOOKAHEAD_DAYS): number {
  const interval = rule.interval ?? 1;
  const span = rule.freq === "yearly" || rule.freq === "lunarYearly" ? interval * 390 : rule.freq === "monthly" ? interval * 31 : rule.freq === "weekly" ? interval * 7 : interval;

  return Math.min(Math.max(minimum, span * 2), MAX_LOOKAHEAD_DAYS);
}

/**
 * Recurring items grouped by when they happen: daily, each weekday (an item on 월·수 shows in both),
 * day N of the month, nth weekday of the month, yearly date. `ended` lists finished series instead.
 */
export function groupRecurring(items: Item[], today: IsoDate, weekStart: Weekday, ended = false): RecurringGroup[] {
  const groups = new Map<string, RecurringGroup & { order: number }>();

  const add = (key: string, label: string, order: number, entry: RecurringEntry) => {
    const group = groups.get(key) ?? { key, label, order, entries: [] };

    group.entries.push(entry);
    groups.set(key, group);
  };

  for (const item of items) {
    if (item.when.kind !== "recurring") {
      continue;
    }

    const rule = item.when.rule;

    if (ended && rule.until === undefined) {
      continue;
    }

    const from = rule.start > today ? rule.start : today;
    const pastUntil = rule.until !== undefined && rule.until < from;
    const next = pastUntil ? undefined : nextOccurrence(rule, today);
    const finished = pastUntil || (reachesEnd(rule, today) && next === undefined);

    if (finished !== ended) {
      continue;
    }

    const entry = { item, rule: recurrenceLabel(rule), next };

    for (const [key, label, order] of groupKeys(rule, weekStart)) {
      add(key, label, order, entry);
    }
  }

  return [...groups.values()]
    .toSorted((a, b) => a.order - b.order)
    .map(({ key, label, entries }) => ({ key, label, entries }));
}

/** [key, label, sort order] for each group an item belongs to. */
function groupKeys(rule: Recurrence, weekStart: Weekday): [string, string, number][] {
  switch (rule.freq) {
    case "daily":
      return [["daily", "매일·며칠마다", 0]];
    case "weekly":
      return rule.weekdays.map((d) => [`w${d}`, `${WEEKDAY_NAMES[d]}요일`, 100 + ((d - weekStart + 7) % 7)]);
    case "monthly":
      return "day" in rule
        ? [[`md${rule.day}`, `매월 ${monthDayLabel(rule.day)}`, 200 + rule.day]]
        : [[`mn${rule.nth}-${rule.weekday}`, `매월 ${nthWeekdayLabel(rule.nth, rule.weekday)}`, 300 + (rule.nth === -1 ? 9 : rule.nth) * 10 + rule.weekday]];
    case "yearly":
      return [[`y${rule.month}-${rule.day}`, `매년 ${rule.month}/${rule.day}`, 400 + rule.month * 40 + rule.day]];
    case "lunarYearly":
      return [[`l${rule.month}-${rule.day}`, `매년 음력 ${rule.month}/${rule.day}`, 1000 + rule.month * 40 + rule.day]];
  }
}

function nextOccurrence(rule: Recurrence, today: IsoDate): IsoDate | undefined {
  const from = rule.start > today ? rule.start : today;

  return firstOccurrence(rule, from, lookaheadDays(rule));
}

/** Whether `rule` has an end date within the lookahead window (or already passed). */
function reachesEnd(rule: Recurrence, today: IsoDate): boolean {
  if (rule.until === undefined) {
    return false;
  }

  const from = rule.start > today ? rule.start : today;

  return rule.until < from || dayNumber(rule.until) - dayNumber(from) <= lookaheadDays(rule);
}

export type TaskEntry = { item: Item; date: IsoDate | undefined };

export type TaskSections = Record<"overdue" | "today" | "upcoming" | "undated" | "done", TaskEntry[]>;

function byDate(a: TaskEntry, b: TaskEntry): number {
  return (a.date ?? "").localeCompare(b.date ?? "");
}

function byUpcomingDate(a: TaskEntry, b: TaskEntry): number {
  return (a.date ?? "9999").localeCompare(b.date ?? "9999");
}

/** Every task, sorted into the list page's sections. Events are left out. */
export function taskSections(items: Item[], today: IsoDate): TaskSections {
  const sections: TaskSections = { overdue: [], today: [], upcoming: [], undated: [], done: [] };

  for (const item of items) {
    if (item.kind !== "task") {
      continue;
    }

    if (item.when.kind === "none") {
      (isDone(item, undefined) ? sections.done : sections.undated).push({ item, date: undefined });
      continue;
    }

    const missed = missedDates(item, today);

    if (missed.length > 0) {
      sections.overdue.push({ item, date: missed.at(-1) });
    }

    const next = upcomingDate(item, today);

    if (next === today) {
      sections.today.push({ item, date: next });
    } else if (next !== undefined) {
      sections.upcoming.push({ item, date: next });
    } else if (missed.length === 0) {
      if (item.when.kind !== "recurring") {
        sections.done.push({ item, date: lastDate(item) });
      } else if (!reachesEnd(item.when.rule, today)) {
        // An endless (or beyond-lookahead) recurring task never finishes: keep it upcoming.
        sections.upcoming.push({ item, date: undefined });
      } else {
        // Over, even with every occurrence skipped (no date then): it must stay reachable from the list.
        sections.done.push({ item, date: lastDate(item) });
      }
    }
  }

  return {
    overdue: sections.overdue.toSorted(byDate),
    today: sections.today,
    upcoming: sections.upcoming.toSorted(byUpcomingDate),
    undated: sections.undated,
    done: sections.done.toSorted((a, b) => -byDate(a, b)),
  };
}

/** First not-done date from today on. */
function upcomingDate(item: Item, today: IsoDate): IsoDate | undefined {
  switch (item.when.kind) {
    case "single":
      return item.when.date >= today && !isDone(item, undefined) ? item.when.date : undefined;
    case "range":
      return item.when.end >= today && !isDone(item, undefined) ? (item.when.start > today ? item.when.start : today) : undefined;
    case "recurring": {
      const from = item.when.rule.start > today ? item.when.rule.start : today;

      return firstOccurrence(item.when.rule, from, lookaheadDays(item.when.rule), (d) => !isDone(item, d));
    }

    case "none":
      return undefined;
  }
}

/** The item's last day, for a repeating one its last real occurrence; undefined when it has none or never ends. */
export function lastDate(item: Item): IsoDate | undefined {
  switch (item.when.kind) {
    case "single":
      return item.when.date;
    case "range":
      return item.when.end;
    case "recurring": {
      // The end date need not be an occurrence ("10/12까지 매주 수요일" ends on 10/7), and a check lives on one.
      const { start, until } = item.when.rule;

      return until === undefined ? undefined : expand(item.when.rule, { from: start, to: until }).at(-1);
    }

    case "none":
      return undefined;
  }
}
