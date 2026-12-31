// iCalendar (RFC 5545) export so other calendar apps can import malplan's items.
import { addDays, daysInMonth, type IsoDate } from "./date";
import type { Item, ItemTime } from "./item";
import { expand, type Recurrence } from "./recurrence";
import { LUNAR_YEAR_RANGE } from "./holidays";
import { lookaheadDays } from "./lists";
import { firstOccurrence as firstInSchedule, isDone, minutesOf, SLOT_START } from "./schedule";
import type { ClockTime } from "../parse/parseKorean";

const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** One VCALENDAR text. `stamp` is DTSTAMP in UTC, e.g. "20261008T120000Z". */
export function toIcs(items: Item[], stamp: string): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//malplan//KO", "CALSCALE:GREGORIAN"];

  for (const item of items) {
    lines.push(...component(item, stamp));
  }

  lines.push("END:VCALENDAR");

  return lines.flatMap(fold).map((line) => `${line}\r\n`).join("");
}

function component(item: Item, stamp: string): string[] {
  const common = [`UID:${item.id}@malplan`, `DTSTAMP:${stamp}`, `SUMMARY:${escape(item.title)}`];

  if (item.place !== undefined) {
    common.push(`LOCATION:${escape(item.place)}`);
  }

  if (item.note !== undefined) {
    common.push(`DESCRIPTION:${escape(item.note)}`);
  }

  if (item.when.kind === "none") {
    return ["BEGIN:VTODO", ...common, `STATUS:${isDone(item, undefined) ? "COMPLETED" : "NEEDS-ACTION"}`, "END:VTODO"];
  }

  const when = item.when;
  const first = when.kind === "single" ? when.date : when.kind === "range" ? when.start : firstOccurrence(when.rule);
  const last = when.kind === "range" ? when.end : first;
  const clock = startClock(item);

  // A timed range happens at that time on each of its days (as reminders and the day view show it), not as one long event.
  const timing = clock === undefined
    ? [`DTSTART;VALUE=DATE:${compact(first)}`, `DTEND;VALUE=DATE:${compact(addDays(last, 1))}`]
    : [`DTSTART:${stampOf(first, clock)}`, `DTEND:${endStamp(item, first, clock)}`];

  const recurrence =
    when.kind === "recurring"
      ? recurrenceLines(when.rule, clock)
      : when.kind === "range" && clock !== undefined
        ? [`RRULE:FREQ=DAILY;UNTIL=${compact(last)}T235959`]
        : [];

  // A dated task is an event to other calendars; these notes let malplan's own import keep kind, timed ranges and time.
  const meta: string[] = [];

  if (item.kind === "task") {
    meta.push("X-MALPLAN-KIND:task");
  }

  if (when.kind === "range" && clock !== undefined) {
    meta.push(`X-MALPLAN-RANGE:${last}`);
  }

  if (when.kind === "recurring" && when.rule.freq === "lunarYearly") {
    meta.push(lunarMeta(when.rule));
  }

  const note = timeNote(item.time);

  if (note !== undefined) {
    meta.push(`X-MALPLAN-TIME:${note}`);
  }

  return ["BEGIN:VEVENT", ...common, ...meta, ...timing, ...recurrence, "END:VEVENT"];
}

/**
 * X-MALPLAN-TIME, for a time DTSTART/DTEND alone read back as another one: 미정 goes out as all-day, a slot (at its
 * start) and a time with no end with a one-hour end, and an end at the start's own time (a day later) reads as none.
 */
function timeNote(time: ItemTime): string | undefined {
  switch (time.kind) {
    case "undecided":
      return "undecided";
    case "slot":
      return time.slot;
    case "exact":
      if (time.end === undefined) return "noend";

      return minutesOf(time.end) === minutesOf(time.start) ? "24h" : undefined;
    case "anytime":
      return undefined;
  }
}

function startClock(item: Item): ClockTime | undefined {
  if (item.time.kind === "exact") {
    return item.time.start;
  }

  return item.time.kind === "slot" ? SLOT_START[item.time.slot] : undefined;
}

/** Exact end if given, else one hour after the start; an end at or before the start is on the next day. */
function endStamp(item: Item, date: IsoDate, start: ClockTime): string {
  const from = start.hour * 60 + start.minute;
  const end = item.time.kind === "exact" && item.time.end !== undefined ? item.time.end.hour * 60 + item.time.end.minute : from + 60;
  const to = end > from ? end : end + 24 * 60;

  return stampOf(addDays(date, Math.floor(to / (24 * 60))), { hour: Math.floor(to / 60) % 24, minute: to % 60 });
}

