import { describe, expect, test } from "vitest";
import { cardFromItem, itemFromCard } from "./card";
import type { Category, Item, ItemTime } from "./item";
import { REPEAT_DATE_REFUSAL, applyEditCommand, editResult } from "./editCommand";
import { editOccurrence } from "./series";

const today = "2026-10-05";

const categories: Category[] = [
  { id: "work", name: "회사", colorSlot: 1 },
  { id: "meet", name: "약속", colorSlot: 3 },
];

const item: Item = {
  id: "a",
  title: "팀 회의",
  kind: "event",
  categoryId: "work",
  when: { kind: "single", date: "2026-10-07" },
  time: { kind: "exact", start: { hour: 16, minute: 0 } },
  done: [],
  place: "3층 회의실",
};

const card = cardFromItem(item, today);

function edit(text: string) {
  const result = applyEditCommand(card, text, today, categories);

  return result === REPEAT_DATE_REFUSAL ? undefined : result;
}

// Weekly on Wednesday from 9/30; the 10/14 occurrence is the one clicked.
const weekly: Item = { ...item, id: "w", when: { kind: "recurring", rule: { freq: "weekly", weekdays: [3], start: "2026-09-30" } } };

const weeklyCard = cardFromItem(weekly, today);

describe("applyEditCommand midnight", () => {
  test("자정 with no date ends the item's own day: its next day at 0:00, not tomorrow", () => {
    expect(edit("자정으로 바꿔")?.card).toMatchObject({ date: "2026-10-08", timeMode: "exact", start: "00:00" });
  });

  test("a date with it still names the day: 금요일 자정 is the end of Friday", () => {
    expect(edit("금요일 자정으로")?.card).toMatchObject({ date: "2026-10-10", start: "00:00" });
  });

  test("a repeat's midnight names no day of this item: only the time changes", () => {
    expect(edit("매주 금요일 밤 12시로")?.card).toMatchObject({ date: "2026-10-07", start: "00:00" });
  });

  test("combined with a relative shift it ends the shifted day", () => {
    expect(edit("하루 미뤄 자정으로")?.card).toMatchObject({ date: "2026-10-09", timeMode: "exact", start: "00:00" });
  });
});

describe("applyEditCommand on a repeating item", () => {
  test("a shift moves only the clicked occurrence, saved as 이 일정만", () => {
    const result = applyEditCommand(weeklyCard, "하루 미뤄", today, categories, "2026-10-14");

    if (result === undefined || result === REPEAT_DATE_REFUSAL) {
      throw new Error("expected an edit");
    }

    expect([result.card.date, result.card.repeat]).toEqual(["2026-10-15", false]);
    expect(result.changes).toEqual(["날짜: 10/14 → 10/15", "반복: 이 일정만 옮김"]);

    const saved = editOccurrence([weekly], weekly, itemFromCard(result.card, "w"), "2026-10-14", "this", () => "moved");

    expect(saved.map((i) => i.when)).toEqual([
      { kind: "recurring", rule: { freq: "weekly", weekdays: [3], start: "2026-09-30", except: ["2026-10-14"] } },
      { kind: "single", date: "2026-10-15" },
    ]);
  });

  test("a named day is read from today and moves the occurrence too", () => {
    const result = applyEditCommand(weeklyCard, "금요일로 옮겨", today, categories, "2026-10-14");

    expect(result !== REPEAT_DATE_REFUSAL && [result?.card.date, result?.card.repeat]).toEqual(["2026-10-09", false]);
  });

  test("a non-date change keeps the series start", () => {
    const result = applyEditCommand(weeklyCard, "3시로 바꿔", today, categories, "2026-10-14");

    expect(result !== REPEAT_DATE_REFUSAL && [result?.card.date, result?.card.repeat]).toEqual(["2026-09-30", true]);
  });

  test("a date change with no clicked occurrence is refused", () => {
    expect(applyEditCommand(weeklyCard, "하루 미뤄", today, categories)).toBe(REPEAT_DATE_REFUSAL);
  });
});

describe("editResult", () => {
  test("a kind-only change is described", () => {
    expect(editResult(card, { ...card, kind: "task" }, categories)?.changes).toEqual(["종류: 일정 → 할 일"]);
  });
});

