// iCalendar (RFC 5545) import: events and todos from another calendar app become malplan items. Text from outside, so
// every value is checked here and anything this app cannot represent is reported rather than guessed.
import * as v from "valibot";
import { addDays, dayNumber, daysInMonth, isRealDate, weekdayOf, type IsoDate, type Weekday } from "./date";
import type { Item, ItemTime, ItemWhen } from "./item";
import { expand, type Recurrence } from "./recurrence";
import { SLOT_START, doneKey } from "./schedule";
import type { ClockTime } from "../parse/parseKorean";

export type IcsImport = { items: Item[]; warnings: string[] };

/** One property line: name, parameters (upper-cased keys) and the raw value. */
type Property = { name: string; params: Map<string, string>; value: string };

/** A moment as written in the file: a date alone, or a date and a wall-clock time in `zone`'s terms. */
type Moment = { date: IsoDate; clock?: ClockTime };

const BYDAY: ReadonlyMap<string, Weekday> = new Map([["SU", 0], ["MO", 1], ["TU", 2], ["WE", 3], ["TH", 4], ["FR", 5], ["SA", 6]]);

/** How far a COUNT is looked for: a rule that never reaches its count in this time is read as endless. */
const COUNT_SEARCH_DAYS = 366 * 30;

/**
 * Reads a VCALENDAR text. `zone` is this device's time zone (e.g. "Asia/Seoul"): times in UTC or in another zone are
 * moved to it. Items go to `categoryId`. An item malplan exported keeps its id, so importing it again replaces it.
 */
export function parseIcs(text: string, zone: string, categoryId: string): IcsImport {
  const warnings: string[] = [];
  const items: Item[] = [];
  let skippedOverrides = 0;

  for (const component of components(unfold(text))) {
    const props = component.props;
    const first = (name: string) => props.find((p) => p.name === name);
    const summary = unescape(first("SUMMARY")?.value ?? "").trim();

    if (first("RECURRENCE-ID") !== undefined) {
      skippedOverrides += 1;
      continue;
    }

    if (first("STATUS")?.value.toUpperCase() === "CANCELLED") {
      continue;
    }

    const title = summary === "" ? "(제목 없음)" : summary;
    const built = component.kind === "VEVENT" ? eventWhen(props, zone, title, warnings) : todoWhen(props, zone, title, warnings);

    if (built === undefined) {
      warnings.push(`${title}: 날짜를 읽지 못해 건너뛰었습니다.`);
      continue;
    }

    const uid = first("UID")?.value.trim() ?? "";
    const ownId = uid.endsWith("@malplan") ? uid.slice(0, -"@malplan".length) : undefined;

    const item: Item = {
      id: uid === "" || ownId === "" ? `ics-${items.length}-${title}` : ownId ?? `ics-${uid}`,
      title,
      kind: component.kind === "VTODO" || first("X-MALPLAN-KIND")?.value.trim() === "task" ? "task" : "event",
      categoryId,
      when: built.when,
      time: built.time,
      done: [],
    };

    const place = unescape(first("LOCATION")?.value ?? "").trim();
    const note = unescape(first("DESCRIPTION")?.value ?? "").trim();

    if (place !== "") item.place = place;

    if (note !== "") item.note = note;

    if (component.kind === "VTODO" && first("STATUS")?.value.toUpperCase() === "COMPLETED") {
      const key = doneKey(item, undefined);

      // None for a repeating one: which of its days was done, the file does not say.
      item.done = key === undefined ? [] : [key];
    }

    items.push(item);
  }

  if (skippedOverrides > 0) {
    warnings.push(`반복 일정에서 따로 고친 회차 ${skippedOverrides}개는 가져오지 않았습니다(반복 규칙대로 들어갑니다).`);
  }

  return { items, warnings };
}

type Built = { when: ItemWhen; time: ItemTime };

