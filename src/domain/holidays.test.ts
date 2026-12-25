import { describe, expect, test } from "vitest";
import { addDays, makeDate, weekdayOf, type IsoDate } from "./date";
import { holidaysForYears, koreanHolidays, lunarOnYear, lunarToSolar, mergeHolidays, parseSpecialDays, solarToLunar } from "./holidays";

function namesOn(year: number, dates: IsoDate[]): (string | undefined)[] {
  const holidays = koreanHolidays(year);

  return dates.map((date) => holidays.get(date));
}

describe("lunarToSolar", () => {
  test("converts lunar new year and leap months", () => {
    expect(lunarToSolar(2024, 1, 1, false)).toBe("2024-02-10");
    expect(lunarToSolar(2023, 2, 1, true)).toBe("2023-03-22");
    expect(lunarToSolar(2023, 3, 1, false)).toBe("2023-04-20");
    expect(lunarToSolar(2025, 6, 1, true)).toBe("2025-07-25");
    expect(lunarToSolar(2025, 7, 1, false)).toBe("2025-08-23");
    expect(lunarToSolar(2020, 4, 1, true)).toBe("2020-05-23");
  });

  test("rejects years outside the table and missing leap months", () => {
    expect(() => lunarToSolar(2019, 1, 1, false)).toThrow(RangeError);
    expect(() => lunarToSolar(2051, 1, 1, false)).toThrow(RangeError);
    expect(() => lunarToSolar(2024, 3, 1, true)).toThrow(RangeError);
  });

  // Independent check of the embedded table: ICU's Korean (dangi) calendar.
  test("agrees with the ICU dangi calendar for every day 2020–2050", () => {
    const format = new Intl.DateTimeFormat("en-u-ca-dangi", {
      timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric",
    });

    const mismatches: string[] = [];

    for (let year = 2020; year <= 2050; year++) {
      let date = lunarToSolar(year, 1, 1, false);
      const end = year === 2050 ? "2050-12-31" : lunarToSolar(year + 1, 1, 1, false);

      while (date < end) {
        const parts = format.formatToParts(new Date(`${date}T00:00:00Z`));
        const month = parts.find((p) => p.type === "month")?.value ?? "";
        const day = Number(parts.find((p) => p.type === "day")?.value);
        const leap = month.endsWith("bis");
        const lunarMonth = Number.parseInt(month, 10);

        if (lunarToSolar(year, lunarMonth, day, leap) !== date) {
          mismatches.push(`${date} = ${year}/${month}/${day}`);
        }

        date = addDays(date, 1);
      }
    }

    expect(mismatches).toEqual([]);
  });
});

