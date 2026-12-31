import { expect, test } from "vitest";
import { parseKorean } from "../parse/parseKorean";
import { leadText, parseSummary, recurrenceLabel, timeLabel } from "./format";

test("reminder leads read the same everywhere", () => {
  expect([0, 5, 60, 90, 120, 1440, 2880].map(leadText)).toEqual(["정각", "5분 전", "1시간 전", "90분 전", "2시간 전", "하루 전", "2일 전"]);
});

test("a time that ends after midnight says so", () => {
  expect(timeLabel({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } })).toBe("22:00–다음 날 1:00");
  expect(timeLabel({ kind: "exact", start: { hour: 9, minute: 30 }, end: { hour: 10, minute: 0 } })).toBe("9:30–10:00");
});

test("recurrence labels name the interval", () => {
  expect(recurrenceLabel({ freq: "daily", start: "2026-10-01" })).toBe("매일");
  expect(recurrenceLabel({ freq: "daily", interval: 3, start: "2026-10-01" })).toBe("3일마다");
  expect(recurrenceLabel({ freq: "weekly", weekdays: [1, 4], start: "2026-10-01" })).toBe("매주 월·목");
  expect(recurrenceLabel({ freq: "weekly", weekdays: [3], interval: 2, start: "2026-10-01" })).toBe("격주 수");
  expect(recurrenceLabel({ freq: "weekly", weekdays: [5], interval: 3, start: "2026-10-01" })).toBe("3주마다 금");
  expect(recurrenceLabel({ freq: "monthly", day: 25, start: "2026-10-01" })).toBe("매월 25일");
  // 31일 falls on the last day of every month, and is what "매달 말일" is read as.
  expect(recurrenceLabel({ freq: "monthly", day: 31, start: "2026-10-01" })).toBe("매월 말일");
  expect(recurrenceLabel({ freq: "monthly", day: 10, interval: 3, start: "2026-10-01" })).toBe("3개월마다 10일");
  expect(recurrenceLabel({ freq: "monthly", nth: -1, weekday: 5, start: "2026-10-01" })).toBe("매월 마지막 금요일");
  expect(recurrenceLabel({ freq: "yearly", month: 3, day: 2, start: "2026-10-01", until: "2030-12-31" })).toBe("매년 3/2 (2030/12/31까지)");
});

test("a repeat that starts later says from when, before it is saved", () => {
  const today = "2026-10-05";

  expect(parseSummary(parseKorean("내일부터 3일 동안 매일 약 먹기", today), today)).toBe("매일 (10/6부터 10/8까지) · 약 먹기");
  expect(parseSummary(parseKorean("11월부터 매주 월요일 영어", today), today)).toBe("매주 월 (11/1부터) · 영어");
  expect(parseSummary(parseKorean("12월 28일까지 매주 수요일 우편물", today), today)).toBe("매주 수 (12/28까지) · 우편물");
  expect(parseSummary(parseKorean("1월 4일부터 1월 31일까지 매일 운동", today), today)).toBe("매일 (2027/1/4부터 1/31까지) · 운동");
});
