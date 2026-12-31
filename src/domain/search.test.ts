import { expect, test } from "vitest";
import type { Item } from "./item";
import { searchItems } from "./search";

const today = "2026-10-08";

function item(id: string, fields: Partial<Item>): Item {
  return {
    id,
    title: id,
    kind: "event",
    categoryId: "c",
    when: { kind: "single", date: today },
    time: { kind: "anytime" },
    done: [],
    ...fields,
  };
}

test("matches title, place and note, ignoring case and spaces at the ends", () => {
  const items = [
    item("팀 회의", {}),
    item("점심", { place: "강남역 회의실" }),
    item("Report", { note: "send to Kim" }),
    item("헬스", {}),
  ];

  expect(searchItems(items, " 회의 ", today).map((r) => r.item.id)).toEqual(["팀 회의", "점심"]);
  expect(searchItems(items, "KIM", today).map((r) => r.item.id)).toEqual(["Report"]);
});

test("a category's name finds its items", () => {
  const items = [item("팀 회의", { categoryId: "work" }), item("헬스", { categoryId: "gym" })];

  expect(searchItems(items, "회사", today, { categories: [{ id: "work", name: "회사", colorSlot: 1 }] }).map((r) => r.item.id)).toEqual(["팀 회의"]);
});

test("empty query finds nothing", () => {
  expect(searchItems([item("a", {})], "  ", today)).toEqual([]);
});

test("each result carries the nearest upcoming date, else the last one; sorted by it", () => {
  const items = [
    item("past", { when: { kind: "single", date: "2026-09-01" } }),
    item("recent", { when: { kind: "single", date: "2026-10-01" } }),
    item("weekly", { when: { kind: "recurring", rule: { freq: "weekly", weekdays: [1], start: "2026-01-05" } } }),
    item("soon", { when: { kind: "single", date: "2026-10-09" } }),
    item("undated", { when: { kind: "none" } }),
  ];

  expect(searchItems(items, "", today, { all: true }).map((r) => [r.item.id, r.date])).toEqual([
    ["soon", "2026-10-09"],
    ["weekly", "2026-10-12"],
    ["recent", "2026-10-01"],
    ["past", "2026-09-01"],
    ["undated", undefined],
  ]);
});

test("an ended series opens on its last real occurrence, and a checklist step is found", () => {
  // Wednesdays until Monday 10/12: the last one is 10/7.
  const ended = item("ended", { when: { kind: "recurring", rule: { freq: "weekly", weekdays: [3], start: "2026-09-02", until: "2026-10-12" } }, checklist: [{ text: "여권 챙기기", done: false }] });

  expect(searchItems([ended], "ended", "2026-11-19")[0]?.date).toBe("2026-10-07");
  expect(searchItems([ended], "여권", "2026-11-19")).toHaveLength(1);
});

test("multi-year and far-future repeating items rank as upcoming, not past", () => {
  const biennial = item("검진", { when: { kind: "recurring", rule: { freq: "yearly", interval: 2, month: 5, day: 1, start: "2026-05-01" } } });
  const farFuture = item("미래 검진", { when: { kind: "recurring", rule: { freq: "monthly", day: 15, start: "2028-06-15" } } });
  const past = item("지난 검진", { when: { kind: "single", date: "2026-09-01" } });

  expect(searchItems([past, farFuture, biennial], "검진", today).map((r) => [r.item.id, r.date])).toEqual([
    ["검진", "2028-05-01"],
    ["미래 검진", "2028-06-15"],
    ["지난 검진", "2026-09-01"],
  ]);
});

test("spaces do not matter, and several words may be in different fields", () => {
  const visit: Item = { id: "v", title: "치과 정기 검진", kind: "event", categoryId: "c", when: { kind: "single", date: "2026-10-20" }, time: { kind: "undecided" }, done: [], place: "강남역 3층" };
  const found = (query: string) => searchItems([visit], query, "2026-10-05").length;

  expect(found("정기검진")).toBe(1);
  expect(found("강남 역")).toBe(1);
  expect(found("치과 강남")).toBe(1);
  expect(found("치과 서초")).toBe(0);
});