function eventWhen(props: Property[], zone: string, title: string, warnings: string[]): Built | undefined {
  const startProp = props.find((p) => p.name === "DTSTART");
  const start = startProp === undefined ? undefined : moment(startProp, zone);

  if (start === undefined) {
    return undefined;
  }

  const endProp = props.find((p) => p.name === "DTEND");
  const end = endProp === undefined ? afterDuration(start, props.find((p) => p.name === "DURATION")?.value) : moment(endProp, zone);
  const time = ownTime(props.find((p) => p.name === "X-MALPLAN-TIME")?.value, timeOf(start, end), start, end);
  const rangeEnd = props.find((p) => p.name === "X-MALPLAN-RANGE")?.value.trim();

  if (rangeEnd !== undefined && isRealDate(rangeEnd) && rangeEnd >= start.date) {
    return { when: { kind: "range", start: start.date, end: rangeEnd }, time };
  }

  // malplan's own 음력 yearly repeat: other calendars only see its dates (RDATE), this brings the rule back.
  const lunarProp = props.find((p) => p.name === "X-MALPLAN-LUNAR");

  if (lunarProp !== undefined) {
    const rule = lunarRule(lunarProp.value, start.date, zone, props);

    if (rule !== undefined) {
      return { when: { kind: "recurring", rule }, time };
    }

    warnings.push(`${title}: 음력 반복 규칙을 읽지 못해 첫 날만 가져왔습니다.`);
  }

  const extraDates = props.flatMap((p) => (p.name === "RDATE" ? p.value.split(",") : [])).length;

  if (extraDates > 0) {
    warnings.push(`${title}: 따로 정한 날짜 ${extraDates}개(RDATE)는 가져오지 않았습니다.`);
  }

  // A date-only end is exclusive (the day after the last); a timed one past midnight within a day is an overnight time.
  const last = end === undefined ? start.date : start.clock === undefined || end.clock === undefined ? addDays(end.date, -1) : end.date;
  const overnight = start.clock !== undefined && end?.clock !== undefined && last === addDays(start.date, 1) && minutesOf(end.clock) <= minutesOf(start.clock);
  const severalDays = last > start.date && !overnight;
  const rrule = props.find((p) => p.name === "RRULE");

  if (rrule !== undefined) {
    const rule = recurrence(rrule.value, start.date, zone, props);

    if (rule !== undefined) {
      if (severalDays) {
        warnings.push(`${title}: 여러 날에 걸친 반복은 회차마다 첫 날만 넣었습니다.`);
      }

      return { when: { kind: "recurring", rule }, time };
    }

    warnings.push(`${title}: 반복 규칙을 읽지 못해 첫 날만 가져왔습니다.`);
  }

  if (severalDays) {
    return { when: { kind: "range", start: start.date, end: last }, time: start.clock === undefined ? time : { kind: "exact", start: start.clock } };
  }

  return { when: { kind: "single", date: start.date }, time };
}

function todoWhen(props: Property[], zone: string, title: string, warnings: string[]): Built | undefined {
  const dueProp = props.find((p) => p.name === "DUE") ?? props.find((p) => p.name === "DTSTART");

  if (dueProp === undefined) {
    return { when: { kind: "none" }, time: { kind: "anytime" } };
  }

  const due = moment(dueProp, zone);

  if (due === undefined) {
    return undefined;
  }

  const rrule = props.find((p) => p.name === "RRULE");
  const rule = rrule === undefined ? undefined : recurrence(rrule.value, due.date, zone, props);

  if (rrule !== undefined && rule === undefined) {
    warnings.push(`${title}: 반복 규칙을 읽지 못해 첫 날만 가져왔습니다.`);
  }

  return { when: rule === undefined ? { kind: "single", date: due.date } : { kind: "recurring", rule }, time: timeOf(due, undefined) };
}

function timeOf(start: Moment, end: Moment | undefined): ItemTime {
  if (start.clock === undefined) {
    return { kind: "anytime" };
  }

  return end?.clock === undefined || sameClock(end.clock, start.clock) ? { kind: "exact", start: start.clock } : { kind: "exact", start: start.clock, end: end.clock };
}

const SlotSchema = v.picklist(["morning", "lunch", "dinner", "night"]);

function spanMinutes(start: Moment, end: Moment | undefined): number | undefined {
  if (start.clock === undefined || end?.clock === undefined) {
    return undefined;
  }

  return (dayNumber(end.date) - dayNumber(start.date)) * 24 * 60 + minutesOf(end.clock) - minutesOf(start.clock);
}

/**
 * malplan's own X-MALPLAN-TIME (see ics.ts) for a time DTSTART/DTEND alone read as another one: "undecided", a slot,
 * "noend" or "24h". It counts only while they still read as malplan wrote them (including the exact day span), so a
 * time changed in another calendar wins; any other value is ignored.
 */
