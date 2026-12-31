import { describe, expect, test } from "vitest";
import { parseKorean } from "./parseKorean";

// 2026-10-05 is a Monday.
const today = "2026-10-05";

describe("spec examples", () => {
  test("one-off dinner appointment", () => {
    const result = parseKorean("10월 31일에 김철수와 저녁약속 있음. 서울 어딘가에서 볼 듯? 메뉴는 안 정함", today);

    expect(result.date).toEqual({ kind: "single", date: "2026-10-31" });
    expect(result.time).toEqual({ kind: "slot", slot: "dinner" });
  });

  test("weekly until a date, with exact time", () => {
    const result = parseKorean("12월 28일까지 매주 수요일 오후 4시 회사 우편물 발송", today);

    expect(result.date).toEqual({
      kind: "recurring",
      rule: { freq: "weekly", weekdays: [3], start: today, until: "2026-12-28" },
    });
    expect(result.time).toEqual({ kind: "exact", start: { hour: 16, minute: 0 } });
    expect(result.rest).toBe("회사 우편물 발송");
  });
});

describe("dates", () => {
  test("month/day already passed this year rolls to next year and says so", () => {
    const result = parseKorean("10월 31일 회의", "2026-11-10");

    expect(result.date).toEqual({ kind: "single", date: "2027-10-31" });
    expect(result.flags).toContain("rolledToNextYear");
  });

  test("relative days", () => {
    expect(parseKorean("오늘 장보기", today).date).toEqual({ kind: "single", date: "2026-10-05" });
    expect(parseKorean("내일 치과", today).date).toEqual({ kind: "single", date: "2026-10-06" });
    expect(parseKorean("모레 미팅", today).date).toEqual({ kind: "single", date: "2026-10-07" });
  });

  test("bare weekday means the nearest upcoming one", () => {
    expect(parseKorean("금요일 회의", today).date).toEqual({ kind: "single", date: "2026-10-09" });
  });

  test("next week's weekday", () => {
    expect(parseKorean("다음 주 수요일 발표", today).date).toEqual({
      kind: "single",
      date: "2026-10-14",
    });
  });

  test("date range", () => {
    expect(parseKorean("10월 10일부터 10월 12일까지 여행", today).date).toEqual({
      kind: "range",
      start: "2026-10-10",
      end: "2026-10-12",
    });
  });

  test("no date at all", () => {
    expect(parseKorean("보고서 쓰기", today).date).toBeUndefined();
  });
});

describe("recurrence", () => {
  test("every day", () => {
    expect(parseKorean("매일 아침 운동", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "daily", start: today },
    });
  });

  test("several weekdays", () => {
    expect(parseKorean("매주 월, 목 헬스", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "weekly", weekdays: [1, 4], start: today },
    });
  });

  test("every other week", () => {
    expect(parseKorean("격주 화요일 스터디", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "weekly", weekdays: [2], interval: 2, start: today },
    });
  });

  test("monthly on a day", () => {
    expect(parseKorean("매월 25일 월세", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "monthly", day: 25, start: today },
    });
  });

  test("monthly last Friday", () => {
    expect(parseKorean("매월 마지막 금요일 회식", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "monthly", nth: -1, weekday: 5, start: today },
    });
  });

  test("monthly 2nd Tuesday", () => {
    expect(parseKorean("매달 둘째 주 화요일 정기회의", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "monthly", nth: 2, weekday: 2, start: today },
    });
  });

  test("every N weeks", () => {
    expect(parseKorean("3주마다 금요일 보고", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "weekly", weekdays: [5], interval: 3, start: today },
    });
  });

  test("every N months on a day", () => {
    const expected = { kind: "recurring", rule: { freq: "monthly", day: 10, interval: 3, start: today } };

    expect(parseKorean("3개월마다 10일 정기점검", today).date).toEqual(expected);
    expect(parseKorean("3개월에 한 번 10일 정기점검", today).date).toEqual(expected);
  });

  test("every N months without a day uses today's day of month", () => {
    expect(parseKorean("2개월에 한 번 머리 자르기", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "monthly", day: 5, interval: 2, start: today },
    });
  });

  test("every N days", () => {
    expect(parseKorean("3일마다 화분 물주기", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "daily", interval: 3, start: today },
    });
  });

  test("yearly", () => {
    expect(parseKorean("매년 3월 2일 개강", today).date).toEqual({
      kind: "recurring",
      rule: { freq: "yearly", month: 3, day: 2, start: today },
    });
  });
});

describe("times", () => {
  test("half past", () => {
    expect(parseKorean("내일 오전 10시 반 치과", today).time).toEqual({
      kind: "exact",
      start: { hour: 10, minute: 30 },
    });
  });

  test("24-hour with minutes", () => {
    expect(parseKorean("16시 30분 미팅", today).time).toEqual({
      kind: "exact",
      start: { hour: 16, minute: 30 },
    });
  });

  test("evening hour is PM", () => {
    expect(parseKorean("모레 저녁 7시 약속", today).time).toEqual({
      kind: "exact",
      start: { hour: 19, minute: 0 },
    });
  });

  test("bare small hour is assumed PM and flagged", () => {
    const result = parseKorean("금요일 3시 회의", today);

    expect(result.time).toEqual({ kind: "exact", start: { hour: 15, minute: 0 } });
    expect(result.flags).toContain("assumedPm");
  });

  test("time range", () => {
    expect(parseKorean("오후 2시부터 4시까지 회의", today).time).toEqual({
      kind: "exact",
      start: { hour: 14, minute: 0 },
      end: { hour: 16, minute: 0 },
    });
    expect(parseKorean("14시~16시 회의", today).time).toEqual({
      kind: "exact",
      start: { hour: 14, minute: 0 },
      end: { hour: 16, minute: 0 },
    });
  });

  test("time-of-day slot", () => {
    expect(parseKorean("오늘 점심 약속", today).time).toEqual({ kind: "slot", slot: "lunch" });
    expect(parseKorean("밤에 빨래", today).time).toEqual({ kind: "slot", slot: "night" });
    expect(parseKorean("오늘밤 회의", today)).toMatchObject({ time: { kind: "slot", slot: "night" }, rest: "회의" });
  });

  test.each(["밤샘 공부하기", "알밤 줍기", "밤하늘 사진 찍기"])("밤 inside another word is no time, and the title keeps it: %s", (text) => {
    const result = parseKorean(text, today);

    expect(result.time).toBeUndefined();
    expect(result.rest).toBe(text);
  });

  test("no time at all", () => {
    expect(parseKorean("내일 장보기", today).time).toBeUndefined();
  });
});

// Cases found by running the korean-datetime (MIT) gold phrases through this parser.
describe("impossible dates and times are left as text", () => {
  test.each(["13월 1일 회의", "12월 99일 회의", "2월 30일 회의"])("%s", (text) => {
    const result = parseKorean(text, today);

    expect(result.date).toBeUndefined();
    expect(result.rest).toBe(text);
  });

  test("hour 25 is not a time", () => {
    expect(parseKorean("25시 회의", today).time).toBeUndefined();
  });

  test("a duration is not a clock time", () => {
    const result = parseKorean("1시간 운동", today);

    expect(result.time).toBeUndefined();
    expect(result.rest).toBe("1시간 운동");
  });

  test("Feb 29 goes to the next leap year", () => {
    expect(parseKorean("2월 29일 회의", today).date).toEqual({ kind: "single", date: "2028-02-29" });
  });
});

// Expressions the korean-datetime gold phrases showed missing. today = 2026-10-05 (Monday).
const dateOf = (text: string) => parseKorean(text, today).date;

const single = (date: string) => ({ kind: "single", date });

const span = (start: string, end: string) => ({ kind: "range", start, end });

const clockOf = (text: string) => {
  const time = parseKorean(text, today).time;

  return time?.kind === "exact" ? `${time.start.hour}:${String(time.start.minute).padStart(2, "0")}` : time?.kind;
};

