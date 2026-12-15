import { describe, expect, test } from "vitest";
import type { Item } from "./item";
import type { Recurrence } from "./recurrence";
import { groupRecurring, taskSections } from "./lists";

// 2026-10-11 is a Sunday.
const today = "2026-10-11";

function item(id: string, fields: Partial<Item>): Item {
  return {
    id,
    title: id,
    kind: "task",
    categoryId: "c",
    when: { kind: "single", date: today },
    time: { kind: "anytime" },
    done: [],
    ...fields,
  };
}

const rec = (rule: Recurrence): Item["when"] => ({ kind: "recurring", rule });

const S = "2026-09-01";

describe("groupRecurring", () => {
  const items = [
    item("mail", { when: rec({ start: S, freq: "weekly", weekdays: [3] }) }),
    item("gym", { kind: "event", when: rec({ start: S, freq: "weekly", weekdays: [1, 3] }) }),
    item("rent", { when: rec({ start: S, freq: "monthly", day: 25 }) }),
    item("check", { when: rec({ start: S, freq: "monthly", day: 25, interval: 3 }) }),
    item("party", { when: rec({ start: S, freq: "monthly", nth: -1, weekday: 5 }) }),
    item("water", { when: rec({ start: S, freq: "daily", interval: 3 }) }),
    item("bday", { when: rec({ start: S, freq: "yearly", month: 3, day: 2 }) }),
    item("old", { when: rec({ start: S, freq: "weekly", weekdays: [2], until: "2026-10-01" }) }),
    item("once", {}),
  ];

  const groups = groupRecurring(items, today, 1);

  test("groups by the day things happen; a multi-day item appears in each day", () => {
    expect(groups.map((g) => [g.label, g.entries.map((e) => e.item.id)])).toEqual([
      ["매일·며칠마다", ["water"]],
      ["월요일", ["gym"]],
      ["수요일", ["mail", "gym"]],
      ["매월 25일", ["rent", "check"]],
      ["매월 마지막 금요일", ["party"]],
      ["매년 3/2", ["bday"]],
    ]);
  });

  test("each entry carries its own rule label and next date", () => {
    const monthly = groups.find((g) => g.label === "매월 25일");

    expect(monthly?.entries.map((e) => [e.rule, e.next])).toEqual([
      ["매월 25일", "2026-10-25"],
      // Every 3 months from September: 9/25, 12/25.
      ["3개월마다 25일", "2026-12-25"],
    ]);
  });

  test("finished series are listed separately", () => {
    const finished = groupRecurring(items, today, 1, true).flatMap((g) => g.entries);

    expect(finished.map((e) => [e.item.id, e.next])).toEqual([["old", undefined]]);
  });

  test("week start decides weekday order", () => {
    const sundayFirst = groupRecurring([item("sun", { when: rec({ start: S, freq: "weekly", weekdays: [0, 1] }) })], today, 0);

    expect(sundayFirst.map((g) => g.label)).toEqual(["일요일", "월요일"]);
  });
});

