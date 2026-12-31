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

/** "25일" of every month; 31일 is the last day of each, long or short, so it says so. */
export function monthDayLabel(day: number): string {
  return day === 31 ? "말일" : `${day}일`;
}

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

export function shortDate(date: IsoDate): string {
  const { month, day } = partsOf(date);

  return `${month}/${day}`;
}

/** "12/28", or "2027/1/4" when it is not in the year of `beside`. */
function dateBeside(date: IsoDate, beside: IsoDate): string {
  const { year } = partsOf(date);

  return year === partsOf(beside).year ? shortDate(date) : `${year}/${shortDate(date)}`;
}

/** "매주 월·목", "3개월마다 10일", "격주 수 (12/28까지)"; with `today`, also from when if it starts later: "매일 (10/6부터)". */
export function recurrenceLabel(rule: Recurrence, today?: IsoDate): string {
  const from = today !== undefined && rule.start > today ? [`${dateBeside(rule.start, today)}부터`] : [];
  const to = rule.until === undefined ? [] : [`${dateBeside(rule.until, rule.start)}까지`];
  const until = from.length + to.length === 0 ? "" : ` (${[...from, ...to].join(" ")})`;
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
      const on = "day" in rule ? monthDayLabel(rule.day) : nthWeekdayLabel(rule.nth, rule.weekday);

      return `${every("개월", "매월")} ${on}${until}`;
    }

    case "yearly":
      return `${every("년", "매년")} ${rule.month}/${rule.day}${until}`;
    case "lunarYearly":
      return `${every("년", "매년")} 음력 ${rule.month}/${rule.day}${until}`;
  }
}