describe("relative day words", () => {
  test.each([
    ["내일모레 출장", "2026-10-07"],
    ["그글피", "2026-10-09"],
    ["금일 마감", "2026-10-05"],
    ["명일 회의", "2026-10-06"],
    ["익일 배송", "2026-10-06"],
    ["내일까지 제출", "2026-10-06"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test.each(["내일신문 구독", "오늘의집 가구", "내일정 확인해줘", "내일상 기록", "보고서 낼 것"])("%s is a word, not a day", (text) => {
    expect(dateOf(text)).toBeUndefined();
  });
});

describe("offsets from today", () => {
  test.each([
    ["3일 뒤 병원", "2026-10-08"],
    ["삼일 후", "2026-10-08"],
    ["이틀 후", "2026-10-07"],
    ["열흘 뒤", "2026-10-15"],
    ["보름 뒤", "2026-10-20"],
    ["일주일 후 재검사", "2026-10-12"],
    ["2주 뒤", "2026-10-19"],
    ["한 달 뒤", "2026-11-05"],
    ["3개월 후", "2027-01-05"],
    ["1년 후", "2027-10-05"],
    ["2주 3일 뒤", "2026-10-22"],
    ["오늘부터 일 년 뒤", "2027-10-05"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test("a month later keeps to the end of a shorter month", () => {
    expect(parseKorean("한 달 뒤", "2027-01-31").date).toEqual(single("2027-02-28"));
  });

  test.each(["3일간 휴가", "30일 내로 반품", "7일 이내", "3일 연속 운동"])("%s is a duration", (text) => {
    expect(dateOf(text)).toBeUndefined();
  });
});

describe("days of the month", () => {
  test.each([
    ["15일 회의", "2026-10-15"],
    ["3일에 출발", "2026-11-03"],
    ["31일", "2026-10-31"],
    ["다음달 15일", "2026-11-15"],
    ["이번달 25일 월세", "2026-10-25"],
    ["다다음 달 3일", "2026-12-03"],
    ["말일까지 정산", "2026-10-31"],
    ["다음달 말일", "2026-11-30"],
    ["다음 달 첫날", "2026-11-01"],
    ["2월 말일", "2027-02-28"],
    ["다음 달 첫째 토요일", "2026-11-07"],
    ["다음 달 마지막 금요일", "2026-11-27"],
    ["이번 달 둘째 토요일", "2026-10-10"],
    ["다음달 첫째주 금요일", "2026-11-06"],
    ["삼월 오일", "2027-03-05"],
    ["시월 십오일", "2026-10-15"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test.each(["1일 1식", "오일 교환하러 가"])("%s is not a date", (text) => {
    expect(dateOf(text)).toBeUndefined();
  });
});

describe("weeks", () => {
  test.each([
    ["이번 주말", "2026-10-10", "2026-10-11"],
    ["주말에 청소", "2026-10-10", "2026-10-11"],
    ["다음 주말", "2026-10-17", "2026-10-18"],
    ["다음주", "2026-10-12", "2026-10-18"],
    ["이번주 평일", "2026-10-05", "2026-10-09"],
    ["다음주초", "2026-10-12", "2026-10-13"],
  ])("%s", (text, start, end) => {
    expect(dateOf(text)).toEqual(span(start, end));
  });

  test.each([
    ["지난주 금요일", "2026-10-02"],
    ["차주 화요일", "2026-10-13"],
    ["목욜 회식", "2026-10-08"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test("on a Sunday, 다음주 월요일 is tomorrow (weeks start on Monday)", () => {
    expect(parseKorean("다음주 월요일", "2026-10-11").date).toEqual(single("2026-10-12"));
  });
});

describe("clock words", () => {
  test.each([
    ["세시 반 회의", "15:30"],
    ["열한시 십오분", "11:15"],
    ["아홉시십오분", "9:15"],
    ["저녁 열시", "22:00"],
    ["열두시", "12:00"],
    ["정오", "12:00"],
    ["새벽 3시", "3:00"],
    ["밤 1시", "1:00"],
  ])("%s", (text, clock) => {
    expect(clockOf(text)).toBe(clock);
  });

  test("N분 후 / N시간 뒤 count from now, into tomorrow if need be", () => {
    const at1430 = 14 * 60 + 30;

    expect(parseKorean("10분 후 회의", today, at1430)).toMatchObject({ date: single("2026-10-05"), time: { kind: "exact", start: { hour: 14, minute: 40 } }, rest: "회의" });
    expect(parseKorean("1시간 30분 뒤에 전화", today, at1430)).toMatchObject({ time: { kind: "exact", start: { hour: 16, minute: 0 } }, rest: "전화" });
    expect(parseKorean("2시간 있다가 빨래", today, 23 * 60)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 1, minute: 0 } } });
    // Without the current minute, or with no 후/뒤, nothing is read as a time from now.
    expect(parseKorean("10분 후 회의", today).time).toBeUndefined();
    expect(parseKorean("1시간 회의", today, at1430).time).toBeUndefined();
    expect(parseKorean("3일 후 회의", today, at1430)).toMatchObject({ date: single("2026-10-08") });
  });

  test("0시 N분 전 is just before midnight, the day before", () => {
    expect(parseKorean("내일 0시 5분 전 회의", today)).toMatchObject({ date: single("2026-10-05"), time: { kind: "exact", start: { hour: 23, minute: 55 } } });
    expect(parseKorean("내일 밤 12시 5분 전 회의", today)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 23, minute: 55 } } });
  });

  test("밤 12시 and 자정 are midnight, the start of the next day", () => {
    expect(parseKorean("오늘 밤 12시 마감", today)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 0, minute: 0 } } });
    expect(clockOf("자정")).toBe("0:00");
  });

  test.each(["밤 12시 회의", "자정 마감", "24시 마감"])("%s with no date is tonight's midnight: tomorrow at 0:00, not today's that has passed", (text) => {
    expect(parseKorean(text, today)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 0, minute: 0 } }, flags: ["nextDayMidnight"] });
  });

  test("0시 and 오전 12시 with no date stay at the start of today", () => {
    expect(parseKorean("0시 회의", today).date).toBeUndefined();
    expect(parseKorean("오전 12시 회의", today).date).toBeUndefined();
  });

  test("한시적 is not one o'clock", () => {
    expect(parseKorean("한시적으로 운영", today).time).toBeUndefined();
  });

  test.each(["유류세 한시 인하 방침", "한시 운영 매장", "한시 지원 사업 신청"])("한시 (limited time) before another word is not one o'clock: %s", (text) => {
    expect(parseKorean(text, today).time).toBeUndefined();
  });

  test.each([
    ["한시 반", "13:30"],
    ["한시 삼십분", "13:30"],
    ["한시에 보자", "13:00"],
    ["오후 한시 회의", "13:00"],
    ["한 시 회의", "13:00"],
  ])("%s is still one o'clock", (text, clock) => {
    expect(clockOf(text)).toBe(clock);
  });
});

describe("written dates, holidays and ranges", () => {
  test.each([
    ["2026-10-21", "2026-10-21"],
    ["2026.10.1", "2026-10-01"],
    ["2026/10/01 마감", "2026-10-01"],
    ["20261101", "2026-11-01"],
    ["25.07.15", "2025-07-15"],
    ["크리스마스 파티", "2026-12-25"],
    ["크리스마스 이브", "2026-12-24"],
    ["한글날", "2026-10-09"],
    ["개천절", "2027-10-03"],
    ["설날 귀성", "2027-02-07"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test.each([
    ["내일부터 모레까지 출장", "2026-10-06", "2026-10-07"],
    ["10월 7일 ~ 10월 9일", "2026-10-07", "2026-10-09"],
    ["25일부터 3일까지", "2026-10-25", "2026-11-03"],
    ["추석 연휴", "2027-09-14", "2027-09-16"],
  ])("%s", (text, start, end) => {
    expect(dateOf(text)).toEqual(span(start, end));
  });
});

describe("slash date ranges", () => {
  test.each([
    ["12/30~1/2 휴가", "2026-12-30", "2027-01-02"],
    ["12/30-1/2 휴가", "2026-12-30", "2027-01-02"],
    ["12/30 ~ 1/2 휴가", "2026-12-30", "2027-01-02"],
    ["10/28~30 휴가", "2026-10-28", "2026-10-30"],
  ])("%s is one range, with nothing left in the title", (text, start, end) => {
    expect(parseKorean(text, today)).toMatchObject({ date: span(start, end), rest: "휴가", flags: [] });
  });

  test("a range that starts next year is flagged, as a single 1/2 is: it may be a fraction", () => {
    expect(parseKorean("1/2~3/4 컵", today)).toMatchObject({ date: span("2027-01-02", "2027-03-04"), flags: ["checkDate"] });
  });
});

describe("more gold-phrase gaps", () => {
  test.each([
    ["10월 9일 전까지 신청", "2026-10-09"],
    ["4 월 14 일", "2027-04-14"],
    ["4월달 14일", "2027-04-14"],
    ["올해 추석", "2026-09-25"],
    ["내년 크리스마스", "2027-12-25"],
    ["내년 2월 마지막 일요일", "2027-02-28"],
    ["지난 금요일", "2026-10-02"],
    ["크리스마스 전날", "2026-12-24"],
    ["다음 달 첫날 다음 날", "2026-11-02"],
    ["다음 달 마지막 금요일에서 이틀 뒤", "2026-11-29"],
    ["발렌타인데이", "2027-02-14"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test.each([
    ["다음주 월요일부터 금요일까지 출장", "2026-10-12", "2026-10-16"],
    ["이번 주 금요일부터 일요일까지", "2026-10-09", "2026-10-11"],
    ["내일부터 3일 뒤까지", "2026-10-06", "2026-10-09"],
    ["10일부터 15일까지 휴가", "2026-10-10", "2026-10-15"],
  ])("%s", (text, start, end) => {
    expect(dateOf(text)).toEqual(span(start, end));
  });

  test("dates written without spaces before a time word", () => {
    expect(parseKorean("오늘저녁때 회식", today)).toMatchObject({ date: single("2026-10-05"), time: { kind: "slot", slot: "dinner" } });
    expect(parseKorean("내일아침 9시", today)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 9, minute: 0 } } });
  });

  test.each([
    ["PM 3:30", "15:30"],
    ["3pm 회의", "15:00"],
    ["3 시 회의", "15:00"],
    ["17시 5분 전", "16:55"],
    ["다섯시 십분전", "16:50"],
  ])("%s", (text, clock) => {
    expect(clockOf(text)).toBe(clock);
  });

  test("3~5시 is a range", () => {
    expect(parseKorean("3~5시 회의", today).time).toEqual({ kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 17, minute: 0 } });
  });

  test("a time range is not a date range", () => {
    expect(parseKorean("내일 3시부터 5시까지 회의", today)).toMatchObject({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 17, minute: 0 } } });
  });
});

test("a bare day followed by a time keeps both", () => {
  expect(parseKorean("15일 3시 회의", today)).toMatchObject({ date: { kind: "single", date: "2026-10-15" }, time: { kind: "exact", start: { hour: 15, minute: 0 } } });
});

