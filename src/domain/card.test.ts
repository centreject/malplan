import { describe, expect, test } from "vitest";
import { parseKorean } from "../parse/parseKorean";
import {
  NEW_CATEGORY,
  applyEdit,
  cardFromItem,
  cardFromParse,
  cardErrors,
  commitCards,
  guessCategory,
  guessKind,
  itemFromCard,
  lunarSeed,
  repeatSeed,
  splitInput,
  splitTitle,
  type Card,
} from "./card";
import type { Category, Item } from "./item";
import { nextLunarDate } from "./recurrence";

// 2026-10-05 is a Monday.
const today = "2026-10-05";

const categories: Category[] = [
  { id: "work", name: "회사", colorSlot: 1 },
  { id: "school", name: "학교", colorSlot: 2 },
];

function item(fields: Partial<Item>): Item {
  return {
    id: "a",
    title: "회의",
    kind: "event",
    categoryId: "work",
    when: { kind: "single", date: today },
    time: { kind: "anytime" },
    done: [],
    ...fields,
  };
}

function ids(): () => string {
  let n = 0;

  return () => `id${++n}`;
}

function roundTrip(original: Item): Item {
  return itemFromCard(cardFromItem(original, today), original.id);
}

describe("guessKind", () => {
  test("action endings are tasks", () => {
    expect(guessKind("주간 보고서 제출")).toBe("task");
    expect(guessKind("택배 반품 보내기")).toBe("task");
    expect(guessKind("운동화 사기")).toBe("task");
    expect(guessKind("공모전 서류 마감 ")).toBe("task");
    expect(guessKind("금요일 저녁먹자고 해보기")).toBe("task");
    expect(guessKind("노트북 가격 알아보기")).toBe("task");
  });

  test("everything else is an event", () => {
    expect(guessKind("김철수와 저녁")).toBe("event");
    // "치과 예약" is usually the appointment itself, not a booking chore.
    expect(guessKind("치과 예약")).toBe("event");
    expect(guessKind("친구랑 영화 보기")).toBe("event");
    expect(guessKind("")).toBe("event");
  });
});

describe("guessCategory", () => {
  test("category name inside the title wins", () => {
    expect(guessCategory("학교 과제 제출", categories)).toBe("school");
  });

  test("falls back to the first category", () => {
    expect(guessCategory("치과", categories)).toBe("work");
    expect(guessCategory("치과", [])).toBe("");
  });

  // Names users give the same kind of category differ; the words of the sentence still point to it.
  const own: Category[] = [
    { id: "job", name: "직장", colorSlot: 1 },
    { id: "study", name: "공부", colorSlot: 2 },
    { id: "meet", name: "모임", colorSlot: 3 },
    { id: "gym", name: "헬스", colorSlot: 4 },
    { id: "life", name: "일상", colorSlot: 5 },
  ];

  test.each([
    ["거래처 미팅", "job"],
    ["팀장님 결재 받기", "job"],
    ["중간고사 공부 범위", "study"],
    ["경영학 과제 제출", "study"],
    ["한강 러닝", "gym"],
    ["요가 수업 등록", "gym"],
    ["민지랑 브런치", "meet"],
    ["대학 동기 결혼식", "meet"],
  ])("%s goes to the matching kind of category", (title, id) => {
    expect(guessCategory(title, own)).toBe(id);
  });

  // Words with another common meaning are not clues: syncing (동기화), an IPO (공모주), a film on your own.
  test.each(["폰 사진 동기화", "공모주 청약", "영화 보기", "운전면허 시험"])("%s falls back to the broad category", (title) => {
    expect(guessCategory(title, own)).toBe("life");
  });

  test("a word naming more of one kind wins: group project meeting is school, not work", () => {
    expect(guessCategory("조별과제 회의", own)).toBe("study");
  });

  test("a category name inside a longer word does not count: 고등학교 friends are not 학교", () => {
    expect(guessCategory("고등학교 친구들 모임", [...categories, { id: "meet", name: "약속", colorSlot: 3 }])).toBe("meet");
  });

  test("nothing fits: a broad category if there is one, else the first", () => {
    expect(guessCategory("세탁기 돌리기", own)).toBe("life");
    expect(guessCategory("세탁기 돌리기", own.filter((c) => c.id !== "life"))).toBe("job");
  });

  test("a kind the user has no category for falls through to the broad one", () => {
    expect(guessCategory("헬스장 하체", [{ id: "job", name: "회사", colorSlot: 1 }, { id: "me", name: "개인", colorSlot: 2 }])).toBe("me");
  });
});

