// Korean labels the domain needs (list groups, edit summaries); the UI re-exports them from ui/format.
import { partsOf, type IsoDate, type Weekday } from "./date";
import type { ItemTime } from "./item";
import type { Recurrence } from "./recurrence";
import { endsNextDay, formatClock } from "./schedule";
import type { Flag, Slot } from "../parse/parseKorean";

export const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"] as const;

export const SLOT_NAMES: Record<Slot, string> = {
  morning: "아침",
  lunch: "점심",
  dinner: "저녁",
  night: "밤",
};

/** What the parser guessed: the confirm screen's 추정 badges, and what the MCP tools pass on. */
export const GUESS_TEXT: Record<Flag, string> = {
  checkDate: "날짜 확인",
  nextDayMidnight: "다음 날로 해석함",
  rolledToNextYear: "내년으로 해석함",
  assumedPm: "오후로 해석함",
};

/** "9:00", "22:00–다음 날 1:00", "저녁", "미정". */
export function timeLabel(time: ItemTime): string {
  switch (time.kind) {
    case "undecided":
      return "미정";
    case "anytime":
      return "아무때나";
    case "slot":
      return SLOT_NAMES[time.slot];
    case "exact":
      if (time.end === undefined) return formatClock(time.start);

      return `${formatClock(time.start)}–${endsNextDay(time) ? "다음 날 " : ""}${formatClock(time.end)}`;
  }
}

/** "둘째 주 화요일" as a monthly rule says it: "2째 화요일", "마지막 금요일". */
export function nthWeekdayLabel(nth: number, weekday: Weekday): string {
  return `${nth === -1 ? "마지막" : `${nth}째`} ${WEEKDAY_NAMES[weekday]}요일`;
}

export function shortDate(date: IsoDate): string {
  const { month, day } = partsOf(date);

  return `${month}/${day}`;
}

/** "매주 월·목", "3개월마다 10일", "격주 수 (12/28까지)". */
export function recurrenceLabel(rule: Recurrence): string {
  const until = rule.until === undefined ? "" : ` (${shortDate(rule.until)}까지)`;
  const n = rule.interval ?? 1;
  const every = (unit: string, plain: string) => (n > 1 ? `${n}${unit}마다` : plain);

  switch (rule.freq) {
    case "daily":
      return `${every("일", "매일")}${until}`;
    case "weekly": {
      const days = rule.weekdays.map((weekday) => WEEKDAY_NAMES[weekday]).join("·");

      return `${n === 2 ? "격주" : every("주", "매주")} ${days}${until}`;
    }

    case "monthly": {
      const on = "day" in rule ? `${rule.day}일` : nthWeekdayLabel(rule.nth, rule.weekday);

      return `${every("개월", "매월")} ${on}${until}`;
    }

    case "yearly":
      return `${every("년", "매년")} ${rule.month}/${rule.day}${until}`;
    case "lunarYearly":
      return `${every("년", "매년")} 음력 ${rule.month}/${rule.day}${until}`;
  }
}