describe("applyEditCommand", () => {
  test("a new time", () => {
    const result = edit("3시로 바꿔");

    expect([result?.card.timeMode, result?.card.start]).toEqual(["exact", "15:00"]);
    expect(result?.changes).toEqual(["시간: 16:00 → 15:00"]);
  });

  test("a new start keeps the length of a timed range", () => {
    const meeting = cardFromItem({ ...item, time: { kind: "exact", start: { hour: 14, minute: 0 }, end: { hour: 15, minute: 30 } } }, today);

    const end = (text: string) => {
      const result = applyEditCommand(meeting, text, today, categories);

      return result === undefined || result === REPEAT_DATE_REFUSAL ? result : result.card.end;
    };

    expect(end("3시로 바꿔")).toBe("16:30");
    expect(end("11시로 바꿔")).toBe("12:30");
    expect(end("3시부터 5시로")).toBe("17:00");
    // Past midnight the end is on the next day.
    expect(end("밤 11시로 바꿔")).toBe("00:30");
  });

  test("a new start keeps the length of a range that already ends the next day", () => {
    const night = cardFromItem({ ...item, time: { kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } } }, today);
    const result = applyEditCommand(night, "밤 9시로 바꿔", today, categories);

    expect(result === undefined || result === REPEAT_DATE_REFUSAL ? result : [result.card.start, result.card.end]).toEqual(["21:00", "00:00"]);
  });

  test("a new date, as the parser reads it", () => {
    expect(edit("금요일로 옮겨")?.card.date).toBe("2026-10-09");
  });

  test("shifting from the item's own date", () => {
    expect(edit("하루 미뤄")?.card.date).toBe("2026-10-08");
    expect(edit("다음 주로 미뤄")?.card.date).toBe("2026-10-14");
    expect(edit("이틀 당겨")?.card.date).toBe("2026-10-05");
  });

  test("place, title, category and note by name", () => {
    expect(edit("장소는 강남역으로 바꿔")?.card.place).toBe("강남역");
    expect(edit("제목을 주간 회의로 변경")?.card.title).toBe("주간 회의");
    expect(edit("약속으로 분류 바꿔")?.card.categoryId).toBe("meet");
    expect(edit("메모에 노트북 챙기기 추가")?.card.note).toBe("노트북 챙기기");
  });

  test("a kind by name, alone or with other fields", () => {
    expect(edit("할 일로 바꿔")?.card.kind).toBe("task");
    expect(edit("할 일로 바꿔")?.changes).toEqual(["종류: 일정 → 할 일"]);

    const both = edit("약속으로 분류, 할 일로 바꿔줘");

    expect([both?.card.kind, both?.card.categoryId]).toEqual(["task", "meet"]);
  });

  test("date and time together", () => {
    const result = edit("내일 오전 10시로");

    expect([result?.card.date, result?.card.start]).toEqual(["2026-10-06", "10:00"]);
    expect(result?.changes).toHaveLength(2);
  });

  test("nothing understood gives undefined", () => {
    expect(edit("음 잘 모르겠네")).toBeUndefined();
  });
});

describe("applyEditCommand at the edges", () => {
  test("a range shifts as a whole, across the year end", () => {
    const range: Item = { ...item, when: { kind: "range", start: "2026-12-30", end: "2027-01-02" } };
    const result = applyEditCommand(cardFromItem(range, today), "이틀 미뤄", today, categories);

    expect(result !== REPEAT_DATE_REFUSAL && [result?.card.date, result?.card.endDate]).toEqual(["2027-01-01", "2027-01-04"]);
  });

  test("a counted shift in weeks, pulled earlier across a leap day", () => {
    const leap: Item = { ...item, when: { kind: "single", date: "2028-03-07" } };
    const result = applyEditCommand(cardFromItem(leap, today), "1주 당겨", today, categories);

    expect(result !== REPEAT_DATE_REFUSAL && result?.card.date).toBe("2028-02-29");
  });

  test("a time of day sets the slot", () => {
    const result = edit("저녁으로 바꿔");

    expect([result?.card.timeMode, result?.card.slot]).toEqual(["slot", "dinner"]);
  });
});