describe("koreanHolidays — official published dates", () => {
  test("2024", () => {
    expect(namesOn(2024, ["2024-02-09", "2024-02-10", "2024-02-11"])).toEqual(["설날", "설날", "설날"]);
    expect(namesOn(2024, ["2024-02-12", "2024-05-06"])).toEqual(["대체공휴일", "대체공휴일"]);
    expect(namesOn(2024, ["2024-09-16", "2024-09-17", "2024-09-18"])).toEqual(["추석", "추석", "추석"]);
  });

  test("2025", () => {
    expect(namesOn(2025, ["2025-01-28", "2025-01-29", "2025-01-30"])).toEqual(["설날", "설날", "설날"]);
    expect(koreanHolidays(2025).get("2025-05-05")).toContain("부처님오신날");
    expect(koreanHolidays(2025).get("2025-05-05")).toContain("어린이날");
    expect(namesOn(2025, ["2025-03-03", "2025-05-06"])).toEqual(["대체공휴일", "대체공휴일"]);
    expect(namesOn(2025, ["2025-10-05", "2025-10-06", "2025-10-07"])).toEqual(["추석", "추석", "추석"]);
    expect(koreanHolidays(2025).get("2025-10-08")).toBe("대체공휴일");
  });

  test("2026: the complete computed list", () => {
    expect([...koreanHolidays(2026)].toSorted()).toEqual([
      ["2026-01-01", "신정"],
      ["2026-02-16", "설날"],
      ["2026-02-17", "설날"],
      ["2026-02-18", "설날"],
      ["2026-03-01", "삼일절"],
      ["2026-03-02", "대체공휴일"],
      ["2026-05-01", "노동절"],
      ["2026-05-05", "어린이날"],
      ["2026-05-24", "부처님오신날"],
      ["2026-05-25", "대체공휴일"],
      ["2026-06-06", "현충일"],
      ["2026-07-17", "제헌절"],
      ["2026-08-15", "광복절"],
      ["2026-08-17", "대체공휴일"],
      ["2026-09-24", "추석"],
      ["2026-09-25", "추석"],
      ["2026-09-26", "추석"],
      ["2026-10-03", "개천절"],
      ["2026-10-05", "대체공휴일"],
      ["2026-10-09", "한글날"],
      ["2026-12-25", "성탄절"],
    ]);
  });

  // 우주항공청 2027년 월력요항 (2026-06-29) and 한국천문연구원's table of it.
  test("2027: the complete published list", () => {
    expect([...koreanHolidays(2027)].toSorted()).toEqual([
      ["2027-01-01", "신정"],
      ["2027-02-06", "설날"],
      ["2027-02-07", "설날"],
      ["2027-02-08", "설날"],
      ["2027-02-09", "대체공휴일"],
      ["2027-03-01", "삼일절"],
      ["2027-05-01", "노동절"],
      ["2027-05-03", "대체공휴일"],
      ["2027-05-05", "어린이날"],
      ["2027-05-13", "부처님오신날"],
      ["2027-06-06", "현충일"],
      ["2027-07-17", "제헌절"],
      ["2027-07-19", "대체공휴일"],
      ["2027-08-15", "광복절"],
      ["2027-08-16", "대체공휴일"],
      ["2027-09-14", "추석"],
      ["2027-09-15", "추석"],
      ["2027-09-16", "추석"],
      ["2027-10-03", "개천절"],
      ["2027-10-04", "대체공휴일"],
      ["2027-10-09", "한글날"],
      ["2027-10-11", "대체공휴일"],
      ["2027-12-25", "성탄절"],
      ["2027-12-27", "대체공휴일"],
    ]);
  });

  test("2027: as many days off as published, 72 with Sundays and 119 with Saturdays too", () => {
    const holidays = koreanHolidays(2027);
    const days = Array.from({ length: 365 }, (_, index) => addDays("2027-01-01", index));
    const off = (weekend: number[]) => days.filter((date) => holidays.has(date) || weekend.includes(weekdayOf(date))).length;

    expect([off([0]), off([0, 6])]).toEqual([72, 119]);
  });

  test("노동절 and 제헌절 are holidays from 2026 on", () => {
    expect(namesOn(2025, ["2025-05-01", "2025-07-17"])).toEqual([undefined, undefined]);
    expect(namesOn(2028, ["2028-05-01", "2028-07-17"])).toEqual(["노동절", "제헌절"]);
  });

  test("weekend substitutes start on the dates the law took effect", () => {
    // 개천절 2020-10-03 was a Saturday, before the 2021-08-04 extension.
    expect(koreanHolidays(2020).has("2020-10-05")).toBe(false);
    expect(koreanHolidays(2021).get("2021-08-16")).toBe("대체공휴일");
    expect(koreanHolidays(2022).get("2022-10-10")).toBe("대체공휴일");
    // 성탄절 2022-12-25 was a Sunday, before the 2023-05-04 extension.
    expect(koreanHolidays(2022).has("2022-12-26")).toBe(false);
    expect(koreanHolidays(2023).get("2023-05-29")).toBe("대체공휴일");
  });

  test("every year in the table computes", () => {
    for (let year = 2020; year <= 2050; year++) {
      expect(koreanHolidays(year).get(makeDate(year, 1, 1))).toBe("신정");
    }
  });
});