describe("third round of gold-phrase gaps", () => {
  test.each([
    ["월요일 회의", "2026-10-12"],
    ["다가오는 월요일", "2026-10-12"],
    ["다음 월요일", "2026-10-12"],
    ["오늘로부터 한 달 후", "2026-11-05"],
    ["25년 3월 1일", "2025-03-01"],
    ["99.03.01", "1999-03-01"],
    ["10/7(수) 14:00", "2026-10-07"],
    ["마지막 금요일", "2026-10-30"],
    ["내년 마지막 금요일", "2027-12-31"],
    ["올해 첫 월요일", "2026-01-05"],
    ["작년 마지막 날", "2025-12-31"],
    ["다음 해 첫날", "2027-01-01"],
    ["다다다음주 금요일", "2026-10-30"],
    ["다음 주 이맘때", "2026-10-12"],
    ["내년 이맘때", "2027-10-05"],
    ["저저번달 말일", "2026-08-31"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });
});

describe("date words left unread are flagged", () => {
  test.each(["그날 오전 9시 알림", "마지막 영업일 오후 3시", "다섯째 주 회의 준비", "2월 30일 회의"])("%s", (text) => {
    expect(parseKorean(text, today).flags).toContain("checkDate");
  });

  test.each(["내일 3시 회의", "주간 보고서 작성", "생일 선물 사기", "금요일까지 과제"])("%s", (text) => {
    expect(parseKorean(text, today).flags).not.toContain("checkDate");
  });

  test.each(["다음 달 초 출장", "월초 회의", "이달 초에 정산", "연말 모임", "연초 계획 세우기", "중순쯤 출장"])("%s: a part of a month or year too vague to be one day", (text) => {
    expect(parseKorean(text, today)).toMatchObject({ flags: ["checkDate"] });
  });

  test.each(["연말정산 서류 제출", "이번 달 초대장 발송"])("%s: the same letters in another word", (text) => {
    expect(parseKorean(text, today).flags).not.toContain("checkDate");
  });
});

describe("month ends written with 말", () => {
  test.each([
    ["이달 말 마감", "2026-10-31", "마감"],
    ["이번 달 말까지 제출", "2026-10-31", "제출"],
    ["다음 달 말 마감", "2026-11-30", "마감"],
    ["월말 정산", "2026-10-31", "정산"],
    ["12월 말 출장", "2026-12-31", "출장"],
  ])("%s is that month's last day, flagged: 말 is the end of the month, 말일 its last day", (text, date, rest) => {
    expect(parseKorean(text, today)).toMatchObject({ date: single(date), rest, flags: ["checkDate"] });
  });

  test("말일 itself is exact and not flagged", () => {
    expect(parseKorean("다음 달 말일 정산", today)).toMatchObject({ date: single("2026-11-30"), flags: [] });
  });

  test.each(["말 타기 체험", "다음 달 말씀드릴 안건"])("%s: 말 with no month before it, or in another word, is not a date", (text) => {
    expect(parseKorean(text, today).date).toBeUndefined();
  });
});

// Found by a review of ~420 everyday inputs against the expanded parser.
function noDate(text: string): string {
  const result = parseKorean(text, today);

  return result.date === undefined ? "none" : JSON.stringify(result.date);
}

describe("everyday inputs that must not get a wrong date", () => {
  test.each([
    "30일 챌린지 시작",
    "7일 무료체험 해지하기",
    "2박 3일 제주 여행",
    "회의 3일 전에 자료 공유",
    "7일 전 알림 설정",
    "이 일 후에 정리",
    "추석 선물 사기",
  ])("%s has no date", (text) => {
    expect(noDate(text)).toBe("none");
  });

  test.each(["아이폰 15 시리즈 출시", "1 시청 앞 집회", "D-3 시험", "3시청 앞"])("%s has no time", (text) => {
    expect(parseKorean(text, today).time).toBeUndefined();
  });

  test("3시회의 keeps its time", () => {
    expect(clockOf("3시회의")).toBe("15:00");
  });

  test.each([
    ["다음달 첫째주 금요일 회의", "2026-11-06"],
    ["12월 마지막 주 금요일 종무식", "2026-12-25"],
    ["다음주까지 견적서", "2026-10-18"],
    ["다음주부터 출근", "2026-10-12"],
    ["어제 주문한 택배 오늘 도착", "2026-10-05"],
    ["담주 월요일", "2026-10-12"],
    ["낼모레 회의", "2026-10-07"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test("이번주 토요일 said on a Sunday is the coming Saturday", () => {
    expect(parseKorean("이번주 토요일", "2026-10-11").date).toEqual(single("2026-10-17"));
  });

  test("N일부터 M일간 is a range", () => {
    expect(dateOf("10월 20일부터 3일간 워크샵")).toEqual(span("2026-10-20", "2026-10-22"));
  });

  test("월요일마다 repeats weekly", () => {
    expect(dateOf("월요일마다 분리수거")).toMatchObject({ kind: "recurring", rule: { freq: "weekly", weekdays: [1] } });
  });

  test.each(["매달 영업일 정산", "매주 중순 등산"])("%s: a repeat word with an unreadable rule gets no single date, only a flag", (text) => {
    const result = parseKorean(text, today);

    expect(result.date).toBeUndefined();
    expect(result.flags).toContain("checkDate");
  });

  test.each(["1/2 진행상황 공유", "내일 회의 모레 발표"])("%s is flagged", (text) => {
    expect(parseKorean(text, today).flags).toContain("checkDate");
  });

  test.each([
    ["12월 25일 크리스마스 파티", "크리스마스 파티"],
    ["토요일엔 쉬기", "쉬기"],
    ["3시쯤 전화", "전화"],
    ["10월 25일 일요일 결혼식", "결혼식"],
    ["25일(일) 결혼식", "결혼식"],
    ["2박 3일 제주 여행", "2박 3일 제주 여행"],
  ])("%s keeps the title %s", (text, rest) => {
    expect(parseKorean(text, today).rest).toBe(rest);
  });

  test("오후 3:30 and 14:00~16:00", () => {
    expect(clockOf("오후 3:30 회의")).toBe("15:30");
    expect(parseKorean("14:00~16:00 회의", today).time).toEqual({ kind: "exact", start: { hour: 14, minute: 0 }, end: { hour: 16, minute: 0 } });
  });
});

describe("past dates, corrections and evening words", () => {
  test.each([
    // The latest one before today (2026-10-05).
    ["지난 15일 병원", "2026-09-15"],
    ["지난 3일 회의록", "2026-10-03"],
    ["지난 5월 3일", "2026-05-03"],
    ["지난 12월 25일", "2025-12-25"],
    ["지난 크리스마스", "2025-12-25"],
    // 2026 Chuseok was 2026-09-25, ten days before 2026-10-05.
    ["지난 추석", "2026-09-25"],
    ["이십구일 마감", "2026-10-29"],
  ])("%s", (text, date) => {
    expect(dateOf(text)).toEqual(single(date));
  });

  test("a year-end range runs into the next year", () => {
    expect(parseKorean("작년 12월 30일부터 1월 2일까지 휴가", today).date).toEqual({ kind: "range", start: "2025-12-30", end: "2026-01-02" });
  });

  test("지난 3일간 is a length, not the 3rd", () => {
    expect(parseKorean("지난 3일간 야근", today).date).toBeUndefined();
  });

  test("\"A가 아니라 B\" keeps B", () => {
    expect(dateOf("내일이 아니라 모레 회의")).toEqual(single("2026-10-07"));
    expect(parseKorean("내일이 아니라 모레 회의", today).rest).toBe("회의");
    expect(clockOf("내일 오전 3시가 아니라 내일 오후 3시로 바꿔")).toBe("15:00");
    expect(parseKorean("사과가 아니라 배 사기", today).rest).toBe("사과가 아니라 배 사기");
  });

  test("어젯밤 and 퇴근하고", () => {
    expect(parseKorean("어젯밤 늦게까지 작업", today)).toMatchObject({ date: single("2026-10-04"), time: { kind: "slot", slot: "night" } });
    expect(parseKorean("내일 퇴근하고 장보기", today)).toMatchObject({ time: { kind: "slot", slot: "dinner" }, rest: "퇴근하고 장보기" });
  });
});

describe("ranges without 까지", () => {
  test.each([
    ["내일부터 모레 휴가", "2026-10-06", "2026-10-07"],
    ["10월 7일부터 9일 출장", "2026-10-07", "2026-10-09"],
    ["25일부터 28일 저녁까지 워크숍", "2026-10-25", "2026-10-28"],
  ])("%s", (text, start, end) => {
    expect(dateOf(text)).toEqual({ kind: "range", start, end });
  });
});

const clock = (text: string, now?: number) => parseKorean(text, today, now);

describe("review fixes (2026-11-19)", () => {

  test("a range keeps the start's meridiem where it reads so", () => {
    expect(clock("새벽 2시~4시 작업").time).toEqual({ kind: "exact", start: { hour: 2, minute: 0 }, end: { hour: 4, minute: 0 } });
    expect(clock("오전 9시~12시 작업").time).toEqual({ kind: "exact", start: { hour: 9, minute: 0 }, end: { hour: 12, minute: 0 } });
    expect(clock("오전 10시~2시 작업").time).toEqual({ kind: "exact", start: { hour: 10, minute: 0 }, end: { hour: 14, minute: 0 } });
    expect(clock("밤 10시~12시 작업").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 0, minute: 0 } });
    expect(clock("밤 10시~1시 작업").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } });
  });

  test("오전 12시 is midnight", () => {
    expect(clock("오전 12시 작업").time).toEqual({ kind: "exact", start: { hour: 0, minute: 0 } });
  });

  test("오늘 2시간 후 at 23:00 is tomorrow 01:00", () => {
    const parsed = clock("오늘 2시간 후 전화", 23 * 60);

    expect(parsed.date).toEqual({ kind: "single", date: "2026-10-06" });
    expect(parsed.time).toEqual({ kind: "exact", start: { hour: 1, minute: 0 } });
  });

  test("a zero interval is no rule", () => {
    expect(clock("0일마다 물주기").date?.kind).not.toBe("recurring");
    expect(clock("0개월마다 점검").date?.kind).not.toBe("recurring");
    expect(clock("0주마다 월요일 회의").date?.kind).not.toBe("recurring");
  });
});

describe("review fixes (2026-11-20)", () => {
  test("a colon range ends at midnight as 0:00 and keeps the start's meridiem where it reads so", () => {
    expect(parseKorean("22:00~24:00 작업", today).time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 0, minute: 0 } });
    expect(parseKorean("밤 10:00~12:00 작업", today).time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 0, minute: 0 } });
    expect(parseKorean("오전 11:00~1:00 작업", today).time).toEqual({ kind: "exact", start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } });
  });

  test("a range within one hour stays in the morning", () => {
    expect(parseKorean("새벽 2시~2시 30분 작업", today).time).toEqual({ kind: "exact", start: { hour: 2, minute: 0 }, end: { hour: 2, minute: 30 } });
    expect(parseKorean("오전 12시~12시 30분 작업", today).time).toEqual({ kind: "exact", start: { hour: 0, minute: 0 }, end: { hour: 0, minute: 30 } });
  });

  test("relative times in words and with 반", () => {
    const at = (text: string) => parseKorean(text, today, 10 * 60).time;

    expect(at("한 시간 후 회의")).toEqual({ kind: "exact", start: { hour: 11, minute: 0 } });
    expect(at("십분 뒤 전화")).toEqual({ kind: "exact", start: { hour: 10, minute: 10 } });
    expect(at("두 시간 반 후 출발")).toEqual({ kind: "exact", start: { hour: 12, minute: 30 } });
    expect(at("2시간 반 뒤 출발")).toEqual({ kind: "exact", start: { hour: 12, minute: 30 } });
    expect(at("한 시간 삼십분 있다가 출발")).toEqual({ kind: "exact", start: { hour: 11, minute: 30 } });
    expect(parseKorean("한 시간 후 회의", today, 600).rest).toBe("회의");
  });
});

/** Parsed on Wednesday 2026-11-25. */
function onWednesday(text: string) {
  return parseKorean(text, "2026-11-25", 600);
}

describe("user reports (2026-11-25)", () => {
  test("N주 뒤 + a weekday is that weekday in the week N weeks away, like 다음주 금요일", () => {
    const on = onWednesday;

    expect(on("3주 뒤 금요일 저녁먹자고 해보기")).toMatchObject({ date: { kind: "single", date: "2026-12-18" }, rest: "저녁먹자고 해보기", flags: [] });
    expect(on("2주 후 월요일 회의").date).toEqual({ kind: "single", date: "2026-12-07" });
    expect(on("세 주 뒤에 화요일 치과").date).toEqual({ kind: "single", date: "2026-12-15" });
    expect(on("1주 후 금요일").date).toEqual(on("다음주 금요일").date);
    expect(on("3주 뒤 회의").date).toEqual({ kind: "single", date: "2026-12-16" });
    expect(on("오늘부터 3주 뒤 금요일 회의")).toMatchObject({ date: { kind: "single", date: "2026-12-18" }, rest: "회의", flags: [] });
    expect(on("지금으로부터 2주 후 월요일 회의")).toMatchObject({ date: { kind: "single", date: "2026-12-07" }, rest: "회의", flags: [] });
    expect(on("오늘부터 3주 뒤 금요일까지 휴가")).toMatchObject({ date: { kind: "range", start: "2026-11-25", end: "2026-12-18" }, rest: "휴가", flags: [] });
  });
});

