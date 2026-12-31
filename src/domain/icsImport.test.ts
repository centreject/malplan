import { describe, expect, test } from "vitest";
import { timeLabel } from "./format";
import { toIcs } from "./ics";
import { parseIcs } from "./icsImport";
import type { Item, ItemTime, ItemWhen } from "./item";

function item(id: string, fields: Partial<Item>): Item {
  return { id, title: id, kind: "event", categoryId: "c", when: { kind: "single", date: "2026-11-18" }, time: { kind: "anytime" }, done: [], ...fields };
}

describe("parseIcs", () => {
  test("malplan's own export comes back as the same items", () => {
    const items: Item[] = [
      item("meeting", { time: { kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 16, minute: 30 } }, place: "3층, 회의실", note: "자료\n준비" }),
      item("trip", { when: { kind: "range", start: "2026-11-20", end: "2026-11-22" } }),
      item("night", { time: { kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } } }),
      item("swim", {
        when: { kind: "recurring", rule: { freq: "weekly", weekdays: [2, 4], start: "2026-11-03", until: "2026-12-31", except: ["2026-11-19"] } },
        time: { kind: "exact", start: { hour: 19, minute: 0 } },
      }),
      item("rent", { kind: "task", when: { kind: "recurring", rule: { freq: "monthly", nth: -1, weekday: 5, start: "2026-11-27" } } }),
      item("someday", { kind: "task", when: { kind: "none" }, done: ["done"] }),
    ];

    const back = parseIcs(toIcs(items, "20261118T000000Z"), "Asia/Seoul", "c");

    expect(back.warnings).toEqual([]);
    expect(back.items.map(({ id, title, kind, categoryId, when, time, place, note, done }) => ({ id, title, kind, categoryId, when, time, place, note, done }))).toEqual([
      { ...items[0], done: [] },
      { ...items[1], place: undefined, note: undefined },
      { ...items[2], place: undefined, note: undefined },
      // DTSTART is the first occurrence, so the rule starts there.
      { ...items[3], place: undefined, note: undefined },
      { ...items[4], place: undefined, note: undefined },
      { ...items[5], place: undefined, note: undefined },
    ]);
  });

  test("another calendar's file: zones, all-day, COUNT, folded lines, overrides and alarms", () => {
    const text = [
      "BEGIN:VCALENDAR",
      "BEGIN:VTIMEZONE",
      "TZID:Asia/Seoul",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:a1@google.com",
      "DTSTART;TZID=Asia/Seoul:20261118T093000",
      "DTEND;TZID=Asia/Seoul:20261118T103000",
      "SUMMARY:주간 회의\\, 팀 전체",
      "DESCRIPTION:긴 메모가 여러 줄에 걸쳐 접혀 ",
      " 있습니다",
      "RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=3",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "END:VALARM",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:a1@google.com",
      "RECURRENCE-ID;TZID=Asia/Seoul:20261125T093000",
      "DTSTART;TZID=Asia/Seoul:20261125T110000",
      "SUMMARY:주간 회의 (옮김)",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:b2@google.com",
      "DTSTART:20261119T060000Z",
      "DTEND:20261119T070000Z",
      "SUMMARY:UTC로 적힌 약속",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:c3@google.com",
      "DTSTART;VALUE=DATE:20261224",
      "DTEND;VALUE=DATE:20261225",
      "SUMMARY:크리스마스 이브",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:d4",
      "DTSTART:20261201T090000",
      "RRULE:FREQ=MONTHLY;BYDAY=1MO,3MO",
      "SUMMARY:못 읽는 반복",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:e5",
      "STATUS:CANCELLED",
      "DTSTART:20261201T090000",
      "SUMMARY:취소됨",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const { items, warnings } = parseIcs(text, "Asia/Seoul", "imported");

    expect(items.map((i) => [i.id, i.title, i.when, i.time])).toEqual([
      [
        "ics-a1@google.com",
        "주간 회의, 팀 전체",
        { kind: "recurring", rule: { freq: "weekly", weekdays: [3], start: "2026-11-18", until: "2026-12-02" } },
        { kind: "exact", start: { hour: 9, minute: 30 }, end: { hour: 10, minute: 30 } },
      ],
      ["ics-b2@google.com", "UTC로 적힌 약속", { kind: "single", date: "2026-11-19" }, { kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 16, minute: 0 } }],
      ["ics-c3@google.com", "크리스마스 이브", { kind: "single", date: "2026-12-24" }, { kind: "anytime" }],
      ["ics-d4", "못 읽는 반복", { kind: "single", date: "2026-12-01" }, { kind: "exact", start: { hour: 9, minute: 0 } }],
    ]);
    expect(items[0]?.note).toBe("긴 메모가 여러 줄에 걸쳐 접혀 있습니다");
    expect(items.every((i) => i.categoryId === "imported")).toBe(true);
    expect(warnings).toEqual(["못 읽는 반복: 반복 규칙을 읽지 못해 첫 날만 가져왔습니다.", "반복 일정에서 따로 고친 회차 1개는 가져오지 않았습니다(반복 규칙대로 들어갑니다)."]);
  });

  test("a time in a zone the platform does not know stays as written; a file with no dates gives nothing", () => {
    const outlook = "BEGIN:VEVENT\nUID:x\nDTSTART;TZID=Korea Standard Time:20261118T140000\nSUMMARY:아웃룩\nEND:VEVENT";

    expect(parseIcs(outlook, "Asia/Seoul", "c").items[0]?.time).toEqual({ kind: "exact", start: { hour: 14, minute: 0 } });
    expect(parseIcs("not a calendar", "Asia/Seoul", "c")).toEqual({ items: [], warnings: [] });
  });
});