describe("taskSections", () => {
  test("overdue, today, upcoming, undated and done; events excluded", () => {
    const items = [
      item("late", { when: { kind: "single", date: "2026-10-09" } }),
      item("now", {}),
      item("soon", { when: { kind: "single", date: "2026-10-20" } }),
      item("weekly", { when: rec({ start: S, freq: "weekly", weekdays: [3] }), done: ["2026-10-07"] }),
      item("someday", { when: { kind: "none" } }),
      item("finished", { when: { kind: "single", date: "2026-10-01" }, done: ["2026-10-01"] }),
      item("meeting", { kind: "event" }),
    ];

    const sections = taskSections(items, today);

    // weekly's latest miss is 9/30 (10/7 was done), before late's 10/9.
    expect(sections.overdue.map((e) => e.item.id)).toEqual(["weekly", "late"]);
    expect(sections.today.map((e) => e.item.id)).toEqual(["now"]);
    expect(sections.upcoming.map((e) => [e.item.id, e.date])).toEqual([
      ["weekly", "2026-10-14"],
      ["soon", "2026-10-20"],
    ]);
    expect(sections.undated.map((e) => e.item.id)).toEqual(["someday"]);
    expect(sections.done.map((e) => e.item.id)).toEqual(["finished"]);
  });

  test("a task missed long ago stays overdue, not done", () => {
    const sections = taskSections([item("ancient", { when: { kind: "single", date: "2025-03-01" } })], today);

    expect(sections.overdue.map((e) => e.item.id)).toEqual(["ancient"]);
    expect(sections.done).toEqual([]);
  });

  test("a finished repeating task is listed under its last occurrence, not the end date", () => {
    // Wednesdays until Monday 10/5: the last one is 9/30.
    const ended = item("ended", {
      when: rec({ start: S, freq: "weekly", weekdays: [3], until: "2026-10-05" }),
      done: ["2026-09-02", "2026-09-09", "2026-09-16", "2026-09-23", "2026-09-30"],
    });

    expect(taskSections([ended], today).done).toEqual([{ item: ended, date: "2026-09-30" }]);
  });

  test("an endless repeating task whose next occurrence is over 800 days away stays upcoming, never done", () => {
    const triennial = item("license", {
      when: rec({ start: "2026-10-01", freq: "yearly", interval: 3, month: 10, day: 1 }),
      done: ["2026-10-01"],
    });

    const farStart = item("future", {
      when: rec({ start: "2030-05-01", freq: "monthly", day: 1 }),
    });

    const veryFar = item("quarter-century", {
      when: rec({ start: "2026-10-01", freq: "yearly", interval: 25, month: 10, day: 1 }),
      done: ["2026-10-01"],
    });

    const sections = taskSections([veryFar, farStart, triennial], today);

    expect(sections.done).toEqual([]);
    expect(sections.upcoming.map((e) => [e.item.id, e.date])).toEqual([
      ["license", "2029-10-01"],
      ["future", "2030-05-01"],
      ["quarter-century", undefined],
    ]);
  });
});

test("음력 yearly repeats get their own group after the solar ones", () => {
  const rule: Recurrence = { freq: "lunarYearly", month: 8, day: 15, start: "2026-01-01" };
  const solar: Recurrence = { freq: "yearly", month: 12, day: 25, start: "2026-01-01" };
  const groups = groupRecurring([item("chuseok", { when: { kind: "recurring", rule } }), item("xmas", { when: { kind: "recurring", rule: solar } })], "2026-12-07", 1);

  expect(groups.map((g) => g.label)).toEqual(["매년 12/25", "매년 음력 8/15"]);
});

describe("review fixes (2026-12-15)", () => {
  test("a finite series with no remaining occurrence before until is listed as finished, not active", () => {
    // Today is Sunday 2026-10-11; Wednesdays until Monday 2026-10-12 have no remaining occurrence.
    const noMore = item("nomore", { when: rec({ start: S, freq: "weekly", weekdays: [3], until: "2026-10-12" }) });

    expect(groupRecurring([noMore], today, 1)).toEqual([]);
    expect(groupRecurring([noMore], today, 1, true).flatMap((g) => g.entries.map((e) => e.item.id))).toEqual(["nomore"]);
  });

  test("an uncompleted finite repeating task with zero real occurrences is not listed as done", () => {
    const empty = item("empty", { when: rec({ start: "2026-10-05", freq: "weekly", weekdays: [3], until: "2026-10-06" }), done: [] });

    const allSkipped = item("skipped", {
      when: rec({ start: "2026-10-07", freq: "weekly", weekdays: [3], until: "2026-10-07", except: ["2026-10-07"] }),
      done: [],
    });

    const sections = taskSections([empty, allSkipped], today);

    // Nothing is left to do, so they stay reachable under 완료, with no date to tick.
    expect(sections.done).toEqual([{ item: empty, date: undefined }, { item: allSkipped, date: undefined }]);
    expect(sections.overdue).toEqual([]);
  });
});