function ownTime(note: string | undefined, read: ItemTime, start: Moment, end: Moment | undefined): ItemTime {
  const value = note?.trim();

  // 미정 goes out as all-day.
  if (read.kind !== "exact") {
    return value === "undecided" && read.kind === "anytime" ? { kind: "undecided" } : read;
  }

  const span = spanMinutes(start, end);

  // An end at the start's own time, exactly a day later, reads back as none.
  if (read.end === undefined) {
    return value === "24h" && span === 24 * 60 ? { kind: "exact", start: read.start, end: read.start } : read;
  }

  // A slot and a time with no end go out with an end exactly one hour after the start.
  if (span !== 60) {
    return read;
  }

  if (value === "noend") {
    return { kind: "exact", start: read.start };
  }

  return v.is(SlotSchema, value) && sameClock(SLOT_START[value], read.start) ? { kind: "slot", slot: value } : read;
}

/** DTSTART/DTEND/DUE/EXDATE value: a date, a floating time, a UTC time ("Z"), or a time in its TZID. */
function moment(prop: Property, zone: string, value = prop.value.trim()): Moment | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value);

  if (match === null) {
    return undefined;
  }

  const [, y, mo, d, h, mi, , utc] = match;
  const date = `${y}-${mo}-${d}`;

  if (!isRealDate(date)) {
    return undefined;
  }

  if (h === undefined || mi === undefined || prop.params.get("VALUE") === "DATE") {
    return { date };
  }

  if (Number(h) > 23 || Number(mi) > 59) {
    return undefined;
  }

  const wall = { date, clock: { hour: Number(h), minute: Number(mi) } };
  const from = utc === "Z" ? "UTC" : prop.params.get("TZID");

  return from === undefined || from === zone ? wall : inZone(wall, from, zone);
}

/** Moves a wall-clock moment in `from` to `to`. A zone name the platform does not know (Outlook's "Korea Standard Time") stays as written. */
function inZone(wall: Required<Moment>, from: string, to: string): Moment {
  try {
    const [y, m, d] = wall.date.split("-").map(Number);
    const guess = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, wall.clock.hour, wall.clock.minute);
    // Twice: the offset at the guess can differ from the one at the real instant near a daylight-saving change.
    const estimate = guess - offsetMs(guess, from);
    const instant = guess - offsetMs(estimate, from);

    return wallIn(instant, to);
  } catch {
    return wall;
  }
}

/** How far `zone`'s wall clock is ahead of UTC at `instant`. */
function offsetMs(instant: number, zone: string): number {
  const wall = wallIn(instant, zone);
  const [y, m, d] = wall.date.split("-").map(Number);

  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, wall.clock?.hour ?? 0, wall.clock?.minute ?? 0) - Math.floor(instant / 60_000) * 60_000;
}

function wallIn(instant: number, zone: string): Moment {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "0";

  return { date: `${part("year")}-${part("month")}-${part("day")}`, clock: { hour: Number(part("hour")), minute: Number(part("minute")) } };
}

/** DURATION such as "PT1H30M" or "P1D" after `start`; anything else is no end. */
function afterDuration(start: Moment, duration: string | undefined): Moment | undefined {
  const match = duration === undefined ? null : /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(duration.trim());

  if (match === null) {
    return undefined;
  }

  const days = Number(match[1] ?? 0) * 7 + Number(match[2] ?? 0);

  if (start.clock === undefined) {
    return { date: addDays(start.date, days) };
  }

  const total = minutesOf(start.clock) + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0);

  return { date: addDays(start.date, days + Math.floor(total / 1440)), clock: { hour: Math.floor(total / 60) % 24, minute: total % 60 } };
}

function exdates(props: Property[], zone: string): IsoDate[] {
  const dates = props
    .filter((p) => p.name === "EXDATE")
    .flatMap((p) => p.value.split(",").map((val) => moment(p, zone, val.trim())?.date))
    .filter((d): d is IsoDate => d !== undefined);

  return [...new Set(dates)].toSorted();
}