const calendar = (...lines: string[]) => ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "SUMMARY:x", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n");

const whenOf = (...lines: string[]) => parseIcs(calendar(...lines), "Asia/Seoul", "c").items[0]?.when;

const timeOf = (...lines: string[]) => parseIcs(calendar(...lines), "Asia/Seoul", "c").items[0]?.time;

describe("review fixes (2026-11-19)", () => {

  test("a rule whose end cannot be read, or that only some months hold, is not taken as every day for good", () => {
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=DAILY;UNTIL=garbage")?.kind).toBe("single");
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=DAILY;COUNT=x")?.kind).toBe("single");
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=DAILY;BYMONTH=1")?.kind).toBe("single");
  });

  test("+1MO and a yearly 2/29 are read; 2/30 is not", () => {
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=MONTHLY;BYDAY=+1MO")).toEqual({ kind: "recurring", rule: { freq: "monthly", nth: 1, weekday: 1, start: "2026-01-05" } });
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29")?.kind).toBe("recurring");
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30")?.kind).toBe("single");
  });

  test("an impossible time is no time", () => {
    expect(parseIcs(calendar("DTSTART:20260105T999900"), "Asia/Seoul", "c").items).toEqual([]);
  });

  test("a time just after a daylight-saving change moves by the offset then in force", () => {
    // 2026-03-08 03:30 in New York is EDT (UTC-4): 07:30 UTC, 16:30 in Seoul.
    expect(parseIcs(calendar("DTSTART;TZID=America/New_York:20260308T033000"), "Asia/Seoul", "c").items[0]?.time).toEqual({ kind: "exact", start: { hour: 16, minute: 30 } });
  });

  test("malplan's own timed range keeps its range shape and task kind on round-trip", () => {
    const timedRange = item("workshop", {
      kind: "task",
      when: { kind: "range", start: "2026-11-20", end: "2026-11-22" },
      time: { kind: "exact", start: { hour: 14, minute: 0 }, end: { hour: 16, minute: 0 } },
    });

    const exported = toIcs([timedRange], "20261118T000000Z");

    expect(exported).toContain("RRULE:FREQ=DAILY;UNTIL=20261122T235959");
    expect(exported).toContain("X-MALPLAN-RANGE:2026-11-22");

    const back = parseIcs(exported, "Asia/Seoul", "c");

    expect(back.warnings).toEqual([]);
    expect(back.items[0]).toMatchObject({
      id: "workshop",
      kind: "task",
      when: { kind: "range", start: "2026-11-20", end: "2026-11-22" },
      time: { kind: "exact", start: { hour: 14, minute: 0 }, end: { hour: 16, minute: 0 } },
    });
  });
});