describe("splitInput", () => {
  test("splits on newlines and semicolons, dropping blanks", () => {
    expect(splitInput("내일 치과; 모레 회의\n 글피 장보기 ;", today)).toEqual(["내일 치과", "모레 회의", "글피 장보기"]);
  });

  test("',' and 그리고 split only when every piece has its own date or time and a name", () => {
    expect(splitInput("내일 3시 치과, 금요일 회의", today)).toEqual(["내일 3시 치과", "금요일 회의"]);
    expect(splitInput("다음 주 월, 수요일 수업", today)).toEqual(["다음 주 월, 수요일 수업"]);
    expect(splitInput("내일 치과 그리고 모레 오후 2시 회의", today)).toEqual(["내일 치과", "모레 오후 2시 회의"]);
    expect(splitInput("매주 월, 수, 금 수영", today)).toEqual(["매주 월, 수, 금 수영"]);
    expect(splitInput("내일 치과, 약 챙기기", today)).toEqual(["내일 치과, 약 챙기기"]);
    expect(splitInput("10분 후 회의, 내일 3시 치과", today, 14 * 60)).toEqual(["10분 후 회의", "내일 3시 치과"]);
    expect(splitInput("내일 3시 회의, 그리고 금요일 5시 회식", today)).toEqual(["내일 3시 회의", "금요일 5시 회식"]);
  });
});

describe("cardFromParse", () => {
  test("weekly spec example", () => {
    const card = cardFromParse(parseKorean("12월 28일까지 매주 수요일 오후 4시 회사 우편물 발송", today), today, categories);

    expect(card).toMatchObject({
      title: "회사 우편물 발송",
      kind: "task",
      repeat: true,
      freq: "weekly",
      weekdays: [3],
      date: today,
      until: "2026-12-28",
      timeMode: "exact",
      start: "16:00",
      end: "",
      categoryId: "work",
    });
  });

  test("flags carry over for the 추정 badges", () => {
    const card = cardFromParse(parseKorean("3시 회의", today), today, categories);

    expect(card.flags).toEqual(["assumedPm"]);
    expect(card.start).toBe("15:00");
  });

  test("a task with no date becomes an undated task", () => {
    const card = cardFromParse(parseKorean("운동화 사기", today), today, categories);

    expect(card.kind).toBe("undated");
    expect(card.timeMode).toBe("anytime");
  });

  test("a task with a clock time but no date is due today at that time, not an undated task that drops it", () => {
    const card = cardFromParse(parseKorean("오후 5시까지 보고서 제출", today), today, categories);

    expect(card).toMatchObject({ kind: "task", date: today, timeMode: "exact", start: "17:00", title: "보고서 제출" });
  });

  test("a time-of-day word with no date also makes a task due today: the parser cut the word from the title", () => {
    const card = cardFromParse(parseKorean("점심 메뉴 정하기", today), today, categories);

    expect(card).toMatchObject({ kind: "task", date: today, timeMode: "slot", slot: "lunch", title: "메뉴 정하기" });
  });

  test("an event with no date or time lands today with time undecided", () => {
    const card = cardFromParse(parseKorean("동아리 모임", today), today, categories);

    expect(card).toMatchObject({ kind: "event", date: today, repeat: false, timeMode: "undecided" });
  });

  test("range and slot", () => {
    const card = cardFromParse(parseKorean("10월 20일부터 22일까지 저녁 제주 여행", today), today, categories);

    expect(card).toMatchObject({ date: "2026-10-20", endDate: "2026-10-22", timeMode: "slot", slot: "dinner" });
  });
});