describe("review fixes (2026-12-01)", () => {
  test.each([
    ["내일 RAM 8기가 구매", "RAM 8기가 구매"],
    ["내일 EXAM 2과목 시험", "EXAM 2과목 시험"],
    ["내일 TEAM 3팀 회의", "TEAM 3팀 회의"],
    ["내일 PM 2차 면접", "PM 2차 면접"],
    ["내일 PM10 미세먼지 확인", "PM10 미세먼지 확인"],
    ["내일 PM 2.5 마스크", "PM 2.5 마스크"],
  ])("%s is not an AM/PM time", (text, rest) => {
    const parsed = parseKorean(text, today);

    expect(parsed.time).toBeUndefined();
    expect(parsed.rest).toBe(rest);
  });

  test("AM/PM works with Korean 시, bare hours, and suffix forms without leaving fragments", () => {
    expect(parseKorean("내일 PM 3시 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의",
      flags: [],
    });
    expect(parseKorean("내일 AM 3시 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 3, minute: 0 } },
      rest: "회의",
      flags: [],
    });
    expect(parseKorean("내일 PM 3시~5시 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 17, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 PM 3 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 3:30 pm 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 30 } },
      rest: "회의",
    });
    expect(parseKorean("내일 12am 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 0, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 12pm 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 12, minute: 0 } },
      rest: "회의",
    });
  });

  test("colon time ranges accept end meridiems and 부터/까지", () => {
    expect(parseKorean("내일 오전 11:00~오후 1:00 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 14:00부터 16:00까지 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 14, minute: 0 }, end: { hour: 16, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 오전 11:00부터 오후 1:00까지 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 AM 11:00~PM 1:00 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 11:00~오후 1:00 회의", today)).toMatchObject({
      time: { kind: "exact", start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } },
      rest: "회의",
    });
  });
});

/** Parsed on Monday 2026-12-07. */
function onDec7(text: string) {
  return parseKorean(text, "2026-12-07", 600);
}

describe("음력 (lunar)", () => {
  const on = onDec7;

  test("a repeat: 매년 음력 …, 음력 … 매년 / 해마다 / 마다", () => {
    for (const text of ["매년 음력 3월 5일 엄마 생신", "음력 3월 5일 매년 엄마 생신", "음력 삼월 오일 해마다 엄마 생신", "음력 3월 5일마다 엄마 생신"]) {
      expect(on(text), text).toMatchObject({ date: { kind: "recurring", rule: { freq: "lunarYearly", month: 3, day: 5 } }, rest: "엄마 생신" });
    }
  });

  test("without 매년 it is the next time that lunar date comes, not the solar 3월 5일", () => {
    expect(on("음력 3월 5일 엄마 생신")).toMatchObject({ date: { kind: "single", date: "2027-04-11" } });
    expect(on("3월 5일 회의").date).toEqual({ kind: "single", date: "2027-03-05" });
  });

  test("매년 3월 5일 stays a solar repeat", () => {
    expect(on("매년 3월 5일 기념일").date).toMatchObject({ kind: "recurring", rule: { freq: "yearly", month: 3, day: 5 } });
  });

  test("year-qualified lunar dates resolve in that lunar year", () => {
    expect(parseKorean("내년 음력 3월 5일 엄마 생신", "2026-01-01")).toMatchObject({
      date: { kind: "single", date: "2027-04-11" },
      rest: "엄마 생신",
      flags: [],
    });
    expect(on("음력 2027년 3월 5일 엄마 생신")).toMatchObject({
      date: { kind: "single", date: "2027-04-11" },
      rest: "엄마 생신",
      flags: [],
    });
    expect(on("2027년 음력 3월 5일 엄마 생신")).toMatchObject({
      date: { kind: "single", date: "2027-04-11" },
      rest: "엄마 생신",
      flags: [],
    });
    expect(on("올해 음력 8월 15일 추석")).toMatchObject({
      date: { kind: "single", date: "2026-09-25" },
      rest: "추석",
      flags: [],
    });
  });

  test("impossible or out-of-range lunar dates never fall back to solar dates or drop text", () => {
    expect(on("음력 3월 31일 생일")).toEqual({ flags: ["checkDate"], rest: "음력 3월 31일 생일" });
    expect(on("음력 13월 1일 생일")).toEqual({ flags: ["checkDate"], rest: "음력 13월 1일 생일" });
    expect(on("음력 2060년 3월 5일 생일")).toEqual({ flags: ["checkDate"], rest: "음력 2060년 3월 5일 생일" });
    expect(parseKorean("음력 3월 5일 생일", "2051-06-01")).toEqual({ flags: ["checkDate"], rest: "음력 3월 5일 생일" });
  });
});

describe("review leftovers (2026-12-10)", () => {
  const midnight = { kind: "exact", start: { hour: 0, minute: 0 } };

  test.each([
    ["매주 금요일 밤 12시 백업", { freq: "weekly", weekdays: [6], start: "2026-10-06" }],
    ["매주 토요일 자정 백업", { freq: "weekly", weekdays: [0], start: "2026-10-06" }],
    ["매주 금, 토 밤 12시 정리", { freq: "weekly", weekdays: [0, 6], start: "2026-10-06" }],
    ["매일 밤 12시 일기", { freq: "daily", start: "2026-10-06" }],
    ["매월 15일 밤 12시 결제", { freq: "monthly", day: 16, start: "2026-10-06" }],
    ["12월 28일까지 매주 월요일 밤 12시 보고", { freq: "weekly", weekdays: [2], start: "2026-10-06", until: "2026-12-29" }],
    ["매년 12월 31일 밤 12시 타종", { freq: "yearly", month: 1, day: 1, start: "2026-10-06" }],
  ])("%s: midnight in a repeat moves every day of it to the next, as 금요일 밤 12시 is Saturday 0:00", (text, rule) => {
    const result = parseKorean(text, today);

    expect(result.date).toEqual({ kind: "recurring", rule });
    expect(result.time).toEqual(midnight);
    expect(result.flags).toEqual(["nextDayMidnight"]);
  });

  test.each(["매월 30일 밤 12시 정산", "매월 셋째 주 금요일 밤 12시 모임", "격주 금요일 밤 12시 백업", "매년 2월 28일 밤 12시 정산", "매년 음력 3월 5일 밤 12시 제사"])(
    "%s: a repeat whose next days no rule of its kind can name keeps its days, flagged",
    (text) => {
      const result = parseKorean(text, today);

      expect(result.date).toEqual(parseKorean(text.replace("밤 12시", "0시"), today).date);
      expect(result.flags).toEqual(["checkDate"]);
    },
  );

  test("0시 in a repeat stays on its own day", () => {
    expect(parseKorean("매주 금요일 0시 백업", today)).toMatchObject({ date: { kind: "recurring", rule: { weekdays: [5], start: today } }, flags: [] });
  });

  test.each([
    ["이번 달 말경 보고서", "2026-10-31", "보고서", ["checkDate"]],
    ["월말경 정산", "2026-10-31", "정산", ["checkDate"]],
    ["다음 달 말경 이사", "2026-11-30", "이사", ["checkDate"]],
    ["15일경 회의", "2026-10-15", "회의", []],
    ["내일경 연락", "2026-10-06", "연락", []],
  ])("%s: 경 after a date word is read like 쯤", (text, date, rest, flags) => {
    expect(parseKorean(text, today)).toEqual({ date: single(date), rest, flags });
  });

  test.each([["내일 경기 관람", "경기 관람"], ["월말 경기", "경기"]])("%s: a word starting with 경 is not the suffix", (text, rest) => {
    expect(parseKorean(text, today).rest).toBe(rest);
  });
});

describe("review fixes (2026-12-10)", () => {
  test("year-qualified month parts resolve in that year instead of falling back to this month", () => {
    expect(parseKorean("2027년 12월 말 계약 만료", today)).toEqual({
      date: { kind: "single", date: "2027-12-31" },
      flags: ["checkDate"],
      rest: "계약 만료",
    });
    expect(parseKorean("2027년 12월 말일 정산", today)).toEqual({
      date: { kind: "single", date: "2027-12-31" },
      flags: [],
      rest: "정산",
    });
    expect(parseKorean("28년 2월 말일 점검", today)).toEqual({
      date: { kind: "single", date: "2028-02-29" },
      flags: [],
      rest: "점검",
    });
    expect(parseKorean("다음 해 3월 말 마감", today)).toEqual({
      date: { kind: "single", date: "2027-03-31" },
      flags: ["checkDate"],
      rest: "마감",
    });
    expect(parseKorean("2027년 3월 첫째주 금요일 회의", today)).toEqual({
      date: { kind: "single", date: "2027-03-05" },
      flags: [],
      rest: "회의",
    });
  });

  test("bare 말 after a duration like 3개월 말 is not read as this month's end", () => {
    expect(parseKorean("3개월 말 정산", today).date).toBeUndefined();
  });
});

describe("review fixes (2026-12-11)", () => {
  test("midnight and before-midnight times shift a date range too", () => {
    expect(parseKorean("내일부터 모레까지 밤 12시 백업", today)).toEqual({
      date: { kind: "range", start: "2026-10-07", end: "2026-10-08" },
      time: { kind: "exact", start: { hour: 0, minute: 0 } },
      flags: [],
      rest: "백업",
    });
    expect(parseKorean("10/7~10/9 자정 점검", today)).toEqual({
      date: { kind: "range", start: "2026-10-08", end: "2026-10-10" },
      time: { kind: "exact", start: { hour: 0, minute: 0 } },
      flags: [],
      rest: "점검",
    });
    expect(parseKorean("10/7~10/9 0시 5분 전 점검", today)).toEqual({
      date: { kind: "range", start: "2026-10-06", end: "2026-10-08" },
      time: { kind: "exact", start: { hour: 23, minute: 55 } },
      flags: [],
      rest: "점검",
    });
  });

  test.each([
    ["매주 금요일 0시 5분 전 백업", { freq: "weekly", weekdays: [4], start: today }],
    ["매주 일요일 0시 5분 전 정리", { freq: "weekly", weekdays: [6], start: today }],
    ["매일 0시 5분 전 일기", { freq: "daily", start: today }],
    ["매월 1일 0시 5분 전 결제", { freq: "monthly", day: 31, start: today }],
    ["매월 15일 0시 5분 전 정산", { freq: "monthly", day: 14, start: today }],
    ["매년 1월 1일 0시 5분 전 알림", { freq: "yearly", month: 12, day: 31, start: today }],
    ["12월 28일까지 매주 금요일 0시 5분 전 보고", { freq: "weekly", weekdays: [4], start: today, until: "2026-12-27" }],
  ])("%s: 0시 N분 전 in a repeat moves occurrences and until back a day while keeping start at today", (text, rule) => {
    expect(parseKorean(text, today)).toMatchObject({
      date: { kind: "recurring", rule },
      time: { kind: "exact", start: { hour: 23, minute: 55 } },
      flags: [],
    });
  });

  test.each(["매월 30일 0시 5분 전 정산", "매년 3월 1일 0시 5분 전 점검", "격주 금요일 0시 5분 전 백업", "3일마다 0시 5분 전 점검", "10월 5일까지 매일 0시 5분 전 약 먹기"])(
    "%s: an unshiftable repeat for 0시 N분 전 keeps its days and flags checkDate",
    (text) => {
      const result = parseKorean(text, today);

      expect(result.date).toEqual(parseKorean(text.replace("0시 5분 전", "0시"), today).date);
      expect(result.flags).toEqual(["checkDate"]);
    },
  );
});

