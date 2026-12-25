import { expect, test } from "vitest";
import type { Item } from "./item";
import { checkFrom, diffFreshItems, dueReminders, NO_REMINDER } from "./reminders";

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

const at = (hour: number, minute = 0) => hour * 60 + minute;

test("exact time: default lead before the start, once, inside the window", () => {
  const meeting = item("meeting", { time: { kind: "exact", start: { hour: 14, minute: 0 } } });

  expect(dueReminders([meeting], today, at(13, 49), at(13, 50), 10).map((r) => r.key)).toEqual(["meeting@840-10@2026-10-08"]);
  expect(dueReminders([meeting], today, at(13, 50), at(13, 51), 10)).toEqual([]);
});

test("an item's own lead wins over the default", () => {
  const meeting = item("meeting", { time: { kind: "exact", start: { hour: 14, minute: 0 } }, remindMinutes: 60 });

  expect(dueReminders([meeting], today, at(12, 59), at(13, 0), 10)).toHaveLength(1);
});

test("'a day before' fires on the previous day", () => {
  const exam = item("exam", {
    when: { kind: "single", date: "2026-10-09" },
    time: { kind: "exact", start: { hour: 9, minute: 0 } },
    remindMinutes: 1440,
  });

  expect(dueReminders([exam], today, at(8, 59), at(9, 0), 10).map((r) => r.key)).toEqual(["exam@540-1440@2026-10-09"]);
});

test("slot items fire when the slot starts", () => {
  const dinner = item("dinner", { time: { kind: "slot", slot: "dinner" } });

  expect(dueReminders([dinner], today, at(17, 59), at(18, 0), 10)).toHaveLength(1);
});

test("undecided items: one morning summary", () => {
  const items = [item("a", { time: { kind: "undecided" } }), item("b", { time: { kind: "undecided" } })];
  const due = dueReminders(items, today, at(7, 59), at(8, 0), 10);

  expect(due).toEqual([{ key: "undecided@2026-10-08", title: "오늘 시간 미정 2건", body: "a, b" }]);
});

test("undecided summary: a PC turned on after 8 still gets it that morning, not in the afternoon", () => {
  const items = [item("a", { time: { kind: "undecided" } })];

  expect(dueReminders(items, today, at(9, 29), at(9, 30), 10).map((r) => r.key)).toEqual(["undecided@2026-10-08"]);
  expect(dueReminders(items, today, at(7, 30), at(7, 31), 10)).toEqual([]);
  expect(dueReminders(items, today, at(12, 59), at(13, 0), 10)).toEqual([]);
});

test("unfinished tasks from earlier days: one morning summary", () => {
  const late = item("보고서", { kind: "task", when: { kind: "single", date: "2026-10-06" } });
  const finished = item("끝난 일", { kind: "task", when: { kind: "single", date: "2026-10-06" }, done: ["2026-10-06"] });
  const event = item("지난 일정", { when: { kind: "single", date: "2026-10-06" } });

  expect(dueReminders([late, finished, event], today, at(8, 59), at(9, 0), 10)).toEqual([
    { key: "overdue@2026-10-08", title: "밀린 할 일 1건", body: "보고서" },
  ]);
  expect(dueReminders([late], today, at(13, 0), at(13, 1), 10)).toEqual([]);
});

test("done occurrences and anytime items never fire", () => {
  const done = item("done", { kind: "task", time: { kind: "exact", start: { hour: 14, minute: 0 } }, done: [today] });
  const any = item("any", { time: { kind: "anytime" } });

  expect(dueReminders([done, any], today, 0, at(23, 59), 10)).toEqual([]);
});

test("message names the time and place", () => {
  const meeting = item("회의", { time: { kind: "exact", start: { hour: 14, minute: 30 } }, place: "3층" });

  expect(dueReminders([meeting], today, at(14, 19), at(14, 20), 10)[0]).toEqual({
    key: "회의@870-10@2026-10-08",
    title: "회의",
    body: "14:30 · 3층 (10분 후)",
  });
});

test("an item set to no reminder never fires", () => {
  const quiet = item("quiet", { time: { kind: "exact", start: { hour: 14, minute: 0 } }, remindMinutes: NO_REMINDER });

  expect(dueReminders([quiet], today, -1, at(23, 59), 10)).toEqual([]);
});

test("moved later the same day, an item reminds again at the new time", () => {
  const at15 = item("m", { time: { kind: "exact", start: { hour: 15, minute: 0 } } });
  const at17 = item("m", { time: { kind: "exact", start: { hour: 17, minute: 0 } } });
  const [first] = dueReminders([at15], today, at(14, 49), at(14, 50), 10);
  const [second] = dueReminders([at17], today, at(16, 49), at(16, 50), 10);

  expect(first?.key).not.toBe(second?.key);
});

