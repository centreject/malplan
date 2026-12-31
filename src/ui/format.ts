import { partsOf, weekdayOf, type IsoDate } from "../domain/date";
import { WEEKDAY_NAMES, recurrenceLabel, shortDate, timeLabel } from "../domain/format";
import type { ItemTime } from "../domain/item";
import { formatClock } from "../domain/schedule";
import type { ParseResult } from "../parse/parseKorean";

export { GUESS_TEXT, SLOT_NAMES, WEEKDAY_NAMES, monthDayLabel, recurrenceLabel, shortDate, timeLabel } from "../domain/format";

/** Start clock for exact times only; untimed and slot items show nothing in tight cells. */
export function startLabel(time: ItemTime): string {
  return time.kind === "exact" ? formatClock(time.start) : "";
}

export function weekdayName(date: IsoDate): string {
  return WEEKDAY_NAMES[weekdayOf(date)] ?? "";
}

export function monthDay(date: IsoDate): string {
  const { month, day } = partsOf(date);

  return `${month}월 ${day}일`;
}

/** Reminder leads offered as the default; an item can also pick a day before. */
export const REMINDER_LEADS = [5, 10, 15, 30, 60];

/** A reminder lead in minutes: "정각", "10분 전", "1시간 전", "하루 전". */
export function leadText(minutes: number): string {
  if (minutes === 0) {
    return "정각";
  }

  if (minutes % 1440 === 0) {
    return minutes === 1440 ? "하루 전" : `${minutes / 1440}일 전`;
  }

  return minutes % 60 === 0 ? `${minutes / 60}시간 전` : `${minutes}분 전`;
}

export function untilLabel(minutes: number): string {
  if (minutes < 1) {
    return "지금";
  }

  if (minutes < 60) {
    return `${minutes}분 후`;
  }

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest === 0 ? `${hours}시간 후` : `${hours}시간 ${rest}분 후`;
}

/** One-line preview of what the parser understood, shown under the input. */
export function parseSummary(result: ParseResult, today: IsoDate): string {
  const parts: string[] = [];
  const date = result.date;

  if (date?.kind === "single") {
    parts.push(`${shortDate(date.date)} (${weekdayName(date.date)})`);
  } else if (date?.kind === "range") {
    parts.push(`${shortDate(date.start)}–${shortDate(date.end)}`);
  } else if (date?.kind === "recurring") {
    parts.push(recurrenceLabel(date.rule, today));
  }

  if (result.time !== undefined) {
    parts.push(timeLabel(result.time));
  }

  if (result.rest !== "") {
    parts.push(result.rest);
  }

  return parts.join(" · ");
}