describe("review fixes (2026-12-15)", () => {
  test("Scanner.take skips rejected earlier matches and extracts a valid later match", () => {
    expect(parseKorean("13/40 비율로 10/15 진행", today)).toMatchObject({ date: single("2026-10-15"), rest: "13/40 비율로 진행" });
    expect(parseKorean("1/100 비율로 10/15 진행", today)).toMatchObject({ date: single("2026-10-15"), rest: "1/100 비율로 진행" });
    expect(parseKorean("25시 콘서트 내일 3시 예매", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
    });
    expect(parseKorean("03:99 코드 내일 14:30 회의", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 14, minute: 30 } },
    });
    expect(parseKorean("회의 후에 10분 뒤 출발", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 10, minute: 10 } },
      rest: "회의 후에 출발",
    });
    expect(parseKorean("50일 기록 15일 제출", today)).toMatchObject({ date: single("2026-10-15") });
  });

  test("takeRelativeTime does not steal clock minutes after spaced 시, while keeping normal relative times", () => {
    expect(parseKorean("내일 3시 30분 후에 만나", today, 10 * 60)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 15, minute: 30 } },
    });
    expect(parseKorean("14시 30분 뒤에 회의", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 14, minute: 30 } },
    });
    expect(parseKorean("전시 30분 후 시작", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 10, minute: 30 } },
    });
  });

  test("endMeridiem handles late-night, midnight, 0-hour, and morning-to-evening ranges", () => {
    expect(clock("오후 10시~12시 작업").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 0, minute: 0 } });
    expect(clock("오후 10시~0시 작업").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 0, minute: 0 } });
    expect(clock("오후 11시~1시 작업").time).toEqual({ kind: "exact", start: { hour: 23, minute: 0 }, end: { hour: 1, minute: 0 } });
    expect(clock("밤 10시~6시 작업").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 6, minute: 0 } });
    expect(clock("24시~2시 작업")).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 0, minute: 0 }, end: { hour: 2, minute: 0 } },
    });
    expect(clock("밤 12시~2시 작업")).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 0, minute: 0 }, end: { hour: 2, minute: 0 } },
    });
    expect(clock("오전 9시~7시 근무").time).toEqual({ kind: "exact", start: { hour: 9, minute: 0 }, end: { hour: 19, minute: 0 } });
    expect(clock("9시~7시 근무").time).toEqual({ kind: "exact", start: { hour: 9, minute: 0 }, end: { hour: 19, minute: 0 } });
    expect(clock("0시~2시 점검").time).toEqual({ kind: "exact", start: { hour: 0, minute: 0 }, end: { hour: 2, minute: 0 } });
  });

  test("past-starting ranges resolve bare ends from the start while keeping relative-to-today ends anchored to today", () => {
    expect(dateOf("지난달 10일부터 20일까지 휴가")).toEqual(span("2026-09-10", "2026-09-20"));
    expect(dateOf("지난주 월요일부터 금요일까지 출장")).toEqual(span("2026-09-28", "2026-10-02"));
    expect(dateOf("올해 3월 1일부터 3월 2일까지 기록")).toEqual(span("2026-03-01", "2026-03-02"));
    expect(dateOf("어제부터 오늘까지 작업")).toEqual(span("2026-10-04", "2026-10-05"));
    expect(dateOf("지난주 월요일부터 이번주 수요일까지 출장")).toEqual(span("2026-09-28", "2026-10-07"));
  });

  test("inverted relative ranges are never accepted as end < start", () => {
    const inverted1 = parseKorean("오늘~어제 회의", today);
    const inverted2 = parseKorean("내일부터 오늘까지 휴가", today);

    expect(inverted1.date?.kind).not.toBe("range");
    expect(inverted2.date?.kind).not.toBe("range");
  });

  test("takePast finds the true latest past date across short months, leap lunar years, and same-day without stealing later dates", () => {
    expect(parseKorean("지난 31일 정산", "2026-10-05").date).toEqual(single("2026-08-31"));
    expect(parseKorean("지난 15일 정산", "2026-10-15").date).toEqual(single("2026-09-15"));
    expect(parseKorean("지난 설날", "2026-02-10").date).toEqual(single("2025-01-29"));
    expect(parseKorean("지난 3일간 정리 15일 발표", today)).toMatchObject({ date: single("2026-10-15"), rest: "지난 3일간 정리 발표" });
    expect(parseKorean("지난 추석 선물 12월 25일 배송", today)).toMatchObject({ date: single("2026-12-25"), rest: "지난 추석 선물 배송" });
  });

  test("year prefixes work on recurrence until and month-day ranges, and lunar ranges stay lunar", () => {
    expect(parseKorean("2027년 12월 31일까지 매주 월요일 회의", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [1], until: "2027-12-31" } },
      rest: "회의",
    });
    expect(parseKorean("2027년 11월 10일~15일 출장", today)).toMatchObject({
      date: span("2027-11-10", "2027-11-15"),
      rest: "출장",
    });
    expect(parseKorean("2026년 12월 30일~2027년 1월 2일 휴가", today)).toMatchObject({
      date: span("2026-12-30", "2027-01-02"),
      rest: "휴가",
    });
    expect(parseKorean("음력 3월 5일~7일 행사", "2026-01-01")).toMatchObject({
      date: span("2026-04-21", "2026-04-23"),
      rest: "행사",
    });
    expect(parseKorean("음력 3월 5일부터 7일까지 행사", "2026-01-01")).toMatchObject({
      date: span("2026-04-21", "2026-04-23"),
      rest: "행사",
    });
  });

  test("weekly/daily recurrence respects word and digit boundaries and deduplicates weekdays", () => {
    expect(parseKorean("매주 월요일 일 정리", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [1] } },
      rest: "일 정리",
    });
    expect(parseKorean("매주 금요일 목 스트레칭", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [5] } },
      rest: "목 스트레칭",
    });
    expect(parseKorean("매주 일요일 일 쉬기", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [0] } },
      rest: "일 쉬기",
    });
    expect(parseKorean("매주 월, 월 운동", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [1] } },
      rest: "운동",
    });
    expect(parseKorean("매일유업 면접", today).date).toBeUndefined();
    expect(parseKorean("경매일 확인", today).date).toBeUndefined();
    expect(parseKorean("105일마다 점검", today)).toEqual({ flags: ["checkDate"], rest: "105일마다 점검" });
  });

  test("spoken corrections preserve the date when only time or subject changes", () => {
    expect(parseKorean("금요일 3시가 아니라 4시 회의", today)).toMatchObject({
      date: single("2026-10-09"),
      time: { kind: "exact", start: { hour: 16, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("금요일 김대리 아니고 박대리랑 저녁", today)).toMatchObject({
      date: single("2026-10-09"),
      time: { kind: "slot", slot: "dinner" },
      rest: "박대리랑",
    });
  });

  test("Korean number normalization handles 세시경, glued 두시간삼십분 뒤, and compound 정월대보름", () => {
    expect(parseKorean("내일 세시경 회의", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("두시간삼십분 뒤 출발", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 12, minute: 30 } },
      rest: "출발",
    });
    expect(parseKorean("정월대보름 후에 만나기", today)).toEqual({
      flags: [],
      rest: "정월대보름 후에 만나기",
    });
  });
});

describe("PR #21 review (2026-12-15)", () => {
  const daily = { kind: "recurring", rule: { freq: "daily", start: today } };

  test.each([
    ["매일매일 운동", "운동"],
    ["매일 매일 운동", "운동"],
    ["매일마다 약 먹기", "약 먹기"],
    ["매일같이 일기 쓰기", "일기 쓰기"],
  ])("%s repeats daily, with the whole word out of the title", (text, rest) => {
    expect(parseKorean(text, today)).toEqual({ date: daily, rest, flags: [] });
  });

  test.each([
    ["매주 월요일 수 금 헬스", [1, 3, 5], "헬스"],
    ["매주 월요일 목 금요일 헬스", [1, 4, 5], "헬스"],
    ["매주 월요일 일 정리", [1], "일 정리"],
    ["매주 월요일 목 스트레칭", [1], "목 스트레칭"],
  ])("%s: two or more bare weekdays after a full one are weekdays, a single one is the title", (text, weekdays, rest) => {
    expect(parseKorean(text, today)).toMatchObject({ date: { kind: "recurring", rule: { weekdays } }, rest });
  });

  test("30분 뒤 after an event with its own clock counts from neither: the clock and the words stay", () => {
    expect(parseKorean("3시 회의 후 30분 뒤 전화", today, 10 * 60)).toEqual({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의 후 30분 뒤 전화",
      flags: ["assumedPm"],
    });
    expect(parseKorean("30분 뒤 전화", today, 10 * 60)).toMatchObject({ time: { kind: "exact", start: { hour: 10, minute: 30 } }, rest: "전화" });
  });
});