describe("cardFromItem / itemFromCard round-trips", () => {
  test.each<[string, Item["when"]]>([
    ["single", { kind: "single", date: "2026-10-07" }],
    ["range", { kind: "range", start: "2026-10-14", end: "2026-10-16" }],
    ["daily", { kind: "recurring", rule: { freq: "daily", start: "2026-10-01" } }],
    ["weekly", { kind: "recurring", rule: { freq: "weekly", weekdays: [1, 3, 5], start: "2026-09-01", until: "2026-12-28" } }],
    ["biweekly", { kind: "recurring", rule: { freq: "weekly", weekdays: [2], start: "2026-09-01", interval: 2 } }],
    ["monthly day", { kind: "recurring", rule: { freq: "monthly", day: 25, start: "2026-07-07" } }],
    ["every 3 months", { kind: "recurring", rule: { freq: "monthly", day: 10, start: "2026-07-07", interval: 3 } }],
    ["every 2 days", { kind: "recurring", rule: { freq: "daily", start: "2026-10-01", interval: 2 } }],
    ["every 2 years", { kind: "recurring", rule: { freq: "yearly", month: 5, day: 1, start: "2026-01-01", interval: 2 } }],
    ["monthly nth", { kind: "recurring", rule: { freq: "monthly", nth: 2, weekday: 4, start: "2026-07-07" } }],
    ["monthly last", { kind: "recurring", rule: { freq: "monthly", nth: -1, weekday: 5, start: "2026-07-07" } }],
    ["yearly", { kind: "recurring", rule: { freq: "yearly", month: 3, day: 1, start: "2026-01-01", except: ["2027-03-01"] } }],
  ])("%s", (_, when) => {
    const original = item({ when });

    expect(roundTrip(original)).toEqual(original);
  });

  test("undated task, times, optional fields and done survive", () => {
    const undated = item({ kind: "task", when: { kind: "none" }, done: ["done"] });

    const exact = item({
      time: { kind: "exact", start: { hour: 9, minute: 30 }, end: { hour: 10, minute: 0 } },
      place: "3층",
      note: "자료",
      remindMinutes: 10,
    });

    const slot = item({ time: { kind: "slot", slot: "night" } });
    const undecided = item({ kind: "task", time: { kind: "undecided" }, done: ["2026-10-05"] });

    for (const original of [undated, exact, slot, undecided]) {
      expect(roundTrip(original)).toEqual(original);
    }
  });

  test("editing an undated item seeds the date fields from today", () => {
    const card = cardFromItem(item({ kind: "task", when: { kind: "none" } }), today);

    expect(card).toMatchObject({ kind: "undated", date: today, weekdays: [1] });
  });

  test("blank place and note are dropped, text is trimmed", () => {
    const card: Card = { ...cardFromItem(item({}), today), title: "  회의 ", place: " ", note: "" };

    expect(itemFromCard(card, "a")).toEqual(item({}));
  });
});

describe("cardErrors", () => {
  const base = cardFromItem(item({}), today);

  test("a valid card has no errors", () => {
    expect(cardErrors(base)).toEqual({});
  });

  test("empty title, end before start, missing weekday, new category without a name", () => {
    expect(cardErrors({ ...base, title: " " }).title).toBeDefined();
    expect(cardErrors({ ...base, endDate: "2026-10-04" }).endDate).toBeDefined();
    expect(cardErrors({ ...base, repeat: true, until: "2026-10-01" }).until).toBeDefined();
    expect(cardErrors({ ...base, repeat: true, freq: "weekly", weekdays: [] }).weekdays).toBeDefined();
    expect(cardErrors({ ...base, timeMode: "exact", start: "" }).start).toBeDefined();
    expect(cardErrors({ ...base, categoryId: NEW_CATEGORY, newCategory: "" }).newCategory).toBeDefined();
  });

  test("이후 전부: the end date cannot be before the date the edit starts from", () => {
    const series = { ...base, repeat: true, date: "2026-10-01", until: "2026-10-10" };

    expect(cardErrors(series, "2026-10-20").until).toBeDefined();
    expect(cardErrors(series, "2026-10-10").until).toBeUndefined();
    expect(cardErrors(series).until).toBeUndefined();
  });

  test("an end before the start ends the next day: 밤 10시~새벽 1시 can be saved", () => {
    const night = cardFromParse(parseKorean("내일 밤 10시~새벽 1시 야간 작업", today), today, categories);

    expect([night.start, night.end]).toEqual(["22:00", "01:00"]);
    expect(cardErrors(night)).toEqual({});
    expect(itemFromCard(night, "n").time).toEqual({ kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } });
  });

  test("hidden fields do not block", () => {
    expect(cardErrors({ ...base, kind: "undated", endDate: "2026-10-01", timeMode: "exact", start: "" })).toEqual({});
    expect(cardErrors({ ...base, repeat: true, endDate: "2026-10-01" })).toEqual({});
  });
});