test("an undated task given a date becomes a dated task, and saving keeps the date", () => {
  const undated: Item = { ...item, id: "u", kind: "task", when: { kind: "none" }, time: { kind: "anytime" } };
  const result = applyEditCommand(cardFromItem(undated, today), "하루 미뤄", today, categories);

  expect(result === undefined || result === REPEAT_DATE_REFUSAL ? undefined : itemFromCard(result.card, "u").when).toEqual({
    kind: "single",
    date: "2026-10-06",
  });
});

describe("review fixes (2026-11-19)", () => {
  test("a new date moves a range whole, never leaving its end before its start", () => {
    const trip: Item = { ...item, when: { kind: "range", start: "2026-10-20", end: "2026-10-22" }, time: { kind: "anytime" } };
    const result = applyEditCommand(cardFromItem(trip, today), "10월 25일로", today, categories);

    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && itemFromCard(result.card, "a").when).toEqual({ kind: "range", start: "2026-10-25", end: "2026-10-27" });
    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && result.changes).toEqual(["날짜: 10/20–10/22 → 10/25–10/27"]);
  });

  test("an undated task given today gets today, with the time asked for", () => {
    const someday: Item = { ...item, kind: "task", when: { kind: "none" }, time: { kind: "anytime" } };
    const onlyDate = applyEditCommand(cardFromItem(someday, today), "오늘로", today, categories);
    const withTime = applyEditCommand(cardFromItem(someday, today), "오늘 3시", today, categories);

    expect(onlyDate !== undefined && onlyDate !== REPEAT_DATE_REFUSAL && itemFromCard(onlyDate.card, "a").when).toEqual({ kind: "single", date: today });
    expect(withTime !== undefined && withTime !== REPEAT_DATE_REFUSAL && itemFromCard(withTime.card, "a").time).toEqual({ kind: "exact", start: { hour: 15, minute: 0 } });
  });
});

test("장소 지워 / 메모는 없애줘 empty the field", () => {
  const withNote: Item = { ...item, note: "자료 준비" };
  const place = applyEditCommand(cardFromItem(withNote, today), "장소 지워", today, categories);
  const note = applyEditCommand(cardFromItem(withNote, today), "메모는 없애줘", today, categories);

  expect(place !== undefined && place !== REPEAT_DATE_REFUSAL && place.changes).toEqual(["장소: 3층 회의실 → 없음"]);
  expect(note !== undefined && note !== REPEAT_DATE_REFUSAL && note.changes).toEqual(["비고: 자료 준비 → 없음"]);
});

test("both fields cleared in one request, and a clear is never read as a place", () => {
  const withNote: Item = { ...item, note: "자료 준비" };
  const both = applyEditCommand(cardFromItem(withNote, today), "장소 지우고 메모 지워", today, categories);
  const then = applyEditCommand(cardFromItem(withNote, today), "장소 지우고 서울역으로", today, categories);

  expect(both !== undefined && both !== REPEAT_DATE_REFUSAL && both.changes).toEqual(["장소: 3층 회의실 → 없음", "비고: 자료 준비 → 없음"]);
  expect(then !== undefined && then !== REPEAT_DATE_REFUSAL && then.card.place).toBe("");
});

test("clearing and adding a note in the same request does not revive the cleared note", () => {
  const withNote: Item = { ...item, note: "예전 메모" };
  const replaced = applyEditCommand(cardFromItem(withNote, today), "메모 지우고 메모에 노트북 챙기기 추가", today, categories);

  expect(replaced !== undefined && replaced !== REPEAT_DATE_REFUSAL && replaced.card.note).toBe("노트북 챙기기");
});