describe("v0.2.33 post-merge regression fixes (2026-12-16)", () => {
  test("takeRelativeTime ignores offsets after any timed event or future date, and is not blocked by non-clock words", () => {
    expect(parseKorean("3시 회의 끝나고 30분 뒤 전화", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의 끝나고 30분 뒤 전화",
    });
    expect(parseKorean("15:00 회의 끝나고 30분 뒤 전화", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
      rest: "회의 끝나고 30분 뒤 전화",
    });
    expect(parseKorean("14시 1시간 30분 뒤에 회의", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 14, minute: 0 } },
      rest: "1시간 30분 뒤에 회의",
    });
    expect(parseKorean("정오 회의 후 30분 뒤 전화", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 12, minute: 0 } },
    });
    expect(parseKorean("3pm 회의 후 30분 뒤 전화", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 15, minute: 0 } },
    });
    expect(parseKorean("내일 10분 뒤 회의", today, 10 * 60)).toEqual({
      date: single("2026-10-06"),
      flags: [],
      rest: "10분 뒤 회의",
    });
    expect(parseKorean("D-3 시험 후 10분 뒤 출발", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 10, minute: 10 } },
    });
    expect(parseKorean("3시청 후문에서 10분 뒤 만남", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 10, minute: 10 } },
    });
    expect(parseKorean("S22 시리즈 후속 10분 뒤 공개", today, 10 * 60)).toMatchObject({
      time: { kind: "exact", start: { hour: 10, minute: 10 } },
    });
  });

  test("spoken corrections never inject midnight-shifted dates and handle relative times and repeats", () => {
    expect(parseKorean("자정이 아니라 오후 11시 회의", today)).toEqual({
      time: { kind: "exact", start: { hour: 23, minute: 0 } },
      flags: [],
      rest: "회의",
    });
    expect(parseKorean("내일 밤 12시가 아니라 11시 회의", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 11, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("내일 0시 5분 전 아니고 1시 회의", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "exact", start: { hour: 13, minute: 0 } },
      rest: "회의",
    });
    expect(parseKorean("10분 뒤 아니고 30분 뒤 회의", today, 10 * 60)).toMatchObject({
      date: single(today),
      time: { kind: "exact", start: { hour: 10, minute: 30 } },
      rest: "회의",
    });
    expect(parseKorean("매주 월요일 3시가 아니라 4시 회의", today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays: [1], start: today } },
      time: { kind: "exact", start: { hour: 16, minute: 0 } },
      rest: "회의",
    });
  });

  test.each([
    ["매주 월요일 수, 금 헬스", [1, 3, 5], "헬스"],
    ["매주 월요일 수·금 헬스", [1, 3, 5], "헬스"],
    ["매주 월요일, 화 수 헬스", [1, 2, 3], "헬스"],
    ["매주 월요일 수요일 금 헬스", [1, 3, 5], "헬스"],
    ["매주 월요일에 회의", [1], "회의"],
    ["매주 월요일, 수요일에 운동", [1, 3], "운동"],
    ["매주 월요일마다 회의", [1], "회의"],
  ])("%s preserves all weekdays and strips particles", (text, weekdays, rest) => {
    expect(parseKorean(text, today)).toMatchObject({
      date: { kind: "recurring", rule: { freq: "weekly", weekdays } },
      rest,
      flags: [],
    });
  });

  test("non-leap Feb 29 range ends flag checkDate instead of overflowing to March 29 or 2028", () => {
    for (const [text, ref] of [
      ["2026년 2월 20일~29일 출장", today],
      ["2026년 1월 28일~2월 29일 출장", today],
      ["2월 20일~29일 출장", "2026-01-10"],
      ["2/20~29 출장", "2026-01-10"],
    ] as const) {
      const parsed = parseKorean(text, ref);

      expect(parsed.date, text).toBeUndefined();
      expect(parsed.flags, text).toContain("checkDate");
    }

    expect(parseKorean("2028년 2월 20일~29일 출장", today).date).toEqual(span("2028-02-20", "2028-02-29"));
  });

  test("takeDateRange keeps today-anchored ends (내후년, 명후일, 지금부터) on today and supports lunar end years", () => {
    expect(dateOf("2027년 1월 5일부터 내후년 1월 10일까지 휴가")).toEqual(span("2027-01-05", "2028-01-10"));
    expect(parseKorean("2027년 1월 5일부터 명후일까지 휴가", today).date?.kind).not.toBe("range");
    expect(dateOf("2026년 10월 10일부터 지금부터 2주 뒤까지 행사")).toEqual(span("2026-10-10", "2026-10-19"));
    expect(parseKorean("음력 2026년 1월 5일부터 2026년 3월 7일까지 행사", "2026-01-01")).toMatchObject({
      date: span("2026-02-21", "2026-04-23"),
      rest: "행사",
    });
  });

  test("recurrence with a past explicit until year does not emit until < start", () => {
    const parsed = parseKorean("올해 1월 1일까지 매일 운동", today);

    expect(parsed.date).toEqual({ kind: "recurring", rule: { freq: "daily", start: today } });
    expect(parsed.flags).toContain("checkDate");
  });

  test("native/sino unit separation keeps everyday nouns (세일, 네일, 이달, 한일) intact while still reading real offsets", () => {
    for (const text of ["세일 후 구매", "네일 후 저녁 약속", "이달 후 정산", "한일 전 시청"]) {
      const parsed = parseKorean(text, today);

      expect(parsed.date, text).toBeUndefined();
      expect(parsed.flags, text).toEqual([]);
    }

    expect(parseKorean("삼일 전날 회의", today).date).toBeUndefined();
    expect(dateOf("한 달 뒤 검진")).toEqual(single("2026-11-05"));
    expect(dateOf("두 주 후 발표")).toEqual(single("2026-10-19"));
    expect(dateOf("삼일 후 마감")).toEqual(single("2026-10-08"));
    expect(dateOf("일 년 삼개월 뒤 만기")).toEqual(single("2028-01-05"));
  });

  test("standalone slot words with stripped particles (저녁에, 아침에는) are cut from the title, while glued nouns stay", () => {
    expect(parseKorean("내일 저녁에 회의", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "slot", slot: "dinner" },
      rest: "회의",
    });
    expect(parseKorean("내일 아침에는 운동", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "slot", slot: "morning" },
      rest: "운동",
    });
    expect(parseKorean("내일 점심은 회식", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "slot", slot: "lunch" },
      rest: "점심은 회식",
    });
    expect(parseKorean("내일 저녁약속", today)).toMatchObject({
      date: single("2026-10-06"),
      time: { kind: "slot", slot: "dinner" },
      rest: "저녁약속",
    });
  });
});

describe("PR #24 review (2026-12-16)", () => {
  test.each([
    ["한 개월 뒤 검진", "2026-11-05", "검진"],
    ["두 개월 후 만기", "2026-12-05", "만기"],
    ["세 개월 뒤 점검", "2027-01-05", "점검"],
    ["두 년 뒤 갱신", "2028-10-05", "갱신"],
    ["한 달 뒤 검진", "2026-11-05", "검진"],
    ["두 주 뒤 회의", "2026-10-19", "회의"],
  ])("%s: native numbers count months and years too", (text, date, rest) => {
    expect(parseKorean(text, today)).toEqual({ date: single(date), rest, flags: [] });
  });

  test.each(["세일 후 정산", "네일 후 정산", "이달 후 정리"])("%s is a noun, not a count", (text) => {
    expect(parseKorean(text, today)).toEqual({ rest: text, flags: [] });
  });
});

describe("repeats and dates from the 2026-12-22 check", () => {
  const weekly = (weekdays: number[], extra = {}) => ({ kind: "recurring", rule: { freq: "weekly", weekdays, start: today, ...extra } });
  const lastDay = { kind: "recurring", rule: { freq: "monthly", day: 31, start: today } };

  test.each([
    ["매달 말일 월세", lastDay, "월세"],
    ["매월 마지막 날에 정산", lastDay, "정산"],
    ["매주 평일 아침 7시 운동", weekly([1, 2, 3, 4, 5]), "운동"],
    ["매주 주말 등산", weekly([6, 0]), "등산"],
    ["주말마다 청소", weekly([6, 0]), "청소"],
    ["매 주말 청소", weekly([6, 0]), "청소"],
    ["평일마다 스트레칭", weekly([1, 2, 3, 4, 5]), "스트레칭"],
    ["격주 주말 등산", weekly([6, 0], { interval: 2 }), "등산"],
    ["월수금 저녁 8시 요가", weekly([1, 3, 5]), "요가"],
    ["매주 월수금 아침 헬스", weekly([1, 3, 5]), "헬스"],
    ["매주 화목 요가", weekly([2, 4]), "요가"],
    ["화목토마다 수영", weekly([2, 4, 6]), "수영"],
    ["월수금요일 요가", weekly([1, 3, 5]), "요가"],
    ["수요일 빼고 매일 약 먹기", weekly([1, 2, 4, 5, 6, 0]), "약 먹기"],
    ["매일 수요일 빼고 약 먹기", weekly([1, 2, 4, 5, 6, 0]), "약 먹기"],
    ["주말 제외하고 매일 운동", weekly([1, 2, 3, 4, 5]), "운동"],
    ["수요일, 일요일은 빼고 매일 운동", weekly([1, 2, 4, 5, 6]), "운동"],
  ])("%s", (text, date, rest) => {
    expect(parseKorean(text, today)).toMatchObject({ date, rest, flags: [] });
  });

  test.each([
    ["다음주 수목 연차", { kind: "range", start: "2026-10-14", end: "2026-10-15" }, "연차", []],
    ["다음주 금토일 여행", { kind: "range", start: "2026-10-16", end: "2026-10-18" }, "여행", []],
    ["이번 주 목금 출장", { kind: "range", start: "2026-10-08", end: "2026-10-09" }, "출장", []],
    ["새해 첫날 떡국", single("2027-01-01"), "떡국", []],
    ["노동절 등산", single("2027-05-01"), "등산", []],
    ["D-3 시험", single("2026-10-08"), "시험", ["checkDate"]],
    ["시험 d-10", single("2026-10-15"), "시험", ["checkDate"]],
    ["12월 25일 D-3 점검", single("2026-12-25"), "D-3 점검", []],
  ])("%s", (text, date, rest, flags) => {
    expect(parseKorean(text, today)).toEqual({ date, rest, flags });
  });

  // Days that are not in a row are no range: the week, to be checked.
  test("다음주 화목 교육 keeps the week and asks for a check", () => {
    expect(parseKorean("다음주 화목 교육", today)).toMatchObject({ date: { kind: "range", start: "2026-10-12" }, rest: "화목 교육", flags: ["checkDate"] });
  });

  // 금토일 without a week word is as likely one long weekend as a repeat.
  test("금토일 여행 is not guessed, only flagged", () => {
    expect(parseKorean("금토일 여행", today)).toEqual({ rest: "금토일 여행", flags: ["checkDate"] });
  });

  test.each(["화목 난로 청소", "수목원 산책", "토목 회의", "수금 정리", "비타민D-3 구매", "매일신문 구독", "새해 인사"])("%s stays a title", (text) => {
    expect(parseKorean(text, today)).toEqual({ rest: text, flags: [] });
  });

  test("매월 말 정산 is not read as a Monday", () => {
    expect(parseKorean("매월 말 정산", today).date).toBeUndefined();
  });
});