describe("음력 yearly repeat in .ics", () => {
  test("other calendars get its dates; malplan's own import gets the rule and skips back", () => {
    const birthday = item("mom", { when: { kind: "recurring", rule: { freq: "lunarYearly", month: 8, day: 15, start: "2026-01-01", except: ["2027-09-15"] } } });
    const exported = toIcs([birthday], "20261207T000000Z");
    const rdate = exported.replace(/\r\n /g, "").split("\r\n").find((line) => line.startsWith("RDATE")) ?? "";

    expect(exported).toContain("DTSTART;VALUE=DATE:20260925");
    expect(rdate).toContain("RDATE;VALUE=DATE:20281003,");
    expect(rdate).not.toContain("20270915");
    expect(exported).toContain("EXDATE;VALUE=DATE:20270915");
    expect(exported).not.toContain("RRULE");
    expect(exported).toContain("X-MALPLAN-LUNAR:8-15\r\n");

    const back = parseIcs(exported, "Asia/Seoul", "c");

    expect(back.warnings).toEqual([]);
    expect(back.items[0]?.when).toEqual({
      kind: "recurring",
      rule: { freq: "lunarYearly", month: 8, day: 15, start: "2026-09-25", except: ["2027-09-15"] },
    });
  });

  test("interval, until, and skipping the first occurrence of a multi-year lunar repeat survive round-trip", () => {
    const biennial = item("ceremony", {
      when: {
        kind: "recurring",
        rule: { freq: "lunarYearly", month: 8, day: 15, interval: 2, start: "2026-01-01", until: "2032-12-31", except: ["2026-09-25"] },
      },
    });

    const exported = toIcs([biennial], "20261207T000000Z");

    // 2026-09-25 is skipped, so the first actual occurrence is 2028-10-03 (more than 400 days after start).
    expect(exported).toContain("DTSTART;VALUE=DATE:20281003");
    expect(exported).toContain("RDATE;VALUE=DATE:20300912,20320919");
    expect(exported).toContain("X-MALPLAN-LUNAR:8-15;INTERVAL=2;UNTIL=2032-12-31");

    const back = parseIcs(exported, "Asia/Seoul", "c");

    expect(back.warnings).toEqual([]);
    expect(back.items[0]?.when).toEqual({
      kind: "recurring",
      rule: { freq: "lunarYearly", month: 8, day: 15, interval: 2, start: "2028-10-03", until: "2032-12-31", except: ["2026-09-25"] },
    });
  });

  test("an unreadable X-MALPLAN-LUNAR warns and keeps only the first day", () => {
    const bad = parseIcs(calendar("DTSTART;VALUE=DATE:20260925", "X-MALPLAN-LUNAR:8-15;UNTIL=2026-02-30"), "Asia/Seoul", "c");

    expect(bad.warnings).toHaveLength(1);
    expect(bad.items[0]?.when).toEqual({ kind: "single", date: "2026-09-25" });
  });
});