function item(locdate: number, dateName: string, isHoliday: string) {
  return { dateKind: "01", dateName, isHoliday, locdate, seq: 1 };
}

type SpecialDay = ReturnType<typeof item>;

function response(items: "" | { item: SpecialDay | SpecialDay[] }): string {
  return JSON.stringify({
    response: {
      header: { resultCode: "00", resultMsg: "NORMAL SERVICE." },
      body: { items, numOfRows: 10, pageNo: 1, totalCount: 1 },
    },
  });
}

describe("parseSpecialDays", () => {
  test("reads an array of items, keeping only holidays", () => {
    const body = response({
      item: [item(20260603, "전국동시지방선거", "Y"), item(20260505, "어린이날", "Y"), item(20260715, "제헌절", "N")],
    });

    expect(parseSpecialDays(body)).toEqual(new Map([
      ["2026-06-03", "전국동시지방선거"],
      ["2026-05-05", "어린이날"],
    ]));
  });

  test("reads a single item object", () => {
    expect(parseSpecialDays(response({ item: item(20261005, "대체공휴일", "Y") })))
      .toEqual(new Map([["2026-10-05", "대체공휴일"]]));
  });

  test("reads an empty month", () => {
    expect(parseSpecialDays(response(""))).toEqual(new Map());
  });

  test("rejects malformed responses", () => {
    expect(() => parseSpecialDays(response({ item: item(2026105, "x", "Y") }))).toThrow();
    expect(() => parseSpecialDays(JSON.stringify({ response: {} }))).toThrow();
    expect(() => parseSpecialDays("not json")).toThrow();
  });
});

describe("mergeHolidays", () => {
  test("adds supplement entries and never replaces or removes computed ones", () => {
    const computed = new Map([["2026-10-03", "개천절"], ["2026-10-05", "대체공휴일"]]);
    const supplement = new Map([["2026-06-03", "전국동시지방선거"], ["2026-10-03", "다른 이름"]]);

    expect(mergeHolidays(computed, supplement)).toEqual(new Map([
      ["2026-06-03", "전국동시지방선거"],
      ["2026-10-03", "개천절"],
      ["2026-10-05", "대체공휴일"],
    ]));
  });
});

test("holidaysForYears merges years and skips years outside the lunar table", () => {
  const holidays = holidaysForYears([2026, 2027, 2099]);

  expect(holidays.get("2026-10-05")).toBe("대체공휴일");
  expect(holidays.get("2027-01-01")).toBe("신정");
  expect([...holidays.keys()].some((date) => date.startsWith("2099"))).toBe(false);
});

describe("solar ↔ lunar", () => {
  test("every day the table covers converts to lunar and back", () => {
    for (let date: IsoDate = "2020-01-25"; date <= "2050-12-31"; date = addDays(date, 1)) {
      const lunar = solarToLunar(date);

      expect(lunar, date).toBeDefined();
      expect(lunarToSolar(lunar?.year ?? 0, lunar?.month ?? 0, lunar?.day ?? 0, lunar?.leap ?? false), date).toBe(date);
    }
  });

  test("known dates: 설날 is 1/1, 추석 8/15, a leap month says so", () => {
    expect(solarToLunar("2026-02-17")).toEqual({ year: 2026, month: 1, day: 1, leap: false });
    expect(solarToLunar("2026-09-25")).toEqual({ year: 2026, month: 8, day: 15, leap: false });
    expect(solarToLunar("2025-07-25")).toMatchObject({ year: 2025, month: 6, leap: true });
    expect(solarToLunar("2019-12-31")).toBeUndefined();
  });

  test("lunarOnYear: 30일 falls back to 29일 in a short month; outside the table nothing", () => {
    expect(lunarOnYear(2026, 8, 15)).toBe("2026-09-25");
    expect(lunarOnYear(2027, 12, 30)).toBe(addDays(lunarToSolar(2028, 1, 1, false), -1));
    expect(lunarOnYear(2051, 1, 1)).toBeUndefined();
    expect(lunarOnYear(2026, 13, 1)).toBeUndefined();
  });
});