// 2026-10-05 is a Monday; November's Saturdays are 7, 14, 21 and 28.
describe("dates that used to be read wrong without a word (2026-12-25)", () => {
  test.each([
    ["다음 달 셋째 주말 캠핑", "2026-11-21", "2026-11-22", "캠핑"],
    ["1월 둘째 주말 스키", "2027-01-09", "2027-01-10", "스키"],
    ["다음달 둘째 주 주말 모임", "2026-11-14", "2026-11-15", "모임"],
    ["이번 달 마지막 주말 여행", "2026-10-31", "2026-11-01", "여행"],
    ["다음 달 첫 주말에 이사", "2026-11-07", "2026-11-08", "이사"],
    ["셋째 주말 청소", "2026-10-17", "2026-10-18", "청소"],
    ["내년 12월 둘째 주말 여행", "2027-12-11", "2027-12-12", "여행"],
    ["28~30일 출장", "2026-10-28", "2026-10-30", "출장"],
    ["10월 28~30일 출장", "2026-10-28", "2026-10-30", "출장"],
    ["10~15일 사이 방문", "2026-10-10", "2026-10-15", "방문"],
    ["12월 30-1월 2일 휴가", "2026-12-30", "2027-01-02", "휴가"],
    ["수~금 교육", "2026-10-07", "2026-10-09", "교육"],
    ["다음주 월~수 출장", "2026-10-12", "2026-10-14", "출장"],
    ["이번 주 목요일~토요일 행사", "2026-10-08", "2026-10-10", "행사"],
    ["금-월 여행", "2026-10-09", "2026-10-12", "여행"],
    ["10월 12일(월)~14일(수) 출장", "2026-10-12", "2026-10-14", "출장"],
    ["10/12(월) ~ 10/14(수) 출장", "2026-10-12", "2026-10-14", "출장"],
  ])("%s", (text, start, end, rest) => {
    expect(parseKorean(text, today)).toEqual({ date: { kind: "range", start, end }, rest, flags: [] });
  });

  test("a weekend the month does not have is no date, to be checked", () => {
    expect(parseKorean("2월 다섯째 주말 모임", today)).toEqual({ rest: "2월 다섯째 주말 모임", flags: ["checkDate"] });
  });

  test("2~3일 may be a length: read as days, to be checked", () => {
    expect(parseKorean("2~3일 여행", today)).toMatchObject({ date: { kind: "range", start: "2026-11-02", end: "2026-11-03" }, flags: ["checkDate"] });
    expect(parseKorean("공사 3~4일 걸림", today).date).toBeUndefined();
    expect(parseKorean("10-20일 이내 회신", today).date).toBeUndefined();
  });

  test.each([
    ["낼 3시 회의", "2026-10-06", "회의"],
    ["10. 12.(월) 14:00 회의", "2026-10-12", "회의"],
    ["2026.10.12(월) 회의", "2026-10-12", "회의"],
    ["낼 엄마랑 영화", "2026-10-06", "엄마랑 영화"],
    ["담달 3일 월세", "2026-11-03", "월세"],
    ["내일부터는 다이어트", "2026-10-06", "다이어트"],
    ["내일부턴 다이어트", "2026-10-06", "다이어트"],
    ["모레까지는 제출", "2026-10-07", "제출"],
    ["다음주까지는 과제 제출", "2026-10-18", "과제 제출"],
    ["낼부터 다이어트", "2026-10-06", "다이어트"],
    ["과제는 낼까지 제출", "2026-10-06", "과제는 제출"],
  ])("%s", (text, date, rest) => {
    expect(parseKorean(text, today)).toMatchObject({ date: single(date), rest });
  });

  test.each(["과제 낼 준비", "낼 돈 정리", "월 - 일정 정리", "두 번 확인"])("%s stays a title", (text) => {
    expect(parseKorean(text, today)).toEqual({ rest: text, flags: [] });
  });

  test("정오 and 자정 with minutes before or after", () => {
    expect(parseKorean("내일 정오 10분 전 집합", today)).toMatchObject({ date: single("2026-10-06"), time: { start: { hour: 11, minute: 50 } }, rest: "집합" });
    expect(parseKorean("내일 자정 10분 전 알람", today)).toMatchObject({ date: single("2026-10-06"), time: { start: { hour: 23, minute: 50 } }, rest: "알람" });
    expect(parseKorean("내일 자정 10분 후 알람", today)).toMatchObject({ date: single("2026-10-07"), time: { start: { hour: 0, minute: 10 } }, rest: "알람" });
  });

  test("점심때, 저녁때 are the slot alone", () => {
    expect(parseKorean("내일 저녁때 장보기", today)).toEqual({ date: single("2026-10-06"), time: { kind: "slot", slot: "dinner" }, rest: "장보기", flags: [] });
    expect(parseKorean("학교 갈 때 우산", today).rest).toBe("학교 갈 때 우산");
  });

  test("2~3일 뒤 is about then, to be checked", () => {
    expect(parseKorean("2~3일 뒤 연락", today)).toEqual({ date: single("2026-10-08"), rest: "연락", flags: ["checkDate"] });
  });

  test.each(["내년 초 이사", "올해 안에 건강검진", "올해 안으로 정리", "내년 여름에 유럽", "평일 저녁 러닝", "3월에 여행", "1월부터 헬스 등록"])("%s is flagged", (text) => {
    expect(parseKorean(text, today).flags).toEqual(["checkDate"]);
  });

  test("내년 초등학교 입학 is another word", () => {
    expect(parseKorean("내년 초등학교 입학", today).flags).toEqual([]);
  });
});

/** A repeat from today, unless `rule` says otherwise. */
function repeatOf(rule: Record<string, string | number | number[] | undefined>) {
  return { kind: "recurring", rule: { start: today, ...rule } };
}

describe("repeats: first and last day, intervals in words (2026-12-25)", () => {
  test.each([
    ["내일부터 매일 아침 7시 기상", { freq: "daily", start: "2026-10-06" }, "기상", []],
    ["오늘부터 매일 운동", { freq: "daily" }, "운동", []],
    ["다음 주부터 매일 운동", { freq: "daily", start: "2026-10-12" }, "운동", []],
    ["11월부터 매주 월요일 영어", { freq: "weekly", weekdays: [1], start: "2026-11-01" }, "영어", []],
    ["10월부터 매주 월요일 영어", { freq: "weekly", weekdays: [1] }, "영어", []],
    ["다음 달부터 매달 25일 카드값", { freq: "monthly", day: 25, start: "2026-11-01" }, "카드값", []],
    ["1월 4일부터 1월 31일까지 매일 운동", { freq: "daily", start: "2027-01-04", until: "2027-01-31" }, "운동", ["rolledToNextYear"]],
    ["10월 1일부터 매일 약 먹기", { freq: "daily", start: "2026-10-01" }, "약 먹기", []],
    ["11월부터 12월까지 매주 화요일 요가", { freq: "weekly", weekdays: [2], start: "2026-11-01", until: "2026-12-31" }, "요가", []],
    ["매일 운동 금요일까지", { freq: "daily", until: "2026-10-09" }, "운동", []],
    ["매일 운동 이번 달 말까지", { freq: "daily", until: "2026-10-31" }, "운동", []],
    ["다음 주 월요일부터 금요일까지 매일 특강", { freq: "daily", start: "2026-10-12", until: "2026-10-16" }, "특강", []],
    ["올해까지 매달 1일 적금", { freq: "monthly", day: 1, until: "2026-12-31" }, "적금", []],
    ["연말까지 매일 영어 단어", { freq: "daily", until: "2026-12-31" }, "영어 단어", []],
    ["매주 금요일까지 보고서", { freq: "weekly", weekdays: [5] }, "보고서", []],
    ["서울부터 부산까지 매일 운전", { freq: "daily" }, "서울부터 부산까지 운전", []],
    ["매주 월~금 9시 출근", { freq: "weekly", weekdays: [1, 2, 3, 4, 5] }, "출근", []],
    ["매주 금요일-일요일 알바", { freq: "weekly", weekdays: [5, 6, 0] }, "알바", []],
    ["이틀마다 화분 물주기", { freq: "daily", interval: 2 }, "화분 물주기", []],
    ["3일에 한 번 청소", { freq: "daily", interval: 3 }, "청소", []],
    ["하루에 한 번 약 먹기", { freq: "daily" }, "약 먹기", []],
    ["2주에 한 번 대청소", { freq: "weekly", weekdays: [1], interval: 2 }, "대청소", []],
    ["2주에 한 번 금요일 회식", { freq: "weekly", weekdays: [5], interval: 2 }, "회식", []],
    ["일주일에 한번 빨래", { freq: "weekly", weekdays: [1] }, "빨래", []],
    ["한 달에 한 번 미용실", { freq: "monthly", day: 5 }, "미용실", []],
    ["두 달마다 필터 교체", { freq: "monthly", day: 5, interval: 2 }, "필터 교체", []],
    ["이틀에 한 번씩 화분", { freq: "daily", interval: 2 }, "화분", []],
    ["격주로 대청소", { freq: "weekly", weekdays: [1], interval: 2 }, "대청소", []],
    ["격주로 화요일 수업", { freq: "weekly", weekdays: [2], interval: 2 }, "수업", []],
    ["내일부터 3일 동안 매일 약 먹기", { freq: "daily", start: "2026-10-06", until: "2026-10-08" }, "약 먹기", []],
    ["한 달간 매일 만 보 걷기", { freq: "daily", until: "2026-11-04" }, "만 보 걷기", []],
    ["매주 월요일 2시간 동안 강의", { freq: "weekly", weekdays: [1] }, "2시간 동안 강의", []],
    ["새해부터 매일 운동", { freq: "daily", start: "2027-01-01" }, "운동", []],
    ["하루 한 번 약", { freq: "daily" }, "약", []],
    ["매주 주말마다 등산", { freq: "weekly", weekdays: [6, 0] }, "등산", []],
    ["반기마다 점검", { freq: "monthly", day: 5, interval: 6 }, "점검", []],
    ["매주 월요일부터 수요일까지 수업", { freq: "weekly", weekdays: [1, 2, 3] }, "수업", []],
    ["분기마다 보고", { freq: "monthly", day: 5, interval: 3 }, "보고", []],
    ["2년마다 건강검진", { freq: "yearly", month: 10, day: 5, interval: 2 }, "건강검진", []],
    ["매년 크리스마스 파티", { freq: "yearly", month: 12, day: 25 }, "파티", []],
    ["매년 추석 성묘", { freq: "lunarYearly", month: 8, day: 15 }, "성묘", []],
    ["어버이날마다 용돈", { freq: "yearly", month: 5, day: 8 }, "용돈", []],
  ])("%s", (text, rule, rest, flags) => {
    expect(parseKorean(text, today)).toMatchObject({ date: repeatOf(rule), rest, flags });
  });

  test("매달 1일부터 5일까지 is five days each month, not a repeat that ends on the 5th", () => {
    const result = parseKorean("매달 1일부터 5일까지 신청", today);

    expect(result).toEqual({ date: repeatOf({ freq: "monthly", day: 1 }), rest: "5일까지 신청", flags: ["checkDate"] });
  });

  test("clock times beside a repeat stay the time", () => {
    expect(parseKorean("매일 9시부터 6시까지 근무", today)).toEqual({
      date: repeatOf({ freq: "daily" }),
      time: { kind: "exact", start: { hour: 9, minute: 0 }, end: { hour: 18, minute: 0 } },
      rest: "근무",
      flags: [],
    });
  });

  test.each(["일주일에 두 번 운동", "하루에 세 번 약", "하루 두 번 약", "주 3회 운동", "주 3일 근무"])("%s: how often, not when: no date, only a flag", (text) => {
    expect(parseKorean(text, today)).toEqual({ rest: text, flags: ["checkDate"] });
  });

  test("3회 after a date counts showings, not how often in a day", () => {
    expect(parseKorean("10월 9일 3회 공연", today)).toEqual({ date: single("2026-10-09"), rest: "3회 공연", flags: [] });
  });

  test("이번 주에 두 번 운동 is still this week", () => {
    expect(parseKorean("이번 주에 두 번 운동", today)).toMatchObject({ date: { kind: "range", start: "2026-10-05" }, rest: "두 번 운동" });
    expect(parseKorean("다음 주 3회 운동", today)).toMatchObject({ date: { kind: "range", start: "2026-10-12" }, rest: "3회 운동" });
  });
});