test("an undated task given only a time becomes due today and keeps the time on save", () => {
  const someday: Item = { ...item, id: "u", kind: "task", when: { kind: "none" }, time: { kind: "anytime" } };
  const exact = applyEditCommand(cardFromItem(someday, today), "오후 5시로 바꿔", today, categories);
  const slot = applyEditCommand(cardFromItem(someday, today), "저녁으로 바꿔", today, categories);
  const midnight = applyEditCommand(cardFromItem(someday, today), "자정으로 바꿔", today, categories);
  const placeOnly = applyEditCommand(cardFromItem(someday, today), "장소는 강남역으로", today, categories);

  expect(exact !== undefined && exact !== REPEAT_DATE_REFUSAL && itemFromCard(exact.card, "u")).toMatchObject({
    kind: "task",
    when: { kind: "single", date: today },
    time: { kind: "exact", start: { hour: 17, minute: 0 } },
  });
  expect(slot !== undefined && slot !== REPEAT_DATE_REFUSAL && itemFromCard(slot.card, "u")).toMatchObject({
    kind: "task",
    when: { kind: "single", date: today },
    time: { kind: "slot", slot: "dinner" },
  });
  expect(midnight !== undefined && midnight !== REPEAT_DATE_REFUSAL && itemFromCard(midnight.card, "u")).toMatchObject({
    kind: "task",
    when: { kind: "single", date: "2026-10-06" },
    time: { kind: "exact", start: { hour: 0, minute: 0 } },
  });
  expect(placeOnly !== undefined && placeOnly !== REPEAT_DATE_REFUSAL && itemFromCard(placeOnly.card, "u")).toMatchObject({
    when: { kind: "none" },
    place: "강남역",
  });
});

describe("review fixes (2026-12-15)", () => {
  test("changing from one time-of-day slot to another is recognized and named", () => {
    const morningCard = cardFromItem({ ...item, time: { kind: "slot", slot: "morning" } }, today);
    const result = applyEditCommand(morningCard, "저녁으로 바꿔", today, categories);

    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && result.card).toMatchObject({ timeMode: "slot", slot: "dinner" });
    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && result.changes).toEqual(["시간: 아침 → 저녁"]);
  });

  test("moving to the same month and day in another year is recognized and shows both years", () => {
    const oct10 = cardFromItem({ ...item, when: { kind: "single", date: "2026-10-10" } }, today);
    const result = applyEditCommand(oct10, "내년 10월 10일로", today, categories);

    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && result.card.date).toBe("2027-10-10");
    expect(result !== undefined && result !== REPEAT_DATE_REFUSAL && result.changes).toEqual(["날짜: 2026/10/10 → 2027/10/10"]);
  });

  test("comma-separated place and title edits stop before the comma", () => {
    const withPlace = edit("장소는 서울역으로, 3시로 바꿔");
    const withTitle = edit("제목은 팀 회의로, 내일로 옮겨");

    expect(withPlace?.card).toMatchObject({ place: "서울역", timeMode: "exact", start: "15:00" });
    expect(withTitle?.card).toMatchObject({ title: "팀 회의", date: "2026-10-06" });
  });
});

/** [date, start, end] after the request; the item is on Wednesday 10/7 at 16:00 unless `time` says otherwise. */
function after(text: string, time: ItemTime = item.time) {
  const result = applyEditCommand(cardFromItem({ ...item, time }, today), text, today, categories);

  return result === undefined || result === REPEAT_DATE_REFUSAL ? result : [result.card.date, result.card.start, result.card.end];
}

/** An exact time from [hour, minute] pairs. */
function clock(start: [number, number], end?: [number, number]): ItemTime {
  const from = { hour: start[0], minute: start[1] };

  return end === undefined ? { kind: "exact", start: from } : { kind: "exact", start: from, end: { hour: end[0], minute: end[1] } };
}