function lunarMeta(rule: Recurrence & { freq: "lunarYearly" }): string {
  const parts = [`${rule.month}-${rule.day}`];

  if (rule.interval !== undefined && rule.interval > 1) {
    parts.push(`INTERVAL=${rule.interval}`);
  }

  if (rule.until !== undefined) {
    parts.push(`UNTIL=${rule.until}`);
  }

  return `X-MALPLAN-LUNAR:${parts.join(";")}`;
}

function exdateLine(except: readonly IsoDate[] | undefined, clock: ClockTime | undefined): string | undefined {
  if (except === undefined || except.length === 0) {
    return undefined;
  }

  return clock === undefined
    ? `EXDATE;VALUE=DATE:${except.map(compact).join(",")}`
    : `EXDATE:${except.map((d) => stampOf(d, clock)).join(",")}`;
}

function recurrenceLines(rule: Recurrence, clock: ClockTime | undefined): string[] {
  const exdate = exdateLine(rule.except, clock);

  // RFC 5545 has no lunar rule: every date to the end of the lunar table goes as RDATE (skipped ones already left out),
  // and EXDATE carries skipped dates back into malplan's own import.
  if (rule.freq === "lunarYearly") {
    const dates = expand(rule, { from: rule.start, to: rule.until ?? LUNAR_TABLE_END }).slice(1);
    const lines: string[] = [];

    if (dates.length > 0) {
      lines.push(clock === undefined ? `RDATE;VALUE=DATE:${dates.map(compact).join(",")}` : `RDATE:${dates.map((d) => stampOf(d, clock)).join(",")}`);
    }

    if (exdate !== undefined) {
      lines.push(exdate);
    }

    return lines;
  }

  const parts = [`FREQ=${rule.freq === "daily" ? "DAILY" : rule.freq === "weekly" ? "WEEKLY" : rule.freq === "monthly" ? "MONTHLY" : "YEARLY"}`];

  if (rule.interval !== undefined && rule.interval > 1) {
    parts.push(`INTERVAL=${rule.interval}`);
  }

  if (rule.freq === "weekly") {
    // malplan counts every-other-week from Sunday; other calendars default to Monday.
    parts.push(`BYDAY=${rule.weekdays.map((d) => BYDAY[d]).join(",")}`, "WKST=SU");
  } else if (rule.freq === "monthly") {
    parts.push("day" in rule ? monthDay(rule.day) : `BYDAY=${rule.nth}${BYDAY[rule.weekday] ?? "SU"}`);
  } else if (rule.freq === "yearly") {
    // 2026: a February of 28 days, so 2/29 is that month's last day.
    parts.push(`BYMONTH=${rule.month}`, `BYMONTHDAY=${rule.day > daysInMonth(2026, rule.month) ? -1 : rule.day}`);
  }

  if (rule.until !== undefined) {
    parts.push(`UNTIL=${compact(rule.until)}${clock === undefined ? "" : "T235959"}`);
  }

  const lines = [`RRULE:${parts.join(";")}`];

  if (exdate !== undefined) {
    lines.push(exdate);
  }

  return lines;
}

/**
 * malplan puts a day a month does not have on its last day. RFC 5545 skips that month, so 29일 to 31일 go out as the
 * last of the days that exist.
 */
function monthDay(day: number): string {
  if (day <= 28) return `BYMONTHDAY=${day}`;

  return day === 31 ? "BYMONTHDAY=-1" : `BYMONTHDAY=${[28, 29, 30].filter((d) => d <= day).join(",")};BYSETPOS=-1`;
}

/** DTSTART must be an actual occurrence. */
function firstOccurrence(rule: Recurrence): IsoDate {
  if (rule.freq === "lunarYearly") {
    return expand(rule, { from: rule.start, to: rule.until ?? LUNAR_TABLE_END })[0] ?? rule.start;
  }

  return firstInSchedule(rule, rule.start, lookaheadDays(rule)) ?? rule.start;
}

const compact = (date: IsoDate) => date.replaceAll("-", "");

/** The last solar day the lunar table reaches (its last year's 12월 falls early the next year). */
const LUNAR_TABLE_END: IsoDate = `${LUNAR_YEAR_RANGE.last + 1}-12-31`;

const pad = (n: number) => String(n).padStart(2, "0");

const stampOf = (date: IsoDate, clock: ClockTime) => `${compact(date)}T${pad(clock.hour)}${pad(clock.minute)}00`;

function escape(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll(";", "\\;").replaceAll(",", "\\,").replaceAll(/\r?\n/g, "\\n");
}

/** Split into lines of at most 75 octets; continuation lines start with a space. */
function fold(line: string): string[] {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = "";

  for (const char of line) {
    const limit = out.length === 0 ? 75 : 74;

    if (encoder.encode(current + char).length > limit) {
      out.push(out.length === 0 ? current : ` ${current}`);
      current = "";
    }

    current += char;
  }

  out.push(out.length === 0 ? current : ` ${current}`);

  return out;
}