/** malplan's own 음력 yearly repeat: "M-D", optional ";INTERVAL=N" / ";UNTIL=YYYY-MM-DD", and EXDATE for skips. */
function lunarRule(value: string, start: IsoDate, zone: string, props: Property[]): Recurrence | undefined {
  const [datePart = "", ...rest] = value.trim().split(";");
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(datePart.trim());
  const month = Number(match?.[1]);
  const day = Number(match?.[2]);

  if (match === null || month < 1 || month > 12 || day < 1 || day > 30) {
    return undefined;
  }

  const rule: Recurrence = { freq: "lunarYearly", month, day, start };

  for (const entry of rest) {
    const [rawKey = "", rawVal = ""] = entry.split("=");
    const key = rawKey.trim().toUpperCase();
    const val = rawVal.trim();

    if (key === "INTERVAL") {
      const interval = Number(val);

      if (!Number.isInteger(interval) || interval < 1) {
        return undefined;
      }

      if (interval > 1) {
        rule.interval = interval;
      }
    } else if (key === "UNTIL") {
      if (!isRealDate(val)) {
        return undefined;
      }

      rule.until = val;
    } else if (key !== "") {
      return undefined;
    }
  }

  const except = exdates(props, zone);

  if (except.length > 0) {
    rule.except = except;
  }

  return rule;
}

/** The RRULE subset malplan can hold; anything else is undefined (the caller keeps the first day only). */
function recurrence(value: string, start: IsoDate, zone: string, props: Property[]): Recurrence | undefined {
  const parts = new Map(value.split(";").map((pair) => {
    const [key = "", val = ""] = pair.split("=");

    return [key.trim().toUpperCase(), val.trim().toUpperCase()] as const;
  }));

  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "UNTIL", "COUNT", "WKST"]);

  if ([...parts.keys()].some((key) => !known.has(key))) {
    return undefined;
  }

  const interval = Number(parts.get("INTERVAL") ?? "1");

  if (!Number.isInteger(interval) || interval < 1) {
    return undefined;
  }

  const base: Base = { start };

  if (interval > 1) {
    base.interval = interval;
  }

  const rule = ruleOfFreq(parts, base, start);

  if (rule === undefined) {
    return undefined;
  }

  const except = exdates(props, zone);
  const untilText = parts.get("UNTIL");
  const count = parts.get("COUNT");

  const end = untilText !== undefined
    ? moment({ name: "UNTIL", params: new Map(), value: untilText }, zone)?.date
    : count === undefined ? undefined : countEnd(rule, Number(count));

  // An end that cannot be read is not "no end": an endless series would fill the calendar with days that are not.
  if (end === undefined && (untilText !== undefined || count !== undefined)) {
    return undefined;
  }

  const result: Recurrence = { ...rule };

  if (end !== undefined) {
    result.until = end;
  }

  if (except.length > 0) {
    result.except = except;
  }

  return result;
}

type Base = { start: IsoDate; interval?: number };

/** FREQ with its BYDAY / BYMONTHDAY / BYMONTH, as one of malplan's rule kinds. */
function ruleOfFreq(parts: ReadonlyMap<string, string>, base: Base, start: IsoDate): Recurrence | undefined {
  const byDay = parts.get("BYDAY")?.split(",").filter((d) => d !== "") ?? [];
  const monthDay = parts.get("BYMONTHDAY");
  const position = parts.get("BYSETPOS");
  const [, month, day] = start.split("-").map(Number);

  // BYMONTH limits the other frequencies to some months, which their malplan rules cannot say.
  if ((parts.has("BYMONTH") && parts.get("FREQ") !== "YEARLY") || (position !== undefined && parts.get("FREQ") !== "MONTHLY")) {
    return undefined;
  }

  switch (parts.get("FREQ")) {
    case "DAILY":
      return byDay.length === 0 && monthDay === undefined ? { ...base, freq: "daily" } : undefined;
    case "WEEKLY": {
      const weekdays = byDay.map((d) => BYDAY.get(d));

      if (weekdays.some((d) => d === undefined)) return undefined;

      // malplan's weeks start on Sunday: in every other week from Monday, Sunday belongs with the days before it.
      if (base.interval !== undefined && weekdays.length > 1 && weekdays.includes(0) && parts.get("WKST") !== "SU") return undefined;

      // SAFETY: the line above returned when any day was unknown.
      return { ...base, freq: "weekly", weekdays: (weekdays.length === 0 ? [weekdayOf(start)] : weekdays) as Weekday[] };
    }

    case "MONTHLY": {
      if (byDay.length === 1) {
        // "1MO", or as Outlook writes it, "MO" with BYSETPOS=1.
        const match = /^\+?(-1|[1-4])(SU|MO|TU|WE|TH|FR|SA)$/.exec(`${position ?? ""}${byDay[0]}`);
        const weekday = BYDAY.get(match?.[2] ?? "");

        return match === null || weekday === undefined ? undefined : { ...base, freq: "monthly", nth: Number(match[1]), weekday };
      }

      const dayOfMonth = lastOfDays(monthDay, position) ?? (position === undefined ? Number(monthDay ?? day) : NaN);

      return byDay.length === 0 && Number.isInteger(dayOfMonth) && dayOfMonth >= 1 && dayOfMonth <= 31 ? { ...base, freq: "monthly", day: dayOfMonth } : undefined;
    }

    case "YEARLY": {
      const m = Number(parts.get("BYMONTH") ?? month);
      // 2/29 is a real yearly date (leap years only); 2/30 is not. 2028 is a leap year.
      const d = monthDay === "-1" ? daysInMonth(2028, m) : Number(monthDay ?? day);
      const real = Number.isInteger(m) && m >= 1 && m <= 12 && Number.isInteger(d) && d >= 1 && d <= daysInMonth(2028, m);

      return byDay.length === 0 && real ? { ...base, freq: "yearly", month: m, day: d } : undefined;
    }

    default:
      return undefined;
  }
}