describe("낮 with a clock time", () => {
  test.each([
    ["내일 낮 12시 치과", { start: { hour: 12, minute: 0 } }, "치과"],
    ["내일 낮 1시 치과", { start: { hour: 13, minute: 0 } }, "치과"],
    ["내일 치과 낮 2시 반", { start: { hour: 14, minute: 30 } }, "치과"],
    ["내일 낮 11시~1시 세미나", { start: { hour: 11, minute: 0 }, end: { hour: 13, minute: 0 } }, "세미나"],
    ["내일 낮 12시부터 2시까지 세미나", { start: { hour: 12, minute: 0 }, end: { hour: 14, minute: 0 } }, "세미나"],
    ["내일 낮 1:30 치과", { start: { hour: 13, minute: 30 } }, "치과"],
  ])("%s", (text, time, rest) => {
    expect(parseKorean(text, today)).toEqual({ date: single("2026-10-06"), time: { kind: "exact", ...time }, rest, flags: [] });
  });

  test("낮 without a clock time stays in the title", () => {
    expect(parseKorean("내일 낮에 산책", today)).toEqual({ date: single("2026-10-06"), rest: "낮에 산책", flags: [] });
    expect(parseKorean("내일 낮잠 12시", today)).toMatchObject({ time: { start: { hour: 12, minute: 0 } }, rest: "낮잠" });
  });
});

describe("a day of 이번 주 that has passed", () => {
  // 2026-10-08 is a Thursday, 2026-10-11 a Sunday.
  test("is that past day, as the words say", () => {
    expect(parseKorean("이번 주 월요일 회의", "2026-10-08").date).toEqual(single("2026-10-05"));
    expect(parseKorean("금주 화요일 회의", "2026-10-08").date).toEqual(single("2026-10-06"));
    expect(parseKorean("이번주 월화 출장", "2026-10-08").date).toEqual(span("2026-10-05", "2026-10-06"));
  });

  test("on a Sunday it is in the week about to start", () => {
    expect(parseKorean("이번 주 월요일 회의", "2026-10-11").date).toEqual(single("2026-10-12"));
    expect(parseKorean("이번주 월화 출장", "2026-10-11").date).toEqual(span("2026-10-12", "2026-10-13"));
  });

  test("오는 주 월요일 is always ahead", () => {
    expect(parseKorean("오는 주 월요일 회의", "2026-10-08").date).toEqual(single("2026-10-12"));
  });
});

describe("what is left of a date or time goes from the title", () => {
  test.each([
    ["오늘은 회의", "회의"],
    ["오늘이 생일", "생일"],
    ["내일도 운동", "운동"],
    ["내일의 회의 준비", "회의 준비"],
    ["오늘 중 제출", "제출"],
    ["오늘 중으로 답장", "답장"],
    ["오늘 안에 제출", "제출"],
    ["이번 주 안으로 제출", "제출"],
    ["내일 3시쯤에 치과", "치과"],
    ["내일 3시 정도에 치과", "치과"],
    ["내일 3시정도 치과", "치과"],
    ["내일 오후 3시경에 치과", "치과"],
    ["다음 주 월요일쯤에 연락", "연락"],
    ["내일 3시로 예약 변경", "예약 변경"],
    ["내일 10시~ 회의", "회의"],
    ["내일 ~5시 회의", "회의"],
    ["내일 3~5시 사이 택배", "택배"],
    ["금요일날 회의", "회의"],
  ])("%s → %s", (text, rest) => {
    expect(parseKorean(text, today).rest).toBe(rest);
  });

  test.each([
    ["내일 쉬는 날 등산", "쉬는 날 등산"],
    ["금요일 월급 날 저축", "월급 날 저축"],
    ["오늘 서랍 안에 열쇠 두기", "서랍 안에 열쇠 두기"],
    ["내일 이 문서 검토", "이 문서 검토"],
  ])("%s: a word of its own stays", (text, rest) => {
    expect(parseKorean(text, today).rest).toBe(rest);
  });
});

describe("A에서 B까지 is A부터 B까지", () => {
  test.each([
    ["10월 20일에서 22일까지 출장", span("2026-10-20", "2026-10-22"), "출장"],
    ["10/20에서 10/22까지 출장", span("2026-10-20", "2026-10-22"), "출장"],
    ["20일에서 22일까지 출장", span("2026-10-20", "2026-10-22"), "출장"],
    ["내일에서 모레까지 휴가", span("2026-10-06", "2026-10-07"), "휴가"],
    ["화요일에서 목요일까지 출장", span("2026-10-06", "2026-10-08"), "출장"],
    ["20일부터 25일 사이 점검", span("2026-10-20", "2026-10-25"), "점검"],
  ])("%s", (text, date, rest) => {
    expect(parseKorean(text, today)).toEqual({ date, rest, flags: [] });
  });

  test.each([
    ["내일 오후 3시에서 5시까지 회의", [15, 17], "회의"],
    ["내일 오전 10시에서 오후 2시까지 봉사", [10, 14], "봉사"],
    ["내일 오후 3시에서 5시 사이에 택배", [15, 17], "택배"],
    ["내일 14:00에서 16:00까지 시험", [14, 16], "시험"],
  ])("%s", (text, [from, to], rest) => {
    expect(parseKorean(text, today)).toMatchObject({ time: { kind: "exact", start: { hour: from, minute: 0 }, end: { hour: to, minute: 0 } }, rest });
  });

  test("a place is no span", () => {
    expect(parseKorean("내일 서울에서 부산까지 운전", today)).toEqual({ date: single("2026-10-06"), rest: "서울에서 부산까지 운전", flags: [] });
  });

  test("A에서 B로 is a change: only B counts", () => {
    expect(parseKorean("내일 회의 오후 3시 30분에서 오후 5시로 변경", today)).toEqual({ date: single("2026-10-06"), time: { kind: "exact", start: { hour: 17, minute: 0 } }, rest: "회의 변경", flags: [] });
    expect(parseKorean("회의 화요일에서 목요일로 변경", today)).toEqual({ date: single("2026-10-08"), rest: "회의 변경", flags: [] });
    expect(parseKorean("내일 회의실에서 3층으로 이동", today).rest).toBe("회의실에서 3층으로 이동");
  });
});

describe("deadlines counted from today or by a month's end", () => {
  test.each([
    ["3일 안에 제출", "2026-10-08", "제출", []],
    ["5일 안으로 답장", "2026-10-10", "답장", []],
    ["일주일 안에 회신", "2026-10-12", "회신", []],
    ["사흘 안에 결정", "2026-10-08", "결정", []],
    ["2주 안에 예약", "2026-10-19", "예약", []],
    ["한 달 안에 재검", "2026-11-05", "재검", []],
    ["이번 달까지 신청", "2026-10-31", "신청", []],
    ["다음 달까지 신청", "2026-11-30", "신청", []],
    ["12월까지 제출", "2026-12-31", "제출", []],
    ["3월까지 등록", "2027-03-31", "등록", []],
    ["연말까지 정리", "2026-12-31", "정리", []],
    ["내년까지 준비", "2027-12-31", "준비", []],
    ["올해 안에 건강검진", "2026-12-31", "건강검진", ["checkDate"]],
    ["이번 달 안에 건강검진", "2026-10-31", "건강검진", ["checkDate"]],
    ["이번 달 내로 결정", "2026-10-31", "결정", ["checkDate"]],
  ])("%s → %s", (text, date, rest, flags) => {
    expect(parseKorean(text, today)).toEqual({ date: single(date), rest, flags });
  });

  test("30분 안에 is by then", () => {
    expect(parseKorean("30분 안에 답장", today, 870)).toEqual({ date: single(today), time: { kind: "exact", start: { hour: 15, minute: 0 } }, rest: "답장", flags: [] });
  });

  // It may count from something else ("수령 후 7일 이내").
  test.each(["일주일 이내에 회신", "2주 내로 회신", "30일 내로 반품"])("%s is a length: no date, only a flag", (text) => {
    expect(parseKorean(text, today)).toEqual({ rest: text, flags: ["checkDate"] });
  });

  test("지난달까지 is no deadline", () => {
    expect(parseKorean("지난달까지 실적 정리", today)).toEqual({ rest: "지난달까지 실적 정리", flags: [] });
  });
});

describe("a day and how long", () => {
  test.each([
    ["내일부터 일주일 휴가", "2026-10-06", "2026-10-12", "휴가"],
    ["내일부터 일주일간 휴가", "2026-10-06", "2026-10-12", "휴가"],
    ["내일부터 2주간 휴가", "2026-10-06", "2026-10-19", "휴가"],
    ["내일부터 이틀 휴가", "2026-10-06", "2026-10-07", "휴가"],
    ["내일부터 한 달 동안 연수", "2026-10-06", "2026-11-05", "연수"],
    ["내일부터 3일 휴가", "2026-10-06", "2026-10-08", "휴가"],
    ["10월 20일부터 5일 휴가", "2026-10-20", "2026-10-24", "휴가"],
    ["20일부터 5일 휴가", "2026-10-20", "2026-10-24", "휴가"],
    ["10월 20일부터 25일 휴가", "2026-10-20", "2026-10-25", "휴가"],
    ["10월 28일~3일 휴가", "2026-10-28", "2026-11-03", "휴가"],
    ["10월 20일 2박 3일 제주 여행", "2026-10-20", "2026-10-22", "제주 여행"],
    ["다음 주 금요일 1박 2일 캠핑", "2026-10-16", "2026-10-17", "캠핑"],
    ["내일부터 1박2일 워크숍", "2026-10-06", "2026-10-07", "워크숍"],
  ])("%s", (text, from, to, rest) => {
    expect(parseKorean(text, today)).toEqual({ date: span(from, to), rest, flags: [] });
  });
});

describe("more than one day, or none that is sure, is flagged", () => {
  test.each(["다음 주 월, 수 수업", "다음 주 월 수 수업", "내일이나 모레 연락", "내일하고 모레 휴가"])("%s", (text) => {
    expect(parseKorean(text, today).flags).toContain("checkDate");
  });

  test("a colon time before the date does not hide it", () => {
    expect(parseKorean("15:30 3일 뒤 연차", today)).toMatchObject({ date: single("2026-10-08"), time: { start: { hour: 15, minute: 30 } }, rest: "연차", flags: [] });
    expect(parseKorean("15:30 일주일 뒤 연차", today)).toMatchObject({ date: single("2026-10-12"), rest: "연차", flags: [] });
  });

  test("days after a time span are read too", () => {
    expect(parseKorean("오후 3시부터 5시까지 다음 주 월요일부터 수요일까지 강의", today)).toEqual({
      date: span("2026-10-12", "2026-10-14"),
      time: { kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 17, minute: 0 } },
      rest: "강의",
      flags: [],
    });
  });

  test("3일뒤오후3시 run together", () => {
    expect(parseKorean("3일뒤오후3시 치과", today)).toEqual({ date: single("2026-10-08"), time: { kind: "exact", start: { hour: 15, minute: 0 } }, rest: "치과", flags: [] });
  });
});