describe("shifts by hours and months (2026-12-25)", () => {
  test.each([
    ["1시간 미뤄", "17:00"],
    ["한 시간 반 늦춰줘", "17:30"],
    ["1시간 30분 뒤로", "17:30"],
    ["두 시간 늦게", "18:00"],
    ["30분 당겨", "15:30"],
    ["십오분 앞당겨 줘", "15:45"],
    ["반시간 일찍", "15:30"],
  ])("%s moves the time", (text, start) => {
    expect(after(text)).toEqual(["2026-10-07", start, ""]);
  });

  test("the length stays, and past midnight the date moves too", () => {
    expect(after("1시간 미뤄", clock([14, 0], [15, 30]))).toEqual(["2026-10-07", "15:00", "16:30"]);
    expect(after("1시간 미뤄", clock([23, 30]))).toEqual(["2026-10-08", "00:30", ""]);
    expect(after("30분 당겨", clock([0, 10]))).toEqual(["2026-10-06", "23:40", ""]);
  });

  test("a time of day or an undecided time has no minutes to move", () => {
    expect(after("1시간 미뤄", { kind: "slot", slot: "dinner" })).toBeUndefined();
    expect(after("1시간 미뤄", { kind: "undecided" })).toBeUndefined();
  });

  test.each([
    ["한 달 미뤄", "2026-11-07"],
    ["다음 달로 미뤄", "2026-11-07"],
    ["2개월 뒤로", "2026-12-07"],
    ["두 주 미뤄", "2026-10-21"],
    ["보름 뒤로", "2026-10-22"],
    ["열흘 당겨", "2026-09-27"],
    ["하루 미루고 1시간 당겨", "2026-10-08"],
  ])("%s moves the date", (text, date) => {
    expect(after(text)).toMatchObject([date, text.includes("시간") ? "15:00" : "16:00", ""]);
  });

  test("25일로 미뤄 names the day, 25일 미뤄 counts days", () => {
    expect(after("25일로 미뤄")).toEqual(["2026-10-25", "16:00", ""]);
    expect(after("25일 미뤄")).toEqual(["2026-11-01", "16:00", ""]);
  });

  test("on a repeating item a new time is the series', and one past midnight only that day's", () => {
    const [day, night] = [clock([16, 30]), clock([23, 30])].map((time) => applyEditCommand(cardFromItem({ ...weekly, time }, today), "1시간 미뤄", today, categories, "2026-10-14"));

    expect(day).toMatchObject({ card: { repeat: true, date: "2026-09-30", start: "17:30" } });
    expect(night).toMatchObject({ card: { repeat: false, date: "2026-10-15", start: "00:30" } });
  });
});

describe("the end time (2026-12-25)", () => {
  test("3시에서 5시로 is the new time, not a span from the old one", () => {
    const day = "2026-10-07";

    expect(after("3시에서 5시로 바꿔", clock([15, 0]))).toEqual([day, "17:00", ""]);
    expect(after("오후 3시에서 4시로", clock([15, 0], [16, 0]))).toEqual([day, "16:00", "17:00"]);
  });

  test("끝나는 시간 moves only the end, read as the end of that range", () => {
    const day = "2026-10-07";

    expect(after("끝나는 시간 5시로", clock([14, 0], [15, 0]))).toEqual([day, "14:00", "17:00"]);
    expect(after("종료 시각을 오후 6시 반으로 바꿔", clock([14, 0], [15, 0]))).toEqual([day, "14:00", "18:30"]);
    expect(after("끝나는 시간은 11시로", clock([9, 0], [10, 0]))).toEqual([day, "09:00", "11:00"]);
    expect(after("종료 10시로", clock([20, 0], [21, 0]))).toEqual([day, "20:00", "22:00"]);
    expect(after("끝나는 시간 17:20으로", clock([14, 0], [15, 0]))).toEqual([day, "14:00", "17:20"]);
    expect(after("끝나는 시간 6시로", clock([16, 0]))).toEqual([day, "16:00", "18:00"]);
    expect(after("끝나는 시간 낮 1시로", clock([11, 0], [12, 0]))).toEqual([day, "11:00", "13:00"]);
    expect(after("2시 반으로 바꾸고 끝나는 시간은 4시로", clock([14, 0], [15, 0]))).toEqual([day, "14:30", "16:00"]);
  });

  test("5시까지로 is the end of an item that has one, and the due time of one that has none", () => {
    const day = "2026-10-07";

    expect(after("5시까지로 바꿔", clock([14, 0], [15, 0]))).toEqual([day, "14:00", "17:00"]);
    expect(after("3시부터 5시까지로", clock([14, 0], [15, 0]))).toEqual([day, "15:00", "17:00"]);
    expect(after("6시까지로 바꿔", clock([16, 0]))).toEqual([day, "18:00", ""]);
  });
});

test("비고 is the note, as the edit screen calls it", () => {
  expect(edit("비고에 노트북 챙기기 추가")?.changes).toEqual(["비고: 없음 → 노트북 챙기기"]);

  const cleared = applyEditCommand(cardFromItem({ ...item, note: "자료" }, today), "비고 지워", today, categories);

  expect(cleared).toMatchObject({ changes: ["비고: 자료 → 없음"] });
});