test("after a gap such as sleep, only items not yet started fire, with the time actually left", () => {
  const early = item("early", { time: { kind: "exact", start: { hour: 14, minute: 0 } } });
  const later = item("later", { time: { kind: "exact", start: { hour: 16, minute: 0 } } });

  expect(dueReminders([early, later], today, at(13, 0), at(15, 55), 10).map((r) => r.body)).toEqual(["16:00 (5분 후)"]);
});

test("an item added in the minute its reminder is due still fires", () => {
  const meeting = item("meeting", { time: { kind: "exact", start: { hour: 14, minute: 10 } } });
  // The tick at 14:00 ran before the item existed; it is added at 14:00:20 and the check runs again.
  const from = checkFrom({ today, minutes: at(14) }, today);

  expect(dueReminders([meeting], today, from, at(14), 10).map((r) => r.key)).toEqual(["meeting@850-10@2026-10-08"]);
});

test("the check preserves yesterday's offset across midnight", () => {
  expect(checkFrom({ today: "2026-10-07", minutes: at(23, 59) }, today)).toBe(-2);
});

const exact = (hour: number, minute = 0): Item["time"] => ({ kind: "exact", start: { hour, minute } });

test("on start or after a multi-day sleep, a reminder missed meanwhile still fires while the item has not started", () => {
  const meeting = item("meeting", { time: exact(9) });
  const started = item("started", { time: exact(8, 50) });
  const later = item("later", { time: exact(11) });
  const dayBefore = item("dayBefore", { time: exact(9, 30), remindMinutes: 1440 });
  const tomorrow = item("tomorrow", { when: { kind: "single", date: "2026-10-09" }, time: exact(8), remindMinutes: 1440 });
  const items = [meeting, started, later, dayBefore, tomorrow];

  for (const previous of [undefined, { today: "2026-10-05", minutes: at(18) }]) {
    expect(dueReminders(items, today, checkFrom(previous, today), at(8, 55), 10).map((r) => [r.title, r.body])).toEqual([
      ["meeting", "9:00 (5분 후)"],
      ["dayBefore", "9:30 (35분 후)"],
      ["tomorrow", "8:00 (23시간 5분 후)"],
    ]);
  }
});

test("the widest lead before today's first minute is inside the start-up check", () => {
  const midnight = item("midnight", { when: { kind: "single", date: "2026-10-09" }, time: { kind: "exact", start: { hour: 0, minute: 0 } }, remindMinutes: 1440 });
  const first = item("first", { time: { kind: "exact", start: { hour: 0, minute: 0 } }, remindMinutes: 1440 });

  expect(dueReminders([midnight, first], today, checkFrom(undefined, today), 0, 10).map((r) => r.title)).toEqual(["first", "midnight"]);
});

test("crossing midnight with a delayed tick still fires 00:00 and late-evening reminders for items not yet started", () => {
  const afterMidnight = item("ten", { time: { kind: "exact", start: { hour: 0, minute: 10 } } });
  const fivePast = item("five", { time: { kind: "exact", start: { hour: 0, minute: 5 } } });
  const alreadyStarted = item("midnight", { time: { kind: "exact", start: { hour: 0, minute: 0 } }, remindMinutes: 0 });
  const from = checkFrom({ today: "2026-10-07", minutes: at(23, 50) }, today);

  expect(dueReminders([afterMidnight, fivePast, alreadyStarted], today, from, at(0, 1), 10).map((r) => [r.title, r.body])).toEqual([
    ["five", "0:05 (4분 후)"],
    ["ten", "0:10 (9분 후)"],
  ]);
});

test("freshly added or synced items inside their lead window still remind until they start", () => {
  const synced = item("synced", { time: { kind: "exact", start: { hour: 14, minute: 0 } } });
  const started = item("started", { time: { kind: "exact", start: { hour: 13, minute: 50 } } });
  const older = item("older", { time: { kind: "exact", start: { hour: 14, minute: 0 } } });
  const fresh = new Set(["synced", "started"]);

  expect(dueReminders([synced, started, older], today, at(13, 53), at(13, 54), 10, fresh)).toEqual([
    { key: "synced@840-10@2026-10-08", title: "synced", body: "14:00 (6분 후)" },
  ]);
});