describe("commitCards", () => {
  test("creates a new category once, only for the cards that asked for it", () => {
    const card = cardFromItem(item({}), today);
    const fresh: Card = { ...card, categoryId: NEW_CATEGORY, newCategory: " 운동 " };

    const result = commitCards(
      [{ id: "x", card: fresh }, { id: "y", card: fresh }, { id: "z", card }],
      [],
      categories,
      ids(),
    );

    expect(result.categories).toEqual([...categories, { id: "id1", name: "운동", colorSlot: 3 }]);
    expect(result.items.map((i) => i.categoryId)).toEqual(["id1", "id1", "work"]);
    expect(result.items.map((i) => i.id)).toEqual(["x", "y", "z"]);
  });

  test("a new category takes the least-used colour, as everywhere else", () => {
    const used: Category[] = [2, 3, 4].map((slot) => ({ id: `c${slot}`, name: `분류${slot}`, colorSlot: slot }));
    const card: Card = { ...cardFromItem(item({}), today), categoryId: NEW_CATEGORY, newCategory: "운동" };

    expect(commitCards([{ id: "x", card }], [], used, ids()).categories.at(-1)?.colorSlot).toBe(1);
  });

  test("a new name matching an existing category reuses it", () => {
    const fresh: Card = { ...cardFromItem(item({}), today), categoryId: NEW_CATEGORY, newCategory: "학교" };

    const result = commitCards([{ id: "x", card: fresh }], [], categories, ids());

    expect(result.categories).toBe(categories);
    expect(result.items[0]?.categoryId).toBe("school");
  });

  test("a saved id replaces the stored item in place; new ids append", () => {
    const stored = [item({ id: "a" }), item({ id: "b", title: "b" })];
    const edited: Card = { ...cardFromItem(item({ id: "a" }), today), title: "바뀐 회의" };
    const added = cardFromItem(item({ title: "새 일정" }), today);

    const result = commitCards([{ id: "a", card: edited }, { id: "c", card: added }], stored, categories, ids());

    expect(result.items.map((i) => [i.id, i.title])).toEqual([["a", "바뀐 회의"], ["b", "b"], ["c", "새 일정"]]);
  });
});

describe("splitTitle", () => {
  test("the first sentence is the title, with the person kept; the rest goes to the note", () => {
    expect(splitTitle("김철수와 저녁약속 있음. 서울 어딘가에서 볼 듯? 메뉴는 안 정함")).toEqual({
      title: "김철수와 저녁약속",
      note: "서울 어딘가에서 볼 듯? 메뉴는 안 정함",
    });
  });

  test("trailing filler words leave the title", () => {
    expect(splitTitle("민지랑 점심 먹기로 함")).toEqual({ title: "민지랑 점심", note: "" });
    expect(splitTitle("팀 회식 예정")).toEqual({ title: "팀 회식", note: "" });
  });

  test("a plain title is unchanged", () => {
    expect(splitTitle("보고서 제출")).toEqual({ title: "보고서 제출", note: "" });
  });

  test("the card from a parse uses it", () => {
    const card = cardFromParse(parseKorean("10월 31일에 김철수와 저녁약속 있음. 메뉴는 안 정함", "2026-10-05"), "2026-10-05", []);

    expect([card.title, card.note]).toEqual(["김철수와 저녁약속", "메뉴는 안 정함"]);
  });
});

/** `before` opened in the form, changed there and saved. */
function savedWith(before: Item, change: Partial<Card>): Item {
  return applyEdit(before, before, itemFromCard({ ...cardFromItem(before, today), ...change }, before.id));
}