describe("malplan's own time on round-trip (review 2026-12-10)", () => {
  const times: ItemTime[] = [
    { kind: "anytime" },
    { kind: "undecided" },
    { kind: "slot", slot: "morning" },
    { kind: "slot", slot: "lunch" },
    { kind: "slot", slot: "dinner" },
    { kind: "slot", slot: "night" },
    { kind: "exact", start: { hour: 9, minute: 30 } },
    // No end, and the hour other calendars get runs past midnight.
    { kind: "exact", start: { hour: 23, minute: 30 } },
    // A real one-hour end, the very hour a 점심 slot goes out as.
    { kind: "exact", start: { hour: 12, minute: 0 }, end: { hour: 13, minute: 0 } },
    { kind: "exact", start: { hour: 22, minute: 0 }, end: { hour: 1, minute: 0 } },
    // An end at the start's own time is a day later.
    { kind: "exact", start: { hour: 10, minute: 0 }, end: { hour: 10, minute: 0 } },
  ];

  const whens: [string, ItemWhen][] = [
    ["single", { kind: "single", date: "2026-11-18" }],
    ["range", { kind: "range", start: "2026-11-20", end: "2026-11-22" }],
    ["weekly", { kind: "recurring", rule: { freq: "weekly", weekdays: [3], start: "2026-11-18", until: "2026-12-30", except: ["2026-12-02"] } }],
    ["lunar", { kind: "recurring", rule: { freq: "lunarYearly", month: 8, day: 15, start: "2026-09-25" } }],
  ];

  const cases = whens.flatMap(([label, when]) => times.map((time) => ({ name: `${label} ${timeLabel(time)}`, when, time })));

  test.each(cases)("$name comes back as it was", ({ when, time }) => {
    const back = parseIcs(toIcs([item("x", { when, time })], "20261118T000000Z"), "Asia/Seoul", "c");

    expect(back.warnings).toEqual([]);
    expect(back.items.map((i) => ({ when: i.when, time: i.time }))).toEqual([{ when, time }]);
  });

  test("a value it does not know, or a time changed in another calendar, is read from DTSTART/DTEND as before", () => {
    const noon = ["DTSTART:20261118T120000", "DTEND:20261118T130000"];
    const hour: ItemTime = { kind: "exact", start: { hour: 12, minute: 0 }, end: { hour: 13, minute: 0 } };

    for (const value of ["", "brunch", "LUNCH", "slot=lunch", "lunch;noend"]) {
      expect(timeOf(...noon, `X-MALPLAN-TIME:${value}`)).toEqual(hour);
    }

    // Moved or lengthened elsewhere: DTSTART/DTEND are no longer what malplan wrote for that time.
    expect(timeOf("DTSTART:20261118T150000", "DTEND:20261118T160000", "X-MALPLAN-TIME:lunch")).toEqual({ kind: "exact", start: { hour: 15, minute: 0 }, end: { hour: 16, minute: 0 } });
    expect(timeOf("DTSTART:20261118T120000", "DTEND:20261118T143000", "X-MALPLAN-TIME:noend")).toEqual({ kind: "exact", start: { hour: 12, minute: 0 }, end: { hour: 14, minute: 30 } });
    expect(timeOf(...noon, "X-MALPLAN-TIME:undecided")).toEqual(hour);
    expect(timeOf(...noon, "X-MALPLAN-TIME:24h")).toEqual(hour);
    expect(timeOf("DTSTART;VALUE=DATE:20261118", "X-MALPLAN-TIME:noend")).toEqual({ kind: "anytime" });
    // Day span must also match: a 0-minute or DTEND-less event is not 24h, and a 25-hour event is not a 1-hour slot/noend.
    expect(timeOf("DTSTART:20261118T100000", "DTEND:20261118T100000", "X-MALPLAN-TIME:24h")).toEqual({ kind: "exact", start: { hour: 10, minute: 0 } });
    expect(timeOf("DTSTART:20261118T100000", "X-MALPLAN-TIME:24h")).toEqual({ kind: "exact", start: { hour: 10, minute: 0 } });
    expect(timeOf("DTSTART:20261118T120000", "DTEND:20261119T130000", "RRULE:FREQ=WEEKLY", "X-MALPLAN-TIME:noend")).toEqual(hour);
    expect(timeOf("DTSTART:20261118T120000", "DTEND:20261119T130000", "RRULE:FREQ=WEEKLY", "X-MALPLAN-TIME:lunch")).toEqual(hour);
  });

  test("a bare @malplan UID falls back to a non-empty generated id instead of an empty string", () => {
    const bare = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:@malplan\r\nSUMMARY:회의\r\nDTSTART;VALUE=DATE:20261118\r\nEND:VEVENT\r\nEND:VCALENDAR";
    const parsed = parseIcs(bare, "Asia/Seoul", "c");

    expect(parsed.items[0]?.id).toBe("ics-0-회의");
  });
});

function read(...lines: string[]) {
  return parseIcs(["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n"), "Asia/Seoul", "c");
}