test("diffFreshItems ignores initial load and unchanged reloaded clones, flagging only new or changed items", () => {
  const tomorrow = item("exam", {
    when: { kind: "single", date: "2026-10-09" },
    time: { kind: "exact", start: { hour: 9, minute: 0 } },
    remindMinutes: 1440,
  });

  const recurring = item("weekly", {
    when: { kind: "recurring", rule: { freq: "weekly", weekdays: [4], start: "2026-10-01" } },
    time: { kind: "exact", start: { hour: 14, minute: 0 } },
  });

  // First load: nothing counts as newly added. Catching up on start is checkFrom's part.
  const initial = diffFreshItems(undefined, [tomorrow, recurring]);

  expect(initial.fresh).toBeUndefined();
  expect(dueReminders([tomorrow, recurring], today, at(13, 59), at(14, 0), 10, initial.fresh).map((r) => r.title)).toEqual([]);

  // Folder reload produces fresh objects (even with different property order): unchanged items stay quiet.
  const reloadedRecurring = item("weekly", {
    when: { kind: "recurring", rule: { start: "2026-10-01", freq: "weekly", weekdays: [4] } },
    time: { kind: "exact", start: { hour: 14, minute: 0 } },
  });

  const synced = item("synced", { time: { kind: "exact", start: { hour: 14, minute: 5 } } });
  const afterReload = diffFreshItems(initial.seen, [{ ...tomorrow }, reloadedRecurring, synced]);

  expect([...(afterReload.fresh ?? [])]).toEqual(["synced"]);
  expect(dueReminders([{ ...tomorrow }, reloadedRecurring, synced], today, at(13, 59), at(14, 0), 10, afterReload.fresh).map((r) => r.title)).toEqual(["synced"]);
});

test("a slot honours its own setting: none, or a lead before the slot starts", () => {
  const off = item("off", { time: { kind: "slot", slot: "morning" }, remindMinutes: NO_REMINDER });
  const early = item("early", { time: { kind: "slot", slot: "morning" }, remindMinutes: 30 });
  const later = item("later", { time: { kind: "undecided" }, remindMinutes: NO_REMINDER });

  expect(dueReminders([off, later], today, at(7), at(9), 10)).toEqual([]);
  expect(dueReminders([early], today, at(7, 29), at(7, 30), 10).map((r) => r.key)).toEqual(["early@480-30@2026-10-08"]);
});

test("a slot reminded ahead says when", () => {
  const tomorrow = item("lunch", { when: { kind: "single", date: "2026-10-09" }, time: { kind: "slot", slot: "lunch" }, remindMinutes: 1440, place: "식당" });

  expect(dueReminders([tomorrow], today, at(11, 59), at(12), 10).map((r) => r.body)).toEqual(["12:00 · 식당 (내일)"]);
});

test("a reminder firing right at start time says 지금 instead of 0분 후", () => {
  const meeting = item("meeting", { time: { kind: "exact", start: { hour: 14, minute: 0 } } });
  const zeroLead = item("zero", { time: { kind: "exact", start: { hour: 15, minute: 0 } }, remindMinutes: 0 });

  expect(dueReminders([meeting], today, at(13, 0), at(14, 0), 10).map((r) => r.body)).toEqual(["14:00 (지금)"]);
  expect(dueReminders([zeroLead], today, at(14, 59), at(15, 0), 10).map((r) => r.body)).toEqual(["15:00 (지금)"]);
});

test("morning overdue summary excludes tasks with remindMinutes set to NO_REMINDER", () => {
  const silenced = item("quiet", {
    kind: "task",
    title: "조용한 할 일",
    when: { kind: "single", date: "2026-10-06" },
    remindMinutes: NO_REMINDER,
  });

  const normal = item("loud", {
    kind: "task",
    title: "밀린 보고서",
    when: { kind: "single", date: "2026-10-06" },
  });

  expect(dueReminders([silenced], today, at(7, 59), at(8, 0), 10)).toEqual([]);
  expect(dueReminders([silenced, normal], today, at(7, 59), at(8, 0), 10)).toEqual([
    { key: `overdue@${today}`, title: "밀린 할 일 1건", body: "밀린 보고서" },
  ]);
});

test("a slot that has begun still reminds while it lasts, when the app was off at its start", () => {
  const medicine = item("약", { kind: "task", time: { kind: "slot", slot: "morning" } });
  const lunch = item("점심 약속", { time: { kind: "slot", slot: "lunch" }, place: "식당" });
  const early = item("미리", { time: { kind: "slot", slot: "morning" }, remindMinutes: 30 });
  const start = checkFrom(undefined, today);

  expect(dueReminders([medicine, lunch, early], today, start, at(9), 10)).toEqual([
    { key: "약@480@2026-10-08", title: "약", body: "" },
    { key: "미리@480-30@2026-10-08", title: "미리", body: "8:00 (지금)" },
  ]);
  expect(dueReminders([medicine], today, start, at(12), 10)).toEqual([]);
  // Lunch is over well before the evening slot starts.
  expect(dueReminders([lunch], today, start, at(13, 59), 10).map((r) => r.body)).toEqual(["식당"]);
  expect(dueReminders([lunch], today, start, at(14), 10)).toEqual([]);
});

test("a slot item typed after its slot began is not reminded of at once", () => {
  const medicine = item("약", { kind: "task", time: { kind: "slot", slot: "morning" } });

  expect(dueReminders([medicine], today, at(8, 59), at(9), 10, new Set(["약"]))).toEqual([]);
});