/**
 * "-1", and "28,29,30" with BYSETPOS=-1 (the last of those the month has): a day that falls on a shorter month's last
 * one, as malplan's own does.
 */
function lastOfDays(monthDay: string | undefined, position: string | undefined): number | undefined {
  if (monthDay === "-1") {
    return position === undefined ? 31 : undefined;
  }

  return position === "-1" && /^28(?:,29(?:,30(?:,31)?)?)?$/.test(monthDay ?? "") ? Number(monthDay?.slice(-2)) : undefined;
}

/** The date of the COUNT-th occurrence; undefined when it is not reached in COUNT_SEARCH_DAYS. */
function countEnd(rule: Recurrence, count: number): IsoDate | undefined {
  if (!Number.isInteger(count) || count < 1) {
    return undefined;
  }

  return expand(rule, { from: rule.start, to: addDays(rule.start, COUNT_SEARCH_DAYS) })[count - 1];
}

type Component = { kind: "VEVENT" | "VTODO"; props: Property[] };

/** VEVENT and VTODO blocks; others (VTIMEZONE, VALARM inside events) are passed over. */
function components(lines: string[]): Component[] {
  const found: Component[] = [];
  let current: Component | undefined;
  let nested = 0;

  for (const line of lines) {
    const prop = property(line);

    if (prop === undefined) continue;

    if (prop.name === "BEGIN") {
      if (current !== undefined) nested += 1;
      else if (prop.value === "VEVENT" || prop.value === "VTODO") current = { kind: prop.value, props: [] };
    } else if (prop.name === "END") {
      if (nested > 0) nested -= 1;
      else if (current !== undefined && prop.value === current.kind) {
        found.push(current);
        current = undefined;
      }
    } else if (current !== undefined && nested === 0) {
      current.props.push(prop);
    }
  }

  return found;
}

/** "NAME;PARAM=x;PARAM2=y:value". A parameter value may be quoted and hold ':' or ';'. */
function property(line: string): Property | undefined {
  const match = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^;:]*))*):(.*)$/.exec(line);

  if (match === null) {
    return undefined;
  }

  const params = new Map<string, string>();

  for (const param of (match[2] ?? "").matchAll(/;([A-Za-z0-9-]+)=("[^"]*"|[^;:]*)/g)) {
    params.set((param[1] ?? "").toUpperCase(), (param[2] ?? "").replaceAll('"', ""));
  }

  return { name: (match[1] ?? "").toUpperCase(), params, value: match[3] ?? "" };
}

/** Joins folded lines (a line starting with a space or tab continues the one before). */
function unfold(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter((line) => line !== "");
}

function unescape(text: string): string {
  return text.replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char));
}

function minutesOf(clock: ClockTime): number {
  return clock.hour * 60 + clock.minute;
}

function sameClock(a: ClockTime, b: ClockTime): boolean {
  return a.hour === b.hour && a.minute === b.minute;
}
