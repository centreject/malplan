import { expect, test } from "vitest";
import { toIcs } from "./ics";
import type { Item } from "./item";

const stamp = "20261008T120000Z";

function item(fields: Partial<Item>): Item {
  return {
    id: "x",
    title: "제목",
    kind: "event",
    categoryId: "c",
    when: { kind: "single", date: "2026-10-31" },
    time: { kind: "anytime" },
    done: [],
    ...fields,
  };
}

const lines = (items: Item[]) => toIcs(items, stamp).split("\r\n");

test("calendar envelope with CRLF line endings", () => {
  const text = toIcs([], stamp);

  expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
  expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
});

test("timed event: floating local start and end", () => {
  const out = lines([item({ time: { kind: "exact", start: { hour: 19, minute: 0 }, end: { hour: 21, minute: 30 } }, place: "서울" })]);

  expect(out).toContain("DTSTART:20261031T190000");
  expect(out).toContain("DTEND:20261031T213000");
  expect(out).toContain("LOCATION:서울");
  expect(out).toContain("UID:x@malplan");
});

test("untimed event is all-day; a range ends the day after its last day", () => {
  expect(lines([item({})])).toContain("DTSTART;VALUE=DATE:20261031");
  expect(lines([item({ when: { kind: "range", start: "2026-10-10", end: "2026-10-12" } })])).toContain("DTEND;VALUE=DATE:20261013");
});

test("a timed range repeats daily at its time, like its reminders", () => {
  const out = lines([
    item({ when: { kind: "range", start: "2026-11-03", end: "2026-11-05" }, time: { kind: "exact", start: { hour: 14, minute: 0 } } }),
  ]);

  expect(out).toContain("DTSTART:20261103T140000");
  expect(out).toContain("DTEND:20261103T150000");
  expect(out).toContain("RRULE:FREQ=DAILY;UNTIL=20261105T235959");
});

test("weekly with until, interval and skipped dates", () => {
  const out = lines([
    item({
      when: {
        kind: "recurring",
        rule: { freq: "weekly", weekdays: [1, 3], interval: 2, start: "2026-10-05", until: "2026-12-28", except: ["2026-10-07"] },
      },
      time: { kind: "exact", start: { hour: 16, minute: 0 } },
    }),
  ]);

  expect(out).toContain("DTSTART:20261005T160000");
  expect(out).toContain("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU;UNTIL=20261228T235959");
  expect(out).toContain("EXDATE:20261007T160000");
});

test("monthly last Friday and yearly rules", () => {
  expect(lines([item({ when: { kind: "recurring", rule: { freq: "monthly", nth: -1, weekday: 5, start: "2026-10-01" } } })]))
    .toContain("RRULE:FREQ=MONTHLY;BYDAY=-1FR");
  expect(lines([item({ when: { kind: "recurring", rule: { freq: "yearly", month: 3, day: 2, start: "2026-01-01" } } })]))
    .toContain("RRULE:FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=2");
});

test.each([
  [{ freq: "monthly", day: 28 }, "FREQ=MONTHLY;BYMONTHDAY=28"],
  [{ freq: "monthly", day: 29 }, "FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1"],
  [{ freq: "monthly", day: 30 }, "FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1"],
  [{ freq: "monthly", day: 31, interval: 2 }, "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1"],
  [{ freq: "yearly", month: 2, day: 29 }, "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1"],
  [{ freq: "yearly", month: 4, day: 31 }, "FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=-1"],
  [{ freq: "yearly", month: 12, day: 31 }, "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31"],
] as const)("%o falls on the last day of a month without that day in other calendars too", (rule, text) => {
  expect(lines([item({ when: { kind: "recurring", rule: { ...rule, start: "2026-01-01" } } })])).toContain(`RRULE:${text}`);
});

test("undated task becomes a VTODO; text is escaped", () => {
  const out = lines([item({ kind: "task", when: { kind: "none" }, title: "책, 반납; 하기", note: "줄1\n줄2" })]);

  expect(out).toContain("BEGIN:VTODO");
  expect(out).toContain("SUMMARY:책\\, 반납\\; 하기");
  expect(out).toContain("DESCRIPTION:줄1\\n줄2");
});

test("long lines are folded at 75 octets", () => {
  const text = toIcs([item({ title: "가".repeat(60) })], stamp);
  const longest = Math.max(...text.split("\r\n").map((line) => new TextEncoder().encode(line).length));

  expect(longest).toBeLessThanOrEqual(75);
  expect(text).toContain("\r\n ");
});

test("미정, a slot and a time with no end look as before to other calendars; X-MALPLAN-TIME keeps them for malplan", () => {
  const undecided = lines([item({ time: { kind: "undecided" } })]);
  const dinner = lines([item({ time: { kind: "slot", slot: "dinner" } })]);
  const open = lines([item({ time: { kind: "exact", start: { hour: 9, minute: 0 } } })]);
  const day = lines([item({ time: { kind: "exact", start: { hour: 10, minute: 0 }, end: { hour: 10, minute: 0 } } })]);

  expect(undecided).toEqual(expect.arrayContaining(["DTSTART;VALUE=DATE:20261031", "DTEND;VALUE=DATE:20261101", "X-MALPLAN-TIME:undecided"]));
  expect(dinner).toEqual(expect.arrayContaining(["DTSTART:20261031T180000", "DTEND:20261031T190000", "X-MALPLAN-TIME:dinner"]));
  expect(open).toEqual(expect.arrayContaining(["DTSTART:20261031T090000", "DTEND:20261031T100000", "X-MALPLAN-TIME:noend"]));
  expect(day).toEqual(expect.arrayContaining(["DTSTART:20261031T100000", "DTEND:20261101T100000", "X-MALPLAN-TIME:24h"]));

  // DTSTART/DTEND already say these.
  const said = lines([item({}), item({ time: { kind: "exact", start: { hour: 19, minute: 0 }, end: { hour: 20, minute: 0 } } })]);

  expect(said.filter((line) => line.startsWith("X-MALPLAN-TIME"))).toEqual([]);
});

test("an end past midnight lands on the next day; weekly rules count weeks from Sunday", () => {
  const late = lines([item({ time: { kind: "exact", start: { hour: 23, minute: 30 } } })]);

  expect(late).toContain("DTSTART:20261031T233000");
  expect(late).toContain("DTEND:20261101T003000");
  expect(lines([item({ time: { kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } } })])).toContain("DTEND:20261101T010000");
  expect(
    lines([item({ when: { kind: "recurring", rule: { freq: "weekly", weekdays: [0, 3], interval: 2, start: "2026-11-01" } } })]),
  ).toContain("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE;WKST=SU");
});