describe("applyEdit", () => {
  const opened = item({ kind: "task", when: { kind: "single", date: today }, note: "옛 메모", remindMinutes: 30 });
  const formOf = (change: Partial<Card>) => itemFromCard({ ...cardFromItem(opened, today), ...change }, opened.id);

  test("only the fields changed in the form reach the current item", () => {
    // Another device renamed it and ticked it while the editor was open.
    const current: Item = { ...opened, title: "다른 기기 제목", done: [today] };
    const saved = applyEdit(current, opened, formOf({ place: "강남역" }));

    expect(saved).toEqual({ ...current, place: "강남역" });
  });

  test("a checklist: blank entries are dropped, and ticks made elsewhere survive an edit of other fields", () => {
    const listed = itemFromCard({ ...cardFromItem(opened, today), checklist: [{ text: " 여권 ", done: false }, { text: "  ", done: true }] }, opened.id);

    expect(listed.checklist).toEqual([{ text: "여권", done: false }]);

    const ticked: Item = { ...listed, checklist: [{ text: "여권", done: true }] };
    const renamed = itemFromCard({ ...cardFromItem(listed, today), title: "출장" }, listed.id);

    expect(applyEdit(ticked, listed, renamed).checklist).toEqual([{ text: "여권", done: true }]);
  });

  test("a completed task stays completed when the form changes its date, its last day or gives it one", () => {
    const single = item({ kind: "task", when: { kind: "single", date: "2026-10-02" }, done: ["2026-10-02"] });
    const range = item({ kind: "task", when: { kind: "range", start: "2026-10-01", end: "2026-10-02" }, done: ["2026-10-02"] });
    const undated = item({ kind: "task", when: { kind: "none" }, time: { kind: "anytime" }, done: ["done"] });

    expect(savedWith(single, { date: "2026-10-03" }).done).toEqual(["2026-10-03"]);
    expect(savedWith(range, { endDate: "2026-10-04" }).done).toEqual(["2026-10-04"]);
    expect(savedWith(undated, { kind: "task", date: "2026-10-03" }).done).toEqual(["2026-10-03"]);
    expect(savedWith(single, { kind: "undated" }).done).toEqual(["done"]);
    // Not done, with a check left from a date it had before: moving it there does not tick it.
    expect(savedWith({ ...single, done: ["2026-10-03"] }, { date: "2026-10-03" }).done).toEqual([]);
  });

  test("a field cleared in the form is removed; an untouched form changes nothing", () => {
    expect(applyEdit(opened, opened, formOf({ note: "", remindMinutes: undefined }))).toEqual(
      item({ kind: "task", when: { kind: "single", date: today } }),
    );
    expect(applyEdit(opened, opened, formOf({}))).toEqual(opened);
  });
});

describe("음력 yearly repeat on the card", () => {
  test("item → card → item keeps the lunar rule", () => {
    const lunar: Item = {
      id: "mom",
      title: "엄마 생신",
      kind: "event",
      categoryId: "c",
      when: { kind: "recurring", rule: { freq: "lunarYearly", month: 3, day: 5, start: "2026-12-07" } },
      time: { kind: "anytime" },
      done: [],
    };

    const card = cardFromItem(lunar, "2026-12-07");

    expect(card).toMatchObject({ repeat: true, freq: "lunarYearly", yearMonth: 3, monthDay: 5 });
    expect(itemFromCard(card, "mom").when).toEqual(lunar.when);
  });

  test("turning a date into a 음력 repeat starts from its lunar month and day; the next solar day is shown", () => {
    expect(lunarSeed("2026-09-25")).toEqual({ yearMonth: 8, monthDay: 15 });
    expect(lunarSeed("2060-01-01")).toEqual({ yearMonth: 1, monthDay: 1 });
    expect(lunarSeed("")).toEqual({ yearMonth: 1, monthDay: 1 });
    expect(repeatSeed("")).toEqual({ weekdays: [1], monthDay: 1, nth: 1, nthWeekday: 1, yearMonth: 1 });
    expect(nextLunarDate(8, 15, "2026-09-26")).toBe("2027-09-15");
  });
});

describe("cardErrors date validation (review fixes 2026-12-16)", () => {
  test("out-of-range or impossible dates in date, endDate and until are blocked before saving", () => {
    const base = cardFromItem(item({}), today);

    expect(cardErrors({ ...base, date: "0026-12-15" }).date).toBe("올바른 날짜를 입력하세요.");
    expect(cardErrors({ ...base, date: "20266-12-15" }).date).toBe("올바른 날짜를 입력하세요.");
    expect(cardErrors({ ...base, endDate: "0026-12-20" }).endDate).toBe("올바른 날짜를 입력하세요.");
    expect(cardErrors({ ...base, repeat: true, until: "2026-02-30" }).until).toBe("올바른 날짜를 입력하세요.");
  });
});