describe("what a file holds that malplan does not (2026-12-25)", () => {
  test("a cancelled to-do is left out, as a cancelled event is", () => {
    expect(read("BEGIN:VTODO", "UID:1", "SUMMARY:취소한 일", "STATUS:CANCELLED", "END:VTODO")).toEqual({ items: [], warnings: [] });
  });

  test("a repeat several days long keeps each time's first day, and says so", () => {
    const { items, warnings } = read("BEGIN:VEVENT", "UID:1", "SUMMARY:워크숍", "DTSTART;VALUE=DATE:20270108", "DTEND;VALUE=DATE:20270111", "RRULE:FREQ=YEARLY", "END:VEVENT");

    expect(items[0]?.when).toMatchObject({ kind: "recurring", rule: { freq: "yearly", month: 1, day: 8 } });
    expect(warnings).toEqual(["워크숍: 여러 날에 걸친 반복은 회차마다 첫 날만 넣었습니다."]);
  });

  test("a one-day repeat, and one that ends after midnight, say nothing", () => {
    expect(read("BEGIN:VEVENT", "UID:1", "SUMMARY:하루", "DTSTART;VALUE=DATE:20270108", "DTEND;VALUE=DATE:20270109", "RRULE:FREQ=YEARLY", "END:VEVENT").warnings).toEqual([]);
    expect(read("BEGIN:VEVENT", "UID:2", "SUMMARY:밤", "DTSTART:20270108T220000", "DTEND:20270109T010000", "RRULE:FREQ=WEEKLY", "END:VEVENT").warnings).toEqual([]);
  });

  test("extra dates are counted in a warning", () => {
    const { items, warnings } = read("BEGIN:VEVENT", "UID:1", "SUMMARY:비정기", "DTSTART;VALUE=DATE:20270108", "RDATE;VALUE=DATE:20270120,20270205", "RDATE;VALUE=DATE:20270301", "END:VEVENT");

    expect(items).toHaveLength(1);
    expect(warnings).toEqual(["비정기: 따로 정한 날짜 3개(RDATE)는 가져오지 않았습니다."]);
  });

  test("malplan's own 음력 repeat, exported with its dates, brings no warning", () => {
    const birthday: Item = { id: "m", title: "엄마 생신", kind: "event", categoryId: "c", when: { kind: "recurring", rule: { freq: "lunarYearly", month: 3, day: 5, start: "2026-12-07" } }, time: { kind: "anytime" }, done: [] };
    const again = parseIcs(toIcs([birthday], "20261225T000000Z"), "Asia/Seoul", "c");

    expect(again.warnings).toEqual([]);
    expect(again.items[0]?.when).toMatchObject({ kind: "recurring", rule: { freq: "lunarYearly", month: 3, day: 5 } });
  });
});

const monthly = (rule: Partial<Record<"day" | "nth" | "weekday", number>>) => ({ kind: "recurring", rule: { freq: "monthly", start: "2026-01-05", ...rule } });

const doneTodo = (rule: string) =>
  parseIcs(["BEGIN:VTODO", "UID:1", "SUMMARY:약", "DUE;VALUE=DATE:20260105", rule, "STATUS:COMPLETED", "END:VTODO"].join("\r\n"), "Asia/Seoul", "c");

describe("rules other calendars write (2026-12-31)", () => {
  test.each([
    ["the last day of the month", "FREQ=MONTHLY;BYMONTHDAY=-1", monthly({ day: 31 })],
    ["the last day, as Outlook spells it", "FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1", monthly({ day: 31 })],
    ["malplan's own 30일", "FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1", monthly({ day: 30 })],
    ["the first Monday, as Outlook spells it", "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1", monthly({ nth: 1, weekday: 1 })],
    ["the last Friday", "FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1", monthly({ nth: -1, weekday: 5 })],
  ])("%s", (_name, rule, when) => {
    expect(whenOf("DTSTART;VALUE=DATE:20260105", `RRULE:${rule}`)).toEqual(when);
  });

  test("the last day of February every year", () => {
    expect(whenOf("DTSTART;VALUE=DATE:20260228", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1")).toEqual({ kind: "recurring", rule: { freq: "yearly", month: 2, day: 29, start: "2026-02-28" } });
  });

  test("days malplan cannot say are not guessed", () => {
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15")?.kind).toBe("single");
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1")?.kind).toBe("single");
    expect(whenOf("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=MONTHLY;BYDAY=MO")?.kind).toBe("single");
  });

  test("every other week with a Sunday depends on where the week starts", () => {
    // Wed 2026-01-07. With weeks from Monday the next is Sun 01-11; malplan, from Sunday, would say 01-18.
    expect(whenOf("DTSTART;VALUE=DATE:20260107", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,SU")?.kind).toBe("single");
    expect(whenOf("DTSTART;VALUE=DATE:20260107", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,SU;WKST=SU")?.kind).toBe("recurring");
    expect(whenOf("DTSTART;VALUE=DATE:20260107", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,FR")?.kind).toBe("recurring");
    expect(whenOf("DTSTART;VALUE=DATE:20260107", "RRULE:FREQ=WEEKLY;BYDAY=WE,SU")?.kind).toBe("recurring");
  });

  test("a repeating to-do repeats, and one that cannot be read says so", () => {
    expect(doneTodo("RRULE:FREQ=DAILY")).toMatchObject({ items: [{ kind: "task", when: { kind: "recurring", rule: { freq: "daily", start: "2026-01-05" } }, done: [] }], warnings: [] });
    expect(doneTodo("RRULE:FREQ=HOURLY")).toMatchObject({ items: [{ when: { kind: "single" }, done: ["2026-01-05"] }], warnings: ["약: 반복 규칙을 읽지 못해 첫 날만 가져왔습니다."] });
  });
});
