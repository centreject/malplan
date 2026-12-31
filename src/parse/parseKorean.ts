// Rule-based extraction of dates, recurrence and times from Korean text.
// Title, category, place and notes are left to the LLM; this module only
// handles what must be computed exactly.
import { addDays, addMonths, dayNumber, daysInMonth, makeDate, partsOf, weekdayOf, type IsoDate, type Weekday } from "../domain/date";
import { lunarOnYear, lunarToSolar } from "../domain/holidays";
import { nextLunarDate, type Recurrence } from "../domain/recurrence";
import { PERIOD, WITHIN, amountOf, normalizeNumbers } from "./koreanNumbers";

export type Slot = "morning" | "lunch" | "dinner" | "night";

export type ClockTime = { hour: number; minute: number };

export type ParsedDate =
  | { kind: "single"; date: IsoDate }
  | { kind: "range"; start: IsoDate; end: IsoDate }
  | { kind: "recurring"; rule: Recurrence };

export type ParsedTime =
  | { kind: "exact"; start: ClockTime; end?: ClockTime }
  | { kind: "slot"; slot: Slot };

/**
 * Guesses the confirm screen should mark as "추정"; checkDate = date words left that the rules could not read,
 * nextDayMidnight = 자정 / 밤 12시 with no date, read as tonight's: tomorrow at 0:00; or in a repeat, moved a day later.
 */
export type Flag = "rolledToNextYear" | "assumedPm" | "checkDate" | "nextDayMidnight";

/** Date-like words still in the text after parsing: "그날", "마지막 영업일", "다섯째 주", "2월 30일". */
// Also a second day word ("내일 회의 모레 발표") or week word left over, and parts of a month or year too vague to be
// one day: "다음 달 초", "월초", "중순", "연말", "내년 여름" ("연말정산" and "이번 달 초대장" are other words). "금토일"
// alone may be one long weekend or a repeat, "평일" any of five days, "3월에" any in the month.
const UNREAD_DATE =
  /(?<![가-힣])(?:그날|전날|당일|이튿날|영업일|이맘때)|째\s*주|\d{1,2}\s*월\s*\d{1,2}\s*일|(?<![\d가-힣])\d{1,2}\s*일(?![가-힣])|[월화수목금토일]요일|(?<![가-힣])(?:오늘|내일|모레|글피|어제|그제)(?=$|[\s,.!?]|(?:[은는이가에도의나과와랑]|이나|이랑|하고|부터|까지)(?![가-힣]))|(?<![가-힣])(?:이번|다음|지난|저번)\s*주(?![가-힣])|[달월]\s*(?:초순|상순|중순|하순|초)(?=$|[^가-힣]|[에까부쯤경도의은는])|(?<![가-힣])(?:초순|상순|중순|하순|연초|연말(?!정산))|(?<![가-힣])(?=[월화수목금토일]{3})월?화?수?목?금?토?일?(?:요일)?(?![가-힣])|(?<![가-힣])(?:올해|금년|내년|내후년|후년)\s*(?:안|초|말|중|상반기|하반기|봄|여름|가을|겨울)(?=$|[^가-힣]|[에까으])|(?<![가-힣])평일(?=$|[^가-힣]|에)|(?:(?<![가-힣])(?:일주일|보름|[한두세네]\s*[주달])|\d\s*(?:주|개월|달))\s*(?:이내|내에|내로)|(?<!\d)\d{1,2}\s*월(?:부터|까지|에|중에)(?![가-힣])/;

/** A repeat word the recurrence rules could not read ("매달 영업일", "일주일에 두 번", "주 3회"): better no date than a one-off one. */
const UNREAD_REPEAT =
  /(?<![가-힣])매(?:주|달|월|년)(?![가-힣])|(?:일|주|달|월|년)\s*마다|(?:하루|일주일|한\s*[주달]|(?:\d{1,2}|일)\s*(?:주|개월|달|년))\s*에\s*(?:두|세|네|다섯|여러|\d{1,2})\s*번|하루\s*(?:두|세|네|다섯|\d{1,2})\s*번|(?<![가-힣\d]|[번음난째담]\s*)(?:(?:주|월|일)\s*\d{1,2}\s*회|주\s*\d\s*일)(?![가-힣])/;

export type ParseResult = {
  date?: ParsedDate;
  time?: ParsedTime;
  flags: Flag[];
  /** Input with the extracted date/time phrases removed. */
  rest: string;
};

const WEEKDAY_BY_CHAR = new Map<string, Weekday>([
  ["일", 0], ["월", 1], ["화", 2], ["수", 3], ["목", 4], ["금", 5], ["토", 6],
]);

const SLOT_BY_WORD = new Map<string, Slot>([
  ["아침", "morning"], ["점심", "lunch"], ["저녁", "dinner"], ["밤", "night"],
]);

/** Boundary after a standalone slot word: end, punctuation, space, or a particle cleanRest strips. */
const SLOT_END = "(?=$|[\\s\\d,.!?~·()\\-]|(?:에|에는|에도|엔|쯤|경|부터|까지)(?=$|[\\s,.!?~]))";

const WEEKDAY_END = "(?=[,\\s·]|$|(?:에|에는|에도|엔|부터|까지)(?=[,\\s·]|$))";

const FULL_WEEKDAY = `[일월화수목금토]요일${WEEKDAY_END}`;

const BARE_WEEKDAY = "[일월화수목금토](?=[,\\s·]|$)";

const WEEKDAY_TOKEN = `(?:${FULL_WEEKDAY}|${BARE_WEEKDAY})`;

const WEEKDAY_NEXT = `(?:\\s*[,·]\\s*${WEEKDAY_TOKEN}|\\s+${WEEKDAY_TOKEN})`;

// After a full "월요일", a lone bare syllable ("일 정리", "목 스트레칭") is part of the title;
// comma/dot lists ("월요일, 화 수"), another full weekday ("월요일 수요일 금"), or 2+ weekdays ("월요일 수, 금") are weekdays.
const WEEKDAY_LIST = `(?:${FULL_WEEKDAY}(?:\\s*[,·]\\s*${WEEKDAY_TOKEN}${WEEKDAY_NEXT}*|\\s+${FULL_WEEKDAY}${WEEKDAY_NEXT}*|\\s+${WEEKDAY_TOKEN}${WEEKDAY_NEXT}+)?|${BARE_WEEKDAY}${WEEKDAY_NEXT}*)`;

/** Weekdays run together in calendar order: 월수금, 화목, 수목요일. Out of order ("토목") or one alone is another word. */
const WEEKDAY_RUN = "(?=[월화수목금토일]{2})월?화?수?목?금?토?일?(?:요일)?";

const DAY_GROUP = `(?:${WEEKDAY_RUN}|평일|주중|주말)`;

/** The weekdays named in "월요일, 수", "월수금", "평일", "주말". */
function weekdaysIn(text: string): Weekday[] {
  const days = /평일|주중/.test(text) ? "월화수목금" : /주말/.test(text) ? "토일" : text.replaceAll("요일", "");

  return [...new Set([...days].flatMap((char) => WEEKDAY_BY_CHAR.get(char) ?? []))];
}

/** Whether a run's days follow each other: 수목, 금토일, not 월수금. */
function consecutive(run: string): boolean {
  return "월화수목금토일".includes(run.replace("요일", ""));
}

const EVERY = "(?:마다|에\\s*한\\s*번(?:씩)?)";

/**
 * "월~수", "목요일-토요일", "월요일부터 수요일까지": after 매주 the days themselves ("월화수"), else the range the date rules
 * know ("월요일부터 수요일까지").
 */
function spellWeekdaySpans(text: string): string {
  const week = "월화수목금토일";
  const span = /(?<![가-힣\d])([월화수목금토일])(?:요일)?\s*(?:[~-]\s*([월화수목금토일])(?:요일)?(?:\s*까지)?|부터\s*([월화수목금토일])(?:요일)?\s*까지)(?=에?(?![가-힣]))/g;

  return text.replace(span, (_, from: string, dashed: string | undefined, spelled: string | undefined, at: number) => {
    const to = dashed ?? spelled ?? from;

    if (!new RegExp(`(?:매주|격주|주\\s*${EVERY})\\s*$`).test(text.slice(0, at))) {
      return `${from}요일부터 ${to}요일까지`;
    }

    const [first, last] = [week.indexOf(from), week.indexOf(to)];

    return [...week].filter((_day, index) => (first <= last ? index >= first && index <= last : index >= first || index <= last)).join("");
  });
}

/** "낼" is 내일 before a time or at the start of the sentence; "과제 낼 준비" and "낼 돈" are to hand in, to pay. */
const TOMORROW = /(?<![가-힣])낼(?=부터|까지|\s*(?:\d{1,2}\s*[시:]|오전|오후|아침|점심|저녁|밤|새벽|낮|정오|자정))|^\s*낼(?=\s+(?!돈|세금|것|거|사람|날|때|만|수|곳|준비|과제|숙제))/g;

/** "10월 12일(월)", "10/12(월)", "2026.10.12(월)": the weekday only repeats the date. */
const WEEKDAY_NOTE = /(\d\s*일|\/\s*\d{1,2}|\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?)\s*\([월화수목금토일](?:요일)?\)/g;

/** "10. 12.(월)" in notices: with its weekday, a month and a day rather than a number. */
const DOTTED_DATE = /(?<![\d.]\s*)(\d{1,2})\.\s*(\d{1,2})\.?\s*\([월화수목금토일](?:요일)?\)/g;

const CLOCK_WORDS = `(?:${PERIOD}\\s*)?(?:\\d{1,2}\\s*시(?:\\s*반|\\s*\\d{1,2}\\s*분)?|\\d{1,2}:\\d{2}|정오|자정)`;

const DAY_WORDS = "(?:(?:\\d{1,2}\\s*월\\s*)?\\d{1,2}\\s*일|\\d{1,2}/\\d{1,2}|[일월화수목금토]요일|오늘|내일|모레|글피)";

/** "3시에서 5시로", "화요일에서 목요일로": a change, where only what follows counts. A bare "5시에서 7시로" stays in the afternoon. */
const CHANGED_FROM = new RegExp([CLOCK_WORDS, DAY_WORDS].map((one) => `(?<![가-힣\\d])${one}\\s*에서\\s*(?=${one}\\s*(?:으로|로)(?![가-힣]))`).join("|"), "g");

const FROM_TO = new RegExp(
  `(?<=${CLOCK_WORDS}|${DAY_WORDS})\\s*(?:에서|부터)\\s*((?:(?:이번|다음|다다음|주|달|\\d{1,4}\\s*[년월])\\s*)*(?:${CLOCK_WORDS}|${DAY_WORDS}))\\s*(?:까지|사이에?)(?![가-힣])`,
  "g",
);

/** "3시에서 5시까지", "20일부터 25일 사이에": as 부터 … 까지. Not "서울에서 부산까지". */
function spellFromTo(text: string): string {
  // Most sentences have neither word: the look around every letter for a day or a time is saved.
  if (!/에서|사이/.test(text)) {
    return text;
  }

  const changed = text.replace(CHANGED_FROM, (old, at: number) => {
    const afternoon = /오후|저녁|밤|낮|점심/.test(old) || /^[1-6]\s*시/.test(old);

    return afternoon && !new RegExp(`^${PERIOD}`).test(text.slice(at + old.length)) ? "오후 " : "";
  });

  return changed.replace(FROM_TO, "부터 $1까지");
}

/** What a cut leaves: an en space. \s takes it for any other, so the rules read on, and it marks where a particle may be left. */
const CUT = "\u2002";

/** Right after a cut, the rest of its phrase: on it ("오늘은", "3시쯤에", "금요일날"), or as the next word ("오늘 안에", "3시 정도"). */
const LEFTOVER = new RegExp(
  `(?:~\\s*)?${CUT}(?:~|\\s+(?:(?:쯤|정도|사이|이내)에?|경(?!\\s*씨)|중(?:에|으로)?|안(?:에|으로)|내(?:에|로)|~)|[은는이가도의날]|(?:쯤|경|정도|중|안|이내|내|사이)?(?:에|에는|에도|엔|으로|로|까지|까지는|까진|부터|부터는|부턴)?)(?=[\\s,.!?]|$)`,
  "g",
);

/** The title: the text without what its dates and times left behind. */
function tidy(text: string): string {
  return text
    .replace(LEFTOVER, " ")
    .replace(/(^|\s)(에|에는|에도|엔|쯤|부터|부터는|부턴|까지|까지는|까진|는)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Mutable cursor over the text: each successful match is cut out of `rest`. */
class Scanner {
  rest: string;

  /** Where the last cut left its space, so a following phrase ("의 다음 날") can be matched right there. */
  private lastCut = -1;

  constructor(text: string) {
    this.rest = text;
  }

  /** Cuts the first accepted match out of `rest`; matches `accept` rejects stay in the text. */
  take(pattern: RegExp, accept: (match: RegExpExecArray) => boolean = () => true): RegExpExecArray | undefined {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    const search = new RegExp(pattern.source, flags);

    for (let match = search.exec(this.rest); match !== null; match = search.exec(this.rest)) {
      if (accept(match)) {
        this.cut(match.index, match[0].length);

        return match;
      }

      if (match[0].length === 0) {
        search.lastIndex += 1;
      }
    }

    return undefined;
  }

  /** Whether `pattern` comes directly after the last cut. */
  followedBy(pattern: RegExp): boolean {
    return this.lastCut >= 0 && new RegExp(`^(?:${pattern.source})`).test(this.rest.slice(this.lastCut));
  }

  /** Whether the last cut took the end of the text. */
  cutAtEnd(): boolean {
    return this.lastCut >= 0 && this.rest.slice(this.lastCut).trim() === "";
  }

  /** Like take, but only directly after the last cut. */
  takeAfter(pattern: RegExp, accept: (match: RegExpExecArray) => boolean = () => true): RegExpExecArray | undefined {
    if (this.lastCut < 0) {
      return undefined;
    }

    const sticky = new RegExp(pattern.source, "y");

    sticky.lastIndex = this.lastCut;

    const match = sticky.exec(this.rest);

    if (match === null || !accept(match)) {
      return undefined;
    }

    this.cut(match.index, match[0].length);

    return match;
  }

  cut(index: number, length: number): void {
    this.rest = `${this.rest.slice(0, index)}${CUT}${this.rest.slice(index + length)}`;
    this.lastCut = index;
  }
}

/** `nowMinutes`: minutes after midnight now, for "10분 후"; without it such phrases are left in the title. */
export function parseKorean(text: string, today: IsoDate, nowMinutes?: number): ParseResult {
  const corrected = spoken(text, today, nowMinutes);
  const scanner = new Scanner(spellFromTo(normalizeNumbers(corrected.text)));
  const flags: Flag[] = [];
  const recurrence = takeRecurrence(scanner, today, flags);
  const unreadRepeat = recurrence === undefined && UNREAD_REPEAT.test(scanner.rest);
  let date = recurrence ?? (unreadRepeat ? undefined : takeDateRange(scanner, today, flags) ?? takeDate(scanner, today, flags)) ?? corrected.inheritedDate;

  if (unreadRepeat) {
    flags.push("checkDate");
  }

  // Relative offsets ("10분 뒤") count from now, never from a future or repeating date ("내일 10분 뒤").
  const relativeAllowed = date === undefined || (date.kind === "single" && date.date === today);
  const relative = nowMinutes === undefined || !relativeAllowed ? undefined : takeRelativeTime(scanner, nowMinutes);
  const time = relative?.time ?? takeTime(scanner, flags);

  // "10분 후" late in the evening lands on the next day, "오늘 2시간 후" too: it counts from now, not from today.
  if (relative !== undefined) {
    date = { kind: "single", date: addDays(today, relative.days) };
  }

  // 밤 12시 / 자정 is 0:00 at the start of the next day; "0시 5분 전" (hour -1) is 23:55 the day before.
  if (time?.kind === "exact" && (time.start.hour === 24 || time.start.hour < 0)) {
    const days = time.start.hour === 24 ? 1 : -1;

    time.start = { hour: (time.start.hour + 24) % 24, minute: time.start.minute };

    if (date?.kind === "single") {
      date = { kind: "single", date: addDays(date.date, days) };
    } else if (date?.kind === "range") {
      date = { kind: "range", start: addDays(date.start, days), end: addDays(date.end, days) };
    } else if (date === undefined && days === 1) {
      // With no date it is tonight's midnight, as for "오늘 밤 12시": today's 0:00 has already passed.
      date = { kind: "single", date: addDays(today, 1) };
      flags.push("nextDayMidnight");
    } else if (date?.kind === "recurring") {
      // "매주 금요일 밤 12시" is every Saturday at 0:00; "매주 금요일 0시 5분 전" is every Thursday at 23:55.
      const shifted = shiftRule(date.rule, days);

      if (shifted === undefined) {
        flags.push("checkDate");
      } else {
        date = { kind: "recurring", rule: shifted };

        if (days === 1) {
          flags.push("nextDayMidnight");
        }
      }
    }
  }

  const rest = tidy(scanner.rest);

  if (UNREAD_DATE.test(rest) && !flags.includes("checkDate")) {
    flags.push("checkDate");
  }

  const result: ParseResult = { flags, rest };

  if (date !== undefined) {
    result.date = date;
  }

  if (time !== undefined) {
    result.time = time;
  }

  return result;
}

const NEXT_WEEKDAY = [1, 2, 3, 4, 5, 6, 0] as const;

const PREV_WEEKDAY = [6, 0, 1, 2, 3, 4, 5] as const;

/**
 * The same repeat shifted by +1 day (밤 12시 / 자정) or -1 day (0시 N분 전), start and end included.
 * Undefined when no rule of its kind names those exact shifted days (short-month clamping boundaries,
 * N째 주 요일, leap-day boundaries, 음력, and multi-interval rules where phase cannot be kept).
 */
function shiftRule(rule: Recurrence, days: 1 | -1): Recurrence | undefined {
  const shifted = days === 1 ? daysAfter(rule) : daysBefore(rule);

  if (shifted === undefined) {
    return undefined;
  }

  // Forward (+1, 밤 12시) moves start forward so today's already-passed 00:00 is skipped.
  // Backward (-1, 0시 N분 전) keeps the original start so a repeating task does not start yesterday as immediately overdue.
  if (days === 1) {
    shifted.start = addDays(rule.start, 1);
  }

  if (rule.until !== undefined) {
    const until = addDays(rule.until, days);

    if (until < shifted.start) {
      return undefined;
    }

    shifted.until = until;
  }

  return shifted;
}

/** `shiftRule` (+1) before its start and end move. */
function daysAfter(rule: Recurrence): Recurrence | undefined {
  if (rule.freq === "daily") {
    return { ...rule };
  }

  if ((rule.interval ?? 1) > 1 || rule.freq === "lunarYearly" || "nth" in rule) {
    return undefined;
  }

  if (rule.freq === "weekly") {
    return { ...rule, weekdays: rule.weekdays.map((day) => NEXT_WEEKDAY[day]).toSorted((a, b) => a - b) };
  }

  // A monthly 31일 is each month's last day (shorter months fall back to it), so the day after is the 1st.
  if (rule.freq === "monthly") {
    return rule.day <= 27 ? { ...rule, day: rule.day + 1 } : rule.day >= 31 ? { ...rule, day: 1 } : undefined;
  }

  // February is the one month whose length changes from year to year; 2026 stands for any year for the others.
  if (rule.month === 2) {
    return rule.day <= 27 ? { ...rule, day: rule.day + 1 } : undefined;
  }

  const length = daysInMonth(2026, rule.month);

  return rule.day < length ? { ...rule, day: rule.day + 1 } : rule.day === length ? { ...rule, month: (rule.month % 12) + 1, day: 1 } : undefined;
}

/** `shiftRule` (-1) before its start and end move. */
function daysBefore(rule: Recurrence): Recurrence | undefined {
  if ((rule.interval ?? 1) > 1 || rule.freq === "lunarYearly" || "nth" in rule) {
    return undefined;
  }

  if (rule.freq === "daily") {
    return { ...rule };
  }

  if (rule.freq === "weekly") {
    return { ...rule, weekdays: rule.weekdays.map((day) => PREV_WEEKDAY[day]).toSorted((a, b) => a - b) };
  }

  // Day before the 1st of every month is the previous month's last day (monthly day 31 clamps to month-end).
  if (rule.freq === "monthly") {
    return rule.day === 1 ? { ...rule, day: 31 } : rule.day <= 28 ? { ...rule, day: rule.day - 1 } : undefined;
  }

  // March 1's previous day varies by leap year (Feb 28 vs 29); Feb 29 only occurs on leap years.
  if ((rule.month === 3 && rule.day === 1) || (rule.month === 2 && rule.day >= 29)) {
    return undefined;
  }

  if (rule.day > 1) {
    return { ...rule, day: rule.day - 1 };
  }

  const prevMonth = rule.month === 1 ? 12 : rule.month - 1;

  return { ...rule, month: prevMonth, day: daysInMonth(2026, prevMonth) };
}

type Spoken = { text: string; inheritedDate?: ParsedDate };

/** Explicit date in `text` before any midnight / "0시 N분 전" time-based day shift. */
function parseExplicitDate(text: string, today: IsoDate, nowMinutes: number | undefined): ParsedDate | undefined {
  const resolved = spoken(text, today, nowMinutes);
  const scanner = new Scanner(spellFromTo(normalizeNumbers(resolved.text)));
  const recurrence = takeRecurrence(scanner, today, []);

  if (recurrence !== undefined) {
    return recurrence;
  }

  if (UNREAD_REPEAT.test(scanner.rest)) {
    return undefined;
  }

  return takeDateRange(scanner, today, []) ?? takeDate(scanner, today, []) ?? resolved.inheritedDate;
}

/**
 * Spoken forms read before the rules: "어젯밤" is 어제 밤, "낼" 내일, "월~수" 월요일부터 수요일까지, and in "내일이 아니라 모레" (a correction) only what follows
 * 아니라 counts, when what precedes it is a date or time. When only the time or subject changes ("금요일 3시가 아니라
 * 4시 회의", "매주 월요일 3시가 아니라 4시 회의"), the unshifted explicit date from before 아니라 is kept.
 * "사과가 아니라 배" stays as written.
 */
function spoken(text: string, today: IsoDate, nowMinutes?: number): Spoken {
  const plain = spellWeekdaySpans(text.replace(/어젯밤/g, "어제 밤").replace(/(?<![가-힣])간밤/g, "어제 밤").replace(TOMORROW, "내일").replace(WEEKDAY_NOTE, "$1").replace(DOTTED_DATE, "$1월 $2일"));
  const correction = /^(.*)\s*아니(?:라|고)\s+(.+)$/.exec(plain);

  if (correction === null) {
    return { text: plain };
  }

  const beforeText = correction[1] ?? "";
  const before = parseKorean(beforeText, today, nowMinutes);

  if (before.date === undefined && before.time?.kind !== "exact") {
    return { text: plain };
  }

  const afterText = correction[2] ?? plain;
  const after = parseKorean(afterText, today, nowMinutes);
  const beforeDate = parseExplicitDate(beforeText, today, nowMinutes);

  if (
    beforeDate !== undefined &&
    after.date === undefined &&
    (before.time?.kind === "exact" || after.time !== undefined || !/^(?:은|는|이|가|에|에는|에도|엔)?$/.test(before.rest))
  ) {
    return { text: afterText, inheritedDate: beforeDate };
  }

  return { text: afterText };
}

/** A date or a clock time in the text. Meal words alone ("저녁 약속") do not count: they are often just nouns. */
export function hasDateOrTime(text: string, today: IsoDate): boolean {
  const parsed = parseKorean(text, today);

  return parsed.date !== undefined || parsed.time?.kind === "exact";
}

function takeRecurrence(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const rule = takeRule(scanner, today);

  if (rule === undefined) {
    return undefined;
  }

  takeBounds(scanner, rule, today, flags);

  return { kind: "recurring", rule };
}

/**
 * "내일부터", "11월까지", "3일 동안" beside a repeat say its first and last day. "9시부터 6시까지" is no date and stays for
 * the time.
 */
function takeBounds(scanner: Scanner, rule: Recurrence, today: IsoDate, flags: Flag[]): void {
  // "매달 1일부터 5일까지": five days each time, which no rule can say. The 5th is not where the repeat ends.
  if (scanner.followedBy(/\s*부터/)) {
    flags.push("checkDate");

    return;
  }

  const bound = /^(.*?)\s*(?:(부터는?|부턴)|까지는?|까진)(?![가-힣])/;
  let read = "";
  let rest = scanner.rest;

  for (let match = bound.exec(rest); match !== null; match = bound.exec(rest)) {
    const [phrase, before = "", from] = match;
    const first = from === undefined ? undefined : boundDay(before, "first", today, flags);
    let last = from === undefined ? boundDay(before, "last", today, []) : undefined;

    // "다음 주 월요일부터 금요일까지": the Friday after that Monday.
    if (last !== undefined && last.day < rule.start) {
      last = boundDay(before, "last", rule.start, []);
    }

    if (first !== undefined) {
      rule.start = first.day;
    }

    if (last !== undefined && last.day >= rule.start) {
      rule.until = last.day;
    } else {
      last = undefined;
    }

    read += (first ?? last)?.rest ?? phrase;
    rest = rest.slice(phrase.length);
  }

  scanner.rest = read + rest;

  const length = scanner.take(new RegExp(`(?<![가-힣\\d])(${LENGTH}|\\d{1,3}\\s*일)\\s*(?:간|동안)(?![가-힣])`));

  if (length !== undefined && rule.until === undefined) {
    rule.until = lastOf(rule.start, length[1] ?? "");
  }
}

/** A length of time no day of the month can be taken for: 일주일, 이틀, 2주, 한 달. */
const LENGTH = "(?:하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름|일주일|(?:\\d{1,3}|한|두|세|네|다섯|여섯)\\s*(?:주|개월|달))";

/** The last day of `length` ("3일", "일주일", "한 달") counted from `start`, which is its first. */
function lastOf(start: IsoDate, length: string): IsoDate {
  const { days, months } = amountOf(length);

  return addDays(addMonths(start, months), Math.max(days - 1, months > 0 ? -1 : 0));
}

type BoundDay = { day: IsoDate; rest: string };

/** The day `text` ends in, and the text without it: a date, or the first or last day of a month or year ("11월", "내년"). */
function boundDay(text: string, edge: "first" | "last", today: IsoDate, flags: Flag[]): BoundDay | undefined {
  const { year } = partsOf(today);
  const span = new RegExp(`(?:${YEAR_PREFIX}?(?<!\\d)(\\d{1,2})월|(?<![가-힣])${MONTH_PREFIX}|(?<![가-힣])${YEAR_WORD}|(?<![가-힣])(연말|지금|새해))\\s*$`).exec(text);

  if (span !== null) {
    const [phrase, yearNum, yearWord, month, monthWord, wholeYear, word] = span;
    const rest = text.slice(0, text.length - phrase.length);
    const named = month === undefined ? undefined : explicitYear(yearNum, yearWord, today);
    let start = today;
    let months = 0;

    if (month !== undefined) {
      if (!validMonthDay(month, "1")) {
        return undefined;
      }

      start = makeDate(named ?? year, Number(month), 1);
      months = 1;

      // "3월부터" in October is next March; the month it is now has begun.
      if (named === undefined && addMonths(start, 1) <= today) {
        start = addMonths(start, 12);
      }
    } else if (monthWord !== undefined) {
      start = addMonths(makeDate(year, partsOf(today).month, 1), MONTH_OFFSET.get(monthWord.replace(/\s/g, "")) ?? 0);
      months = 1;
    } else if (word === "새해") {
      // In January it is the year that has just begun.
      start = makeDate(partsOf(today).month === 1 ? year : year + 1, 1, 1);
    } else if (word !== "지금") {
      start = makeDate(year + yearOffset(wholeYear), 1, 1);
      months = 12;
    }

    const day = edge === "last" && months > 0 ? addDays(addMonths(start, months), -1) : start;

    return { day: edge === "first" && day < today ? today : day, rest };
  }

  const segment = new Scanner(text);
  const found: Flag[] = [];
  const date = takeDate(segment, today, found);

  if (date === undefined || date.kind === "recurring" || !segment.cutAtEnd()) {
    return undefined;
  }

  const day = date.kind === "single" ? date.date : edge === "first" ? date.start : date.end;

  // "10월 1일부터 매일" a few days later has begun, rather than starting next year.
  if (edge === "first" && found.includes("rolledToNextYear") && dayNumber(day) - dayNumber(today) > 183) {
    return { day: addMonths(day, -12), rest: segment.rest };
  }

  flags.push(...found);

  return { day, rest: segment.rest };
}

function takeRule(scanner: Scanner, today: IsoDate): Recurrence | undefined {
  const start = today;

  // 수요일 빼고 매일, 매일 주말 제외하고: weekly on the other days.
  const except = `((?:[일월화수목금토](?:요일)?[\\s,·]*)+|평일|주중|주말)(?:은|는|을|를|만)?\\s*(?:빼고|제외하고|제외한|제외|말고)`;

  const otherDays = (m: RegExpExecArray) => {
    const excluded = weekdaysIn(m[1] ?? m[2] ?? "");

    return weekdaysIn("월화수목금토일").filter((day) => !excluded.includes(day));
  };

  const dailyExcept = scanner.take(new RegExp(`(?<![가-힣])(?:${except}\\s*매일|매일\\s*${except})${WORD_END}`), (m) => otherDays(m).length > 0);

  if (dailyExcept !== undefined) {
    return { freq: "weekly", weekdays: otherDays(dailyExcept), start };
  }

  if (scanner.take(/(?<![가-힣])매일(?:\s*매일|마다|같이)?(?=$|[\s\d,.!?~]|아침|점심|저녁|밤|새벽|오전|오후|낮|(?:에|에는|에도|엔|부터|까지)(?=$|[\s,.!?~]))/) !== undefined) {
    return { freq: "daily", start };
  }

  // 매년 음력 3월 5일, 음력 3월 5일 매년 / 해마다 / 마다: 음력 생일, 제사. Before "N일마다": "5일마다" here is a date.
  const lunarYearly = scanner.take(
    /매년\s*음력\s*(\d{1,2})월\s*(\d{1,2})일|음력\s*(\d{1,2})월\s*(\d{1,2})일\s*(?:매년|해마다|마다)/,
    (m) => validLunarMonthDay(m[1] ?? m[3], m[2] ?? m[4]),
  );

  if (lunarYearly !== undefined) {
    return { freq: "lunarYearly", month: Number(lunarYearly[1] ?? lunarYearly[3]), day: Number(lunarYearly[2] ?? lunarYearly[4]), start };
  }

  // "0일마다" is no interval: left unread rather than a rule that never comes round.
  const everyDays = scanner.take(new RegExp(`(?<!\\d)(\\d{1,2})일\\s*${EVERY}|(?<![가-힣])하루\\s*한\\s*번(?:씩)?(?![가-힣])`), (m) => Number(m[1] ?? 1) >= 1);

  if (everyDays !== undefined) {
    return { freq: "daily", interval: Number(everyDays[1] ?? 1), start };
  }

  const everyMonths = scanner.take(
    new RegExp(`(?:(?<!\\d)(\\d{1,2})(?:개월|달)\\s*${EVERY}|(?<![가-힣])(?:매\\s*([분반])기|([분반])기\\s*${EVERY}))(?:\\s*(\\d{1,2})일)?`),
    (m) => Number(m[1] ?? 3) >= 1 && (m[4] === undefined || (Number(m[4]) >= 1 && Number(m[4]) <= 31)),
  );

  if (everyMonths !== undefined) {
    const [, count, each, part = each, onDay] = everyMonths;

    // 분기 is a quarter, 반기 half a year.
    return { freq: "monthly", day: onDay === undefined ? partsOf(today).day : Number(onDay), interval: Number(count ?? (part === "반" ? 6 : 3)), start };
  }

  const everyYears = scanner.take(new RegExp(`(?<!\\d)(\\d{1,2})년\\s*${EVERY}`), (m) => Number(m[1]) >= 1);

  if (everyYears !== undefined) {
    const { month, day } = partsOf(today);

    return { freq: "yearly", month, day, interval: Number(everyYears[1]), start };
  }

  // 매년 추석, 어버이날마다.
  const everyHoliday = scanner.take(new RegExp(`매년\\s*${HOLIDAY_NAME}${WORD_END}|(?<![가-힣])${HOLIDAY_NAME}\\s*마다`));
  const holiday = HOLIDAYS.get((everyHoliday?.[1] ?? everyHoliday?.[2] ?? "").replace(/\s/g, ""));

  if (holiday !== undefined) {
    const [month, day, lunar] = holiday;

    return { freq: lunar ? "lunarYearly" : "yearly", month, day, start };
  }

  // 31 falls back to each month's last day.
  if (scanner.take(new RegExp(`매(?:월|달)\\s*(?:말일|마지막\\s*날)${WORD_END}`)) !== undefined) {
    return { freq: "monthly", day: 31, start };
  }

  const lastWeekday = scanner.take(/매(?:월|달)\s*마지막\s*(?:주\s*)?([일월화수목금토])요일/);
  const lastWeekdayValue = WEEKDAY_BY_CHAR.get(lastWeekday?.[1] ?? "");

  if (lastWeekdayValue !== undefined) {
    return { freq: "monthly", nth: -1, weekday: lastWeekdayValue, start };
  }

  const nthWeekday = scanner.take(/매(?:월|달)\s*(첫|둘|셋|넷)째\s*(?:주\s*)?([일월화수목금토])요일/);
  const nth = NTH_VALUE.get(nthWeekday?.[1] ?? "");
  const nthWeekdayValue = WEEKDAY_BY_CHAR.get(nthWeekday?.[2] ?? "");

  if (nth !== undefined && nthWeekdayValue !== undefined) {
    return { freq: "monthly", nth, weekday: nthWeekdayValue, start };
  }

  const monthlyDay = scanner.take(/매(?:월|달)\s*(\d{1,2})일/, (m) => validMonthDay("1", m[1]));

  if (monthlyDay !== undefined) {
    return { freq: "monthly", day: Number(monthlyDay[1]), start };
  }

  const yearly = scanner.take(/매년\s*(\d{1,2})월\s*(\d{1,2})일/, (m) => validMonthDay(m[1], m[2]));

  if (yearly !== undefined) {
    return { freq: "yearly", month: Number(yearly[1]), day: Number(yearly[2]), start };
  }

  // 월요일마다, 매주 월요일마다, 일요일마다.
  const everyWeekday = scanner.take(/(?<![가-힣])(?:매주\s*)?([일월화수목금토])요일\s*마다/);
  const everyWeekdayValue = WEEKDAY_BY_CHAR.get(everyWeekday?.[1] ?? "");

  if (everyWeekdayValue !== undefined) {
    return { freq: "weekly", weekdays: [everyWeekdayValue], start };
  }

  // 주말마다, 매 주말, 화목마다; 월수금 alone is a repeat too, but "이번 주 월수금" is that week's.
  const everyGroup = scanner.take(
    new RegExp(`(?<![가-힣])(?:매\\s*(평일|주말)${WORD_END}|(?:매주\\s*)?(${DAY_GROUP})\\s*마다|(?<!주\\s*)(?=[월화수목금토일]{3})(${WEEKDAY_RUN})${WORD_END})`),
    (m) => m[3] === undefined || !consecutive(m[3]),
  );

  if (everyGroup !== undefined) {
    return { freq: "weekly", weekdays: weekdaysIn(everyGroup[1] ?? everyGroup[2] ?? everyGroup[3] ?? ""), start };
  }

  const weekly = scanner.take(
    new RegExp(`((?<![가-힣])(?:매주|격주(?:로|마다)?)|(?<!\\d)\\d{1,2}주\\s*${EVERY})\\s*(${WEEKDAY_LIST}|${DAY_GROUP}(?:\\s*마다|${WORD_END}))`),
    (m) => !/^0+주/.test(m[1] ?? ""),
  );

  if (weekly === undefined) {
    // "2주에 한 번 대청소", "격주로 대청소": counted from today, as "3개월마다" is.
    const everyWeeksFromToday = scanner.take(new RegExp(`(?<!\\d)(\\d{1,2})주\\s*${EVERY}|(?<![가-힣])격주(?:로|마다)?(?![가-힣])`), (m) => Number(m[1] ?? 2) >= 1);

    return everyWeeksFromToday === undefined ? undefined : { freq: "weekly", weekdays: [weekdayOf(today)], interval: Number(everyWeeksFromToday[1] ?? 2), start };
  }

  const rule: Recurrence = { freq: "weekly", weekdays: weekdaysIn(weekly[2] ?? ""), start };

  const everyWeeks = /^(\d{1,2})주/.exec(weekly[1] ?? "");

  if (weekly[1]?.startsWith("격주") === true) {
    rule.interval = 2;
  } else if (everyWeeks !== null) {
    rule.interval = Number(everyWeeks[1]);
  }

  return rule;
}

type DateRule = (scanner: Scanner, today: IsoDate, flags: Flag[]) => ParsedDate | null | undefined;

/** First rule that matches wins, so longer phrases come before the words inside them. */
function takeDate(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  for (const rule of DATE_RULES) {
    const date = rule(scanner, today, flags);

    if (date === null) {
      return undefined;
    }

    if (date === undefined) {
      continue;
    }

    if (date.kind !== "single") {
      return date;
    }

    const start = shiftedDate(scanner, date.date);

    // "10월 20일부터 3일간", "내일부터 일주일", "20일 2박 3일": a start and a length. "내일부터 20일" may be the 20th.
    const length =
      scanner.takeAfter(/\s*(?:부터\s*)?\d{1,2}\s*박\s*(\d{1,2}\s*일)(?![가-힣])/) ??
      scanner.takeAfter(new RegExp(`\\s*부터\\s*(\\d{1,3}\\s*일(?=\\s*(?:간|동안))|${LENGTH})\\s*(?:간|동안)?(?![가-힣])`)) ??
      scanner.takeAfter(/\s*부터\s*(\d{1,2}일)(?!\s*(?:까지|[~-]))(?![가-힣])/, (m) => Number.parseInt(m[1] ?? "", 10) <= partsOf(start).day);

    return length === undefined ? { kind: "single", date: start } : { kind: "range", start, end: lastOf(start, length[1] ?? "") };
  }

  return undefined;
}

/** "크리스마스 전날", "다음 달 첫날 다음 날", "마지막 금요일에서 2일 뒤": a shift right after a date. */
function shiftedDate(scanner: Scanner, date: IsoDate): IsoDate {
  const neighbour = scanner.takeAfter(/\s*(?:의\s*)?(다음\s*날|이튿날|전날)(?![가-힣])/);

  if (neighbour !== undefined) {
    return shiftedDate(scanner, addDays(date, neighbour[1] === "전날" ? -1 : 1));
  }

  const offset = scanner.takeAfter(/\s*(?:에서|로부터)\s*(\d{1,3})\s*(일|주|개월|달)\s*(뒤|후|전)(?![가-힣])/);

  if (offset === undefined) {
    return date;
  }

  const sign = offset[3] === "전" ? -1 : 1;
  const n = sign * Number(offset[1]);

  return offset[2] === "일" ? addDays(date, n) : offset[2] === "주" ? addDays(date, n * 7) : addMonths(date, n);
}

/**
 * "A부터 B까지" with any two dates: 다음주 월요일부터 금요일까지, 내일부터 3일 뒤까지.
 * A time range ("3시부터 5시까지") is left alone.
 */
function takeDateRange(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  // The first may be a time span: "3시부터 5시까지 월요일부터 수요일까지".
  for (const match of scanner.rest.matchAll(/\s*부터\s*(.+?)\s*까지/g)) {
    const range = dateRangeAt(scanner, match, today, flags);

    if (range !== undefined) {
      return range;
    }
  }

  return undefined;
}

function dateRangeAt(scanner: Scanner, match: RegExpExecArray, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const leftText = scanner.rest.slice(0, match.index);
  const rightText = match[1] ?? "";

  // Let takeLunarDate parse lunar ranges ("음력 3월 5일부터 7일까지", "음력 2026년 1월 5일부터 2026년 3월 7일까지")
  // so the end date is read as lunar, not solar.
  if (/음력/.test(leftText) && new RegExp(`^\\s*(?:${YEAR_PREFIX})?(?:음력\\s*)?(?:${YEAR_PREFIX})?(?:\\d{1,2}\\s*월\\s*)?\\d{1,2}\\s*일\\s*$`).test(rightText)) {
    return undefined;
  }

  const left = new Scanner(leftText);
  const right = new Scanner(rightText);
  const startFlags: Flag[] = [];
  const start = takeDate(left, today, startFlags);
  const rightAnchored = anchoredToToday(rightText);
  const offsetFromStart = /(?:년|개월|달|주|일)\s*(?:뒤|후)(?![가-힣])/.test(rightText);

  // "3일 뒤까지" counts from the start; a bare end after a past start ("지난달 10일부터 20일까지") does too,
  // unless it names a day relative to today ("어제부터 오늘까지", "내후년 1월 10일까지", "지금부터 2주 뒤까지").
  const fromStart = start?.kind === "single" && !rightAnchored && (
    offsetFromStart ||
    dayNumber(start.date) < dayNumber(today)
  );

  const base = fromStart ? start.date : today;
  let end = start?.kind === "single" ? takeDate(right, base, []) : undefined;

  // "다음주 월요일부터 금요일까지": a bare end that falls before the start is the one after it; "작년 12월 30일부터
  // 1월 2일까지": an end read from today that lands over a year past the start is the one right after it too.
  if (
    start?.kind === "single" &&
    end?.kind === "single" &&
    !rightAnchored &&
    (dayNumber(end.date) < dayNumber(start.date) || dayNumber(end.date) - dayNumber(start.date) > 366)
  ) {
    right.rest = rightText;
    end = takeDate(right, start.date, []);
  }

  if (start?.kind !== "single" || end?.kind !== "single" || right.rest.trim() !== "" || dayNumber(end.date) < dayNumber(start.date)) {
    return undefined;
  }

  flags.push(...startFlags);
  scanner.rest = `${left.rest}${CUT}${scanner.rest.slice(match.index + match[0].length)}`;

  return { kind: "range", start: start.date, end: end.date };
}

/** A word ends here: end, space, punctuation, or a particle that itself ends. "내일신문", "오늘의집" do not. */
// Time words may follow with no space: "오늘저녁", "내일아침 9시", "내일3시".
const WORD_END = `(?=$|[\\s\\d,.!?~·()\\-]|${PERIOD}|(?:은|는|이|가|에|에는|에도|엔|까지|까지는|까진|부터|부터는|부턴|도|로|의|쯤|경|중|안에|날)(?=$|[\\s,.!?~]))`;

const RELATIVE_DAY = new Map([
  ["그그글피", 5], ["그글피", 4], ["글피", 3], ["내일모레", 2], ["낼모레", 2], ["모레", 2], ["명후일", 2], ["익익일", 2],
  ["내일", 1], ["명일", 1], ["익일", 1], ["오늘", 0], ["금일", 0],
  ["어제", -1], ["작일", -1], ["그저께", -2], ["그제", -2], ["그끄저께", -3], ["그그제", -3], ["그그그제", -4],
]);

/** Words → one regex group; a space in a word allows any spacing there ("다음 해", "다음해"). */
function alternation(words: string[]): string {
  return `(${words.map((word) => word.replace(/ /g, "\\s*")).join("|")})`;
}

/** Keyed by the words without spaces: lookups strip the matched text's spacing. */
function bySpacelessWord<T>(entries: [string, T][]): Map<string, T> {
  return new Map(entries.map(([word, value]) => [word.replace(/ /g, ""), value]));
}

// "낼" is left out: "보고서 낼 것" means "submit", not "tomorrow".
const YEAR_WORDS: [string, number][] = [
  ["올해", 0], ["금년", 0], ["내년", 1], ["명년", 1], ["다음 해", 1], ["내후년", 2], ["작년", -1], ["지난 해", -1], ["재작년", -2],
];

const YEAR_OFFSET = bySpacelessWord(YEAR_WORDS);

const YEAR_WORD = alternation(YEAR_WORDS.map(([word]) => word));

const YEAR_PREFIX = `(?:(?<!\\d)(\\d{4}|\\d{2})년\\s*|(?<![가-힣])${YEAR_WORD}\\s*)`;

function yearOffset(word: string | undefined): number {
  return YEAR_OFFSET.get((word ?? "").replace(/\s/g, "")) ?? 0;
}

/** Two-digit years: up to 20 years ahead are this century ("25년" = 2025), the rest the last ("99" = 1999). */
function fullYear(text: string, today: IsoDate): number {
  const year = Number(text);

  if (text.length === 4) {
    return year;
  }

  return year <= (partsOf(today).year % 100) + 20 ? 2000 + year : 1900 + year;
}

function explicitYear(yearNum: string | undefined, yearWord: string | undefined, today: IsoDate): number | undefined {
  return yearNum !== undefined
    ? fullYear(yearNum, today)
    : yearWord !== undefined
      ? partsOf(today).year + yearOffset(yearWord)
      : undefined;
}

// Longest first, so "내일모레" is not read as "내일".
const RELATIVE_WORD = `(${[...RELATIVE_DAY.keys()].toSorted((a, b) => b.length - a.length).join("|")})`;

function relativeDay(word: string | undefined, today: IsoDate): IsoDate {
  return addDays(today, RELATIVE_DAY.get(word ?? "") ?? 0);
}

/** Prefixes before "주" (다음주, 지지난주): weeks away. */
const WEEK_OFFSET = new Map([
  ["이번", 0], ["금", 0], ["오는", 0], ["다음", 1], ["담", 1], ["다담", 2], ["차", 1], ["내", 1], ["익", 1],
  ["다다음", 2], ["다음다음", 2], ["다다다음", 3], ["다다담", 3], ["저번", -1], ["지난", -1], ["지지난", -2], ["지지지난", -3],
  ["저저번", -2], ["저저저번", -3], ["전전", -2], ["전전전", -3],
]);

const WEEK_PREFIX = alternation([...WEEK_OFFSET.keys()]);

/** Weeks start on Monday, as Korean calendars and "다음주" usually mean. */
function mondayOf(date: IsoDate, weeksAhead: number): IsoDate {
  return addDays(date, -((weekdayOf(date) + 6) % 7) + weeksAhead * 7);
}

function weekOffset(prefix: string | undefined): number {
  return WEEK_OFFSET.get(prefix ?? "이번") ?? 0;
}

/**
 * Whether a day of this week that has passed means the next one: "이번 주 월요일" said on a Sunday (the week about to
 * start) and "오는 주 월요일". On other days "이번 주 월요일" is the Monday that was.
 */
function comesAgain(prefix: string | undefined, date: IsoDate, today: IsoDate): boolean {
  return weekOffset(prefix) === 0 && dayNumber(date) < dayNumber(today) && (weekdayOf(today) === 0 || prefix === "오는");
}

const NTH = "(첫|둘|두|셋|세|넷|네|다섯|마지막)\\s*(?:째|번\\s*째)?";

const NTH_VALUE = new Map([["첫", 1], ["둘", 2], ["두", 2], ["셋", 3], ["세", 3], ["넷", 4], ["네", 4], ["다섯", 5], ["마지막", -1]]);

const MONTH_WORDS: [string, number][] = [
  ["이번 달", 0], ["이달", 0], ["당월", 0], ["다음 달", 1], ["다음 월", 1], ["담 달", 1], ["익월", 1],
  ["다다음 달", 2], ["다음다음 달", 2], ["저번 달", -1], ["지난 달", -1], ["지지난 달", -2], ["저저번 달", -2],
];

const MONTH_OFFSET = bySpacelessWord(MONTH_WORDS);

const MONTH_PREFIX = alternation(MONTH_WORDS.map(([word]) => word));

const DATE_RULES: DateRule[] = [
  takeWritten,
  takeWeeksAheadWeekday,
  takeOffset,
  takeRelativeRange,
  // Before solar month/day ranges and singles: "음력 3월 5일~7일" and "음력 3월 5일" must not read as solar 3/5.
  takeLunarDate,
  takeMonthDayRange,
  takeDayRange,
  takePast,
  // An explicit date wins over a holiday name, which then stays in the title: "12월 25일 크리스마스 파티".
  takeMonthDay,
  takeHoliday,
  takeDDay,
  takeSameTime,
  takeYearPart,
  takeMonthWeekend,
  takeMonthPart,
  takeRelativeWord,
  takeWeekPart,
  takeWeekRun,
  takeWeekday,
  takeWholeWeek,
  takeDeadline,
  takeDayOfMonth,
];

/** 2026-10-01, 2026.10.1, 2026/10/01, 20261101, 25.07.15, 10/1. */
function takeWritten(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | null | undefined {
  const full = scanner.take(
    /(?<![\d./-])(\d{4})\s?[-./]\s?(\d{1,2})\s?[-./]\s?(\d{1,2})\.?(?![\d/-])|(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/,
    (m) => validYearMonthDay(m[1] ?? m[4], m[2] ?? m[5], m[3] ?? m[6]),
  );

  if (full !== undefined) {
    return { kind: "single", date: makeDate(Number(full[1] ?? full[4]), Number(full[2] ?? full[5]), Number(full[3] ?? full[6])) };
  }

  const short = scanner.take(/(?<![\d.])(\d{2})\.(\d{1,2})\.(\d{1,2})(?![\d.])/, (m) => validYearMonthDay(String(fullYear(m[1] ?? "", today)), m[2], m[3]));

  if (short !== undefined) {
    return { kind: "single", date: makeDate(fullYear(short[1] ?? "", today), Number(short[2]), Number(short[3])) };
  }

  // 12/30~1/2, 12/30-1/2, 10/28~30: as for 10월 28일~30일, a bare end day must exist in its target month (no 2/29 in non-leap years).
  let parsedRange: MonthDayRange | undefined;
  let impossibleRange = false;

  const range = scanner.take(
    new RegExp(`(?<![\\d/])(\\d{1,2})/(\\d{1,2})\\s*[~-]\\s*(?:(\\d{1,2})/)?(\\d{1,2})(?![\\d/])${WORD_END}`),
    (m) => {
      if (!validMonthDay(m[1], m[2]) || !validMonthDay(m[3] ?? m[1], m[4])) {
        return false;
      }

      const start = upcoming(Number(m[1]), Number(m[2]), today);
      const end = resolveRangeEnd(start.date, m[3], Number(m[4]));

      if (end === undefined) {
        impossibleRange = true;

        return false;
      }

      parsedRange = { start: start.date, end, rolled: start.rolled };

      return true;
    },
  );

  if (range !== undefined && parsedRange !== undefined) {
    // "1/2 진행상황" in October may be a fraction or a count, not next January.
    if (parsedRange.rolled) {
      flags.push("checkDate");
    }

    return { kind: "range", start: parsedRange.start, end: parsedRange.end };
  }

  if (impossibleRange) {
    flags.push("checkDate");

    return null;
  }

  const slash = scanner.take(new RegExp(`(?<![\\d/])(\\d{1,2})/(\\d{1,2})(?![\\d/])${WORD_END}`), (m) => validMonthDay(m[1], m[2]));

  if (slash === undefined) {
    return undefined;
  }

  const resolved = upcoming(Number(slash[1]), Number(slash[2]), today);

  if (resolved.rolled) {
    flags.push("checkDate");
  }

  return { kind: "single", date: resolved.date };
}

function validYearMonthDay(yearText: string | undefined, monthText: string | undefined, dayText: string | undefined): boolean {
  return validMonthDay(monthText, dayText) && Number(dayText) <= daysInMonth(Number(yearText), Number(monthText));
}

/** 3주 뒤 금요일, 2주 후에 월요일, 오늘부터 3주 뒤 금요일: that weekday in the week N weeks away, as "다음주 금요일" is in the next one. */
function takeWeeksAheadWeekday(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(/(?:(?<![가-힣])(?:오늘|지금)\s*(?:으로|로)?\s*부터\s*|(?<![\d가-힣]))(\d{1,2})\s*주\s*(?:뒤|후)(?:에)?\s*([일월화수목금토])(?:요일|욜)/);
  const weekday = WEEKDAY_BY_CHAR.get(match?.[2] ?? "");

  if (match === undefined || weekday === undefined) {
    return undefined;
  }

  return { kind: "single", date: addDays(mondayOf(today, Number(match[1])), (weekday + 6) % 7) };
}

/** 3일 뒤, 2주 3일 후, 1년 2개월 뒤, 하루 전, 3일 안에 (number words were turned into digits first); 2~3일 뒤 as the later one. */
function takeOffset(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  // "하루 전날" is "the day before", not an offset from today.
  // Not "10월 9일 전" (a date) nor "…에서 2일 뒤" (a shift of another date).
  // "N일 전" alone is not counted back from today: "회의 3일 전", "7일 전 알림" mean before some event.
  const match = scanner.take(
    new RegExp(
      `(?:((?:오늘|지금)\\s*(?:으로|로)?\\s*부터)\\s*|(?<!월\\s*|\\d|(?<!:\\d)\\d\\s+|(?:에서|로부터)\\s*))(\\d{1,2}\\s*[~-]\\s*)?((?:\\d{1,3}\\s*(?:년|개월|달|주|일)\\s*)+)(뒤|후|전|있다가|${WITHIN})(?:(?![가-힣])|(?=에|까지|부터|쯤|엔|${PERIOD}|정오|자정))`,
    ),
    (m) => m[4] !== "전" || m[1] !== undefined,
  );

  if (match === undefined) {
    return undefined;
  }

  if (match[2] !== undefined) {
    flags.push("checkDate");
  }

  const sign = match[4] === "전" ? -1 : 1;
  let months = 0;
  let days = 0;

  for (const [, count = "0", unit = ""] of (match[3] ?? "").matchAll(/(\d{1,3})\s*(년|개월|달|주|일)/g)) {
    const n = Number(count);

    months += unit === "년" ? n * 12 : unit === "개월" || unit === "달" ? n : 0;
    days += unit === "주" ? n * 7 : unit === "일" ? n : 0;
  }

  return { kind: "single", date: addDays(addMonths(today, sign * months), sign * days) };
}

/** 내일부터 모레까지. */
function takeRelativeRange(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(
    new RegExp(`(?<![가-힣])${RELATIVE_WORD}\\s*(?:부터|~|-)\\s*${RELATIVE_WORD}(?:\\s*까지)?`),
    (m) => dayNumber(relativeDay(m[1], today)) <= dayNumber(relativeDay(m[2], today)),
  );

  return match === undefined ? undefined : { kind: "range", start: relativeDay(match[1], today), end: relativeDay(match[2], today) };
}

type MonthDayRange = { start: IsoDate; end: IsoDate; rolled: boolean };

/** Resolves a range's end day/month right after `start`; undefined if that date does not exist in its target month/year. */
function resolveRangeEnd(start: IsoDate, endMonthText: string | undefined, endDay: number): IsoDate | undefined {
  const { year, month, day } = partsOf(start);

  if (endMonthText === undefined) {
    const target = endDay >= day ? { year, month } : partsOf(addMonths(makeDate(year, month, 1), 1));

    return endDay <= daysInMonth(target.year, target.month) ? makeDate(target.year, target.month, endDay) : undefined;
  }

  const endMonth = Number(endMonthText);
  const endYear = endMonth > month || (endMonth === month && endDay >= day) ? year : year + 1;

  return endDay <= daysInMonth(endYear, endMonth) ? makeDate(endYear, endMonth, endDay) : undefined;
}

/** 10월 7일부터 9일까지, 10월 7일 ~ 10월 9일, 2027년 11월 10일~15일. */
function takeMonthDayRange(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | null | undefined {
  let parsed: MonthDayRange | undefined;
  let impossibleRange = false;

  const range = scanner.take(
    // Not "10월 20일부터 3일간": that end is a length (see takeDate).
    new RegExp(
      `(?<!음력\\s*)(?:${YEAR_PREFIX})?(\\d{1,2})\\s*월\\s*(\\d{1,2})\\s*(?:일\\s*(?:부터|~|-)|[~-])\\s*(?:(?:${YEAR_PREFIX})?(\\d{1,2})\\s*월\\s*)?(\\d{1,2})\\s*일(?!\\s*(?:간|동안))(?:\\s*까지)?`,
    ),
    (m) => {
      const startYear = explicitYear(m[1], m[2], today);
      const endYear = explicitYear(m[5], m[6], today);
      const endMonthText = m[7];
      const endMonth = endMonthText ?? m[3];

      if (!validMonthDay(m[3], m[4]) || !validMonthDay(endMonth, m[8])) {
        return false;
      }

      if (
        (startYear !== undefined && Number(m[4]) > daysInMonth(startYear, Number(m[3]))) ||
        (endYear !== undefined && Number(m[8]) > daysInMonth(endYear, Number(endMonth)))
      ) {
        impossibleRange = true;

        return false;
      }

      const start = startYear === undefined
        ? upcoming(Number(m[3]), Number(m[4]), today)
        : { date: makeDate(startYear, Number(m[3]), Number(m[4])), rolled: false };

      const end = endYear !== undefined
        ? makeDate(endYear, Number(endMonth), Number(m[8]))
        : endMonthText === undefined && isLength(m[0], Number(m[4]), Number(m[8]))
          ? addDays(start.date, Number(m[8]) - 1)
          : resolveRangeEnd(start.date, endMonthText, Number(m[8]));

      if (end === undefined) {
        impossibleRange = true;

        return false;
      }

      if (dayNumber(end) < dayNumber(start.date)) {
        return false;
      }

      parsed = { start: start.date, end, rolled: start.rolled };

      return true;
    },
  );

  if (range === undefined || parsed === undefined) {
    if (impossibleRange) {
      flags.push("checkDate");

      return null;
    }

    return undefined;
  }

  if (parsed.rolled) {
    flags.push("rolledToNextYear");
  }

  return { kind: "range", start: parsed.start, end: parsed.end };
}

/** 25일부터 3일까지, 28~30일: the end is the first such day on or after the start. */
function takeDayRange(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const full = scanner.take(/(?<!\d|월\s*)(\d{1,2})일\s*(?:부터|~|-)\s*(\d{1,2})일(?!\s*(?:간|동안))(?:\s*까지)?/, (m) => validMonthDay("1", m[1]) && validMonthDay("1", m[2]));

  const match = full ?? scanner.take(
    new RegExp(`(?<![\\d./:~-]|월\\s*)(\\d{1,2})\\s*[~-]\\s*(\\d{1,2})일${WORD_END}(?!\\s*(?:${DURATION_NOUN}|걸|정도|만에))(?:\\s*(?:까지|사이에?))?`),
    (m) => validMonthDay("1", m[1]) && validMonthDay("1", m[2]) && Number(m[1]) < Number(m[2]),
  );

  if (match === undefined) {
    return undefined;
  }

  // "2~3일 여행" may as well be two or three days long.
  if (full === undefined && Number(match[2]) <= 5) {
    flags.push("checkDate");
  }

  const start = upcomingDay(Number(match[1]), today);

  return { kind: "range", start, end: isLength(match[0], Number(match[1]), Number(match[2])) ? addDays(start, Number(match[2]) - 1) : upcomingDay(Number(match[2]), start) };
}

/** "20일부터 5일 휴가" is five days; "20일부터 5일까지", "28일~3일" and "20일부터 25일" end on that day. */
function isLength(text: string, startDay: number, endDay: number): boolean {
  return endDay < startDay && text.includes("부터") && !text.includes("까지");
}

/** 지난 15일, 지난 5월 3일, 지난 크리스마스: the latest one before today. "지난 3일간" is a length and is left alone. */
function takePast(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  let monthDayDate: IsoDate | undefined;

  const monthDay = scanner.take(
    /(?<![가-힣])(?:지난|저번)\s*(\d{1,2})\s*월(?:달)?\s*(\d{1,2})\s*일(?:\s*\([일월화수목금토]\)|\s+[일월화수목금토]요일)?/,
    (m) => {
      if (!validMonthDay(m[1], m[2])) {
        return false;
      }

      monthDayDate = latestPastMonthDay(Number(m[1]), Number(m[2]), today);

      return monthDayDate !== undefined;
    },
  );

  if (monthDay !== undefined && monthDayDate !== undefined) {
    return { kind: "single", date: monthDayDate };
  }

  let bareDayDate: IsoDate | undefined;

  const bareDay = scanner.take(
    new RegExp(`(?<![가-힣])(?:지난|저번)\\s*(\\d{1,2})\\s*일(?:\\([일월화수목금토]\\))?${WORD_END}(?!\\s*(?:\\d+\\s*(?![시:분])[가-힣]|${DURATION_NOUN}))`),
    (m) => {
      if (!validMonthDay("1", m[1])) {
        return false;
      }

      bareDayDate = latestPastDay(Number(m[1]), today);

      return bareDayDate !== undefined;
    },
  );

  if (bareDay !== undefined && bareDayDate !== undefined) {
    return { kind: "single", date: bareDayDate };
  }

  let holidayResult: ParsedDate | undefined;

  const holidayMatch = scanner.take(
    new RegExp(`(?<![가-힣])(?:지난|저번)\\s*(?:${HOLIDAY_NAME}|(설))(\\s*연휴)?${WORD_END}(?!\\s*(?:선물|준비|용품|음식|장보기|특가|세일|할인))`),
    (m) => {
      if (m[2] !== undefined && m[3] === undefined) {
        return false;
      }

      const info = HOLIDAYS.get((m[1] ?? m[2] ?? "").replace(/\s/g, ""));

      if (info === undefined) {
        return false;
      }

      const [month, day, lunar] = info;
      const date = latestPastHoliday(month, day, lunar, today);

      if (date === undefined) {
        return false;
      }

      holidayResult = m[3] === undefined ? { kind: "single", date } : { kind: "range", start: addDays(date, -1), end: addDays(date, 1) };

      return true;
    },
  );

  return holidayMatch === undefined ? undefined : holidayResult;
}

/** Latest date strictly before `today` whose day of month is `day`. */
function latestPastDay(day: number, today: IsoDate): IsoDate | undefined {
  const { year, month } = partsOf(today);

  for (let back = 0; back < 12; back++) {
    const first = addMonths(makeDate(year, month, 1), -back);
    const { year: y, month: m } = partsOf(first);

    if (day <= daysInMonth(y, m) && dayNumber(makeDate(y, m, day)) < dayNumber(today)) {
      return makeDate(y, m, day);
    }
  }

  return undefined;
}

/** Latest date strictly before `today` with `month`/`day` (2/29 steps back to a leap year). */
function latestPastMonthDay(month: number, day: number, today: IsoDate): IsoDate | undefined {
  const { year } = partsOf(today);

  for (let prev = year; prev > year - 8; prev--) {
    if (day <= daysInMonth(prev, month) && dayNumber(makeDate(prev, month, day)) < dayNumber(today)) {
      return makeDate(prev, month, day);
    }
  }

  return undefined;
}

/** Latest holiday occurrence strictly before `today`. */
function latestPastHoliday(month: number, day: number, lunar: boolean, today: IsoDate): IsoDate | undefined {
  const { year } = partsOf(today);

  for (let prev = year; prev >= year - 2; prev--) {
    const date = holidayIn(prev, month, day, lunar);

    if (date !== undefined && dayNumber(date) < dayNumber(today)) {
      return date;
    }
  }

  return undefined;
}

/** Solar holidays by month/day; lunar ones (marked) by lunar month/day. */
const HOLIDAY_DATES: [string, [month: number, day: number, lunar: boolean]][] = [
  ["크리스마스 이브", [12, 24, false]], ["크리스마스", [12, 25, false]], ["성탄절", [12, 25, false]], ["신정", [1, 1, false]], ["새해 첫날", [1, 1, false]],
  ["삼일절", [3, 1, false]], ["어린이날", [5, 5, false]], ["현충일", [6, 6, false]], ["제헌절", [7, 17, false]],
  ["광복절", [8, 15, false]], ["개천절", [10, 3, false]], ["한글날", [10, 9, false]],
  ["설날", [1, 1, true]], ["설", [1, 1, true]], ["구정", [1, 1, true]], ["추석", [8, 15, true]],
  ["부처님 오신 날", [4, 8, true]], ["석가탄신일", [4, 8, true]],
  ["발렌타인데이", [2, 14, false]], ["밸런타인데이", [2, 14, false]], ["화이트데이", [3, 14, false]], ["근로자의 날", [5, 1, false]], ["노동절", [5, 1, false]],
  ["어버이날", [5, 8, false]], ["스승의 날", [5, 15, false]], ["할로윈", [10, 31, false]], ["핼러윈", [10, 31, false]], ["빼빼로데이", [11, 11, false]],
];

const HOLIDAYS = bySpacelessWord(HOLIDAY_DATES);

// Bare "설" has its own branch (only with 연휴).
const HOLIDAY_NAME = alternation(HOLIDAY_DATES.flatMap(([name]) => (name === "설" ? [] : [name])));

const ANCHORED_TO_TODAY = new RegExp(
  `(?<![가-힣])(?:지금${WORD_END}|${RELATIVE_WORD}${WORD_END}|${YEAR_WORD}|올\\s*(?=${HOLIDAY_NAME})|${MONTH_PREFIX}|${WEEK_PREFIX}\\s*주|(?:다음|다가오는|오는|지난|저번)\\s+)`,
);

function anchoredToToday(text: string): boolean {
  return ANCHORED_TO_TODAY.test(text);
}

/**
 * Holiday names; "연휴" spans the day before to the day after. Bare "설" only with 연휴 ("설명" is not a holiday).
 * A year word fixes the year ("올해 추석" even if it has passed); otherwise the next one to come.
 */
function takeHoliday(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(
    new RegExp(`(?<![가-힣])(?:(올해|올|금년|내년|명년|내후년|작년|재작년)\\s*)?(?:${HOLIDAY_NAME}|(설))(\\s*연휴)?${WORD_END}(?!\\s*(?:선물|준비|용품|음식|장보기|특가|세일|할인))`),
    (m) => m[3] === undefined || m[4] !== undefined,
  );

  const holiday = HOLIDAYS.get((match?.[2] ?? match?.[3] ?? "").replace(/\s/g, ""));

  if (match === undefined || holiday === undefined) {
    return undefined;
  }

  const [month, day, lunar] = holiday;
  const holidayDays = match[4] === undefined ? 0 : 1;
  const yearWord = match[1] === "올" ? "올해" : match[1];
  const fixedYear = yearWord === undefined ? undefined : partsOf(today).year + (YEAR_OFFSET.get(yearWord) ?? 0);

  if (fixedYear !== undefined) {
    const date = holidayIn(fixedYear, month, day, lunar);

    return date === undefined ? undefined : holidayDays === 0 ? { kind: "single", date } : { kind: "range", start: addDays(date, -1), end: addDays(date, 1) };
  }

  for (let year = partsOf(today).year; year <= partsOf(today).year + 1; year++) {
    const date = holidayIn(year, month, day, lunar);

    if (date !== undefined && dayNumber(addDays(date, holidayDays)) >= dayNumber(today)) {
      return holidayDays === 0 ? { kind: "single", date } : { kind: "range", start: addDays(date, -1), end: addDays(date, 1) };
    }
  }

  return undefined;
}

/**
 * "시험 D-3": three days from today. To be checked: the count may be a label written on another day,
 * and next to "10분 뒤" (from now) it is one.
 */
function takeDDay(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const match = scanner.take(new RegExp(`(?<![A-Za-z\\d가-힣])[Dd]-(\\d{1,3})(?![\\d-])${WORD_END}(?!.*\\d\\s*(?:분|시간)\\s*(?:뒤|후))`));

  if (match === undefined) {
    return undefined;
  }

  flags.push("checkDate");

  return { kind: "single", date: addDays(today, Number(match[1])) };
}

function holidayIn(year: number, month: number, day: number, lunar: boolean): IsoDate | undefined {
  if (!lunar) {
    return makeDate(year, month, day);
  }

  try {
    return lunarToSolar(year, month, day, false);
  } catch {
    // Outside the lunar table: no date rather than a wrong one.
    return undefined;
  }
}

function validLunarMonthDay(month: string | undefined, day: string | undefined): boolean {
  return Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 30;
}

const LUNAR_DATE = new RegExp(
  `(?:${YEAR_PREFIX})?음력\\s*(?:${YEAR_PREFIX})?(\\d{1,2})\\s*월\\s*(\\d{1,2})\\s*일(?:\\s*(?:부터|~|-)\\s*(?:${YEAR_PREFIX})?(?:음력\\s*)?(?:${YEAR_PREFIX})?(?:(\\d{1,2})\\s*월\\s*)?(\\d{1,2})\\s*일(?!\\s*(?:간|동안))(?:\\s*까지)?)?`,
);

/**
 * 음력 3월 5일, 음력 3월 5일~7일, 내년 음력 3월 5일, 음력 2027년 3월 5일: without a year, the next time that lunar
 * date comes round. An impossible lunar date ("음력 3월 31일") or one outside the 2020-2050 table returns `null` without
 * cutting the text so solar rules never misread it.
 */
function takeLunarDate(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | null | undefined {
  const match = LUNAR_DATE.exec(scanner.rest);

  if (match === null) {
    return undefined;
  }

  const monthText = match[5];
  const dayText = match[6];
  const endMonthText = match[11];
  const endDayText = match[12];

  if (!validLunarMonthDay(monthText, dayText) || (endDayText !== undefined && !validLunarMonthDay(endMonthText ?? monthText, endDayText))) {
    flags.push("checkDate");

    return null;
  }

  const startMonth = Number(monthText);
  const startDay = Number(dayText);
  const year = explicitYear(match[1] ?? match[3], match[2] ?? match[4], today);
  const startDate = year === undefined ? nextLunarDate(startMonth, startDay, today) : lunarOnYear(year, startMonth, startDay);

  if (startDate === undefined) {
    flags.push("checkDate");

    return null;
  }

  if (endDayText === undefined) {
    scanner.cut(match.index, match[0].length);

    return { kind: "single", date: startDate };
  }

  const endYear = explicitYear(match[7] ?? match[9], match[8] ?? match[10], today);
  const endDay = Number(endDayText);
  const endMonth = endMonthText !== undefined ? Number(endMonthText) : endDay < startDay ? (startMonth % 12) + 1 : startMonth;
  const endDate = endYear === undefined ? nextLunarDate(endMonth, endDay, startDate) : lunarOnYear(endYear, endMonth, endDay);

  if (endDate === undefined || dayNumber(endDate) < dayNumber(startDate)) {
    flags.push("checkDate");

    return null;
  }

  scanner.cut(match.index, match[0].length);

  return { kind: "range", start: startDate, end: endDate };
}

function takeMonthDay(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const yearOf = (m: RegExpExecArray) => (m[1] === undefined ? m[2] === undefined ? undefined : partsOf(today).year + yearOffset(m[2]) : fullYear(m[1], today));

  const monthDay = scanner.take(
    // A weekday right after the date ("10월 25일 일요일", "25일(일)") belongs to it.
    /(?:(?<!\d)(\d{4}|\d{2})년\s*|(올해|금년|내년|명년|내후년|작년|재작년)\s*)?(\d{1,2})\s*월(?:달)?\s*(\d{1,2})\s*일(?:\s*\([일월화수목금토]\)|\s+[일월화수목금토]요일)?/,
    (m) => {
      const year = yearOf(m);

      return validMonthDay(m[3], m[4]) && (year === undefined || Number(m[4]) <= daysInMonth(year, Number(m[3])));
    },
  );

  if (monthDay !== undefined) {
    const month = Number(monthDay[3]);
    const day = Number(monthDay[4]);
    const year = yearOf(monthDay);

    if (year !== undefined) {
      return { kind: "single", date: makeDate(year, month, day) };
    }

    const resolved = upcoming(month, day, today);

    if (resolved.rolled) {
      flags.push("rolledToNextYear");
    }

    return { kind: "single", date: resolved.date };
  }

  return undefined;
}

/** 다음 주 이맘때, 지난달 이맘때, 내년 이맘때: the same day a week, month or year away. */
function takeSameTime(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(new RegExp(`(?<![가-힣])(?:${WEEK_PREFIX}\\s*주|${MONTH_PREFIX}|${YEAR_WORD})\\s*이맘때`));

  if (match === undefined) {
    return undefined;
  }

  const [, week, month, year] = match;

  if (week !== undefined) {
    return { kind: "single", date: addDays(today, weekOffset(week) * 7) };
  }

  const months = month === undefined ? yearOffset(year) * 12 : MONTH_OFFSET.get(month.replace(/\s/g, "")) ?? 0;

  return { kind: "single", date: addMonths(today, months) };
}

/** 내년 마지막 금요일, 올해 첫 월요일, 작년 마지막 날, 다음 해 첫날: January for "first", December for "last". */
function takeYearPart(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  let resolved: IsoDate | undefined;

  const match = scanner.take(
    new RegExp(`(?<![가-힣])${YEAR_WORD}\\s*(?:의\\s*)?(?:(첫\\s*날)|(마지막\\s*날)|${NTH}\\s*(주\\s*)?(?:의\\s*)?([일월화수목금토])요일)`),
    (m) => {
      const [, word, first, last, nth, row, weekday] = m;
      const fromEnd = last !== undefined || nth === "마지막";

      // Only first or last: "올해 다섯째 금요일" has no clear meaning.
      if (nth !== undefined && nth !== "첫" && nth !== "마지막") {
        return false;
      }

      resolved = dayIn(partsOf(today).year + yearOffset(word), fromEnd ? 12 : 1, { first, last, nth, row, weekday });

      return resolved !== undefined;
    },
  );

  return match === undefined || resolved === undefined ? undefined : { kind: "single", date: resolved };
}

/**
 * Parts of a month: 다음달 15일, 이번 달 말일, 다음 달 첫날, 다음 달 셋째 토요일 (nth weekday),
 * 다음달 첫째주 금요일 (calendar row), 2월 말일, and bare 말일 / 둘째주 금요일 for this month.
 * 말 right after 달 or 월 is the last day too, flagged: 이달 말, 다음 달 말, 12월 말, 월말 are the end of the month, not
 * one set day as 말일 is. Elsewhere ("말 타기", "주말") 말 is no date.
 */
function takeMonthPart(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const pattern = new RegExp(
    `(?:${MONTH_PREFIX}|(?:(?<!\\d)(\\d{4}|\\d{2})년|(?<![가-힣])${YEAR_WORD})\\s*(\\d{1,2})월|(?<![\\d가-힣]|[년해]\\s*)(\\d{1,2})월)?\\s*(?:의\\s*)?` +
      `(?:(\\d{1,2})일|(말일|마지막\\s*날|(?<![\\d가-힣])월\\s*말${WORD_END}|(?<=[달월]\\s*)말${WORD_END})|(첫\\s*날)|${NTH}\\s*(주\\s*)?(?:의\\s*)?([일월화수목금토])요일|([일월화수목금토])요일)`,
  );

  let resolved: IsoDate | undefined;
  let vague = false;

  const match = scanner.take(pattern, (m) => {
    const [, prefix, yearNum, yearWord, yearMonth, explicit, day, last, first, nth, row, nthDay, bareDay] = m;
    const hasMonth = prefix !== undefined || yearMonth !== undefined || explicit !== undefined;

    // Bare "15일", bare weekdays, and bare "말" after an unread month ("3개월 말") belong elsewhere; bare 말일 / 월말 / 둘째주 금요일 count.
    // Bare "마지막 금요일" is this month's last Friday; bare "첫 월요일" is too vague to guess.
    if (
      !hasMonth &&
      (day !== undefined || first !== undefined || bareDay !== undefined || last === "말" || (nth !== undefined && row === undefined && nth !== "마지막"))
    ) {
      return false;
    }

    const spec = { day, last, first, nth, row, weekday: nthDay ?? bareDay };
    const year = yearNum !== undefined ? fullYear(yearNum, today) : partsOf(today).year + yearOffset(yearWord);

    resolved = yearMonth === undefined
      ? monthPart(today, prefix, explicit, spec)
      : validMonthDay(yearMonth, "1") ? dayIn(year, Number(yearMonth), spec) : undefined;
    vague = last?.endsWith("말") === true;

    return resolved !== undefined;
  });

  if (match === undefined || resolved === undefined) {
    return undefined;
  }

  if (vague) {
    flags.push("checkDate");
  }

  return { kind: "single", date: resolved };
}

/** 다음 달 셋째 주말, 1월 둘째 주 주말, 마지막 주말: the weekend of that month's nth Saturday. "두 주말" is a count. */
function takeMonthWeekend(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | null | undefined {
  let saturday: IsoDate | undefined;
  let missing = false;

  scanner.take(
    new RegExp(`(?:${MONTH_PREFIX}\\s*|${YEAR_PREFIX}?(?<!\\d)(\\d{1,2})월\\s*|(?<![가-힣]))(?:(첫|마지막)\\s*(?:째|번\\s*째)?|(둘|두|셋|세|넷|네|다섯)\\s*(?:째|번\\s*째))\\s*(?:주\\s*)?주말${WORD_END}`),
    ([, prefix, yearNum, yearWord, month, edge, nth]) => {
      const spec = { nth: edge ?? nth, weekday: "토" };
      const year = explicitYear(yearNum, yearWord, today);

      saturday = year === undefined || month === undefined ? monthPart(today, prefix, month, spec) : validMonthDay(month, "1") ? dayIn(year, Number(month), spec) : undefined;
      missing = saturday === undefined;

      return !missing;
    },
  );

  // A fifth weekend the month does not have: the "주말" in it must not be read as the coming one.
  if (missing) {
    flags.push("checkDate");

    return null;
  }

  return saturday === undefined ? undefined : { kind: "range", start: saturday, end: addDays(saturday, 1) };
}

type MonthPartSpec = Partial<Record<"day" | "last" | "first" | "nth" | "row" | "weekday", string | undefined>>;

function monthPart(today: IsoDate, prefix: string | undefined, explicit: string | undefined, spec: MonthPartSpec): IsoDate | undefined {
  const { year, month } = partsOf(today);

  if (explicit !== undefined) {
    const target = Number(explicit);

    if (target < 1 || target > 12) {
      return undefined;
    }

    // An explicit month is the next one to come: 2월 말일 in October is next February's.
    const thisYear = dayIn(year, target, spec);

    return thisYear !== undefined && dayNumber(thisYear) >= dayNumber(today) ? thisYear : dayIn(year + 1, target, spec);
  }

  const offset = prefix === undefined ? 0 : MONTH_OFFSET.get(prefix.replace(/\s/g, "")) ?? 0;
  const first = addMonths(makeDate(year, month, 1), offset);
  const inMonth = dayIn(partsOf(first).year, partsOf(first).month, spec);

  // Bare 말일 / 둘째주 금요일: this month's, or next month's once it has passed.
  if (prefix === undefined && inMonth !== undefined && dayNumber(inMonth) < dayNumber(today)) {
    const next = addMonths(first, 1);

    return dayIn(partsOf(next).year, partsOf(next).month, spec);
  }

  return inMonth;
}

function dayIn(year: number, month: number, spec: MonthPartSpec): IsoDate | undefined {
  const length = daysInMonth(year, month);
  const weekday = WEEKDAY_BY_CHAR.get(spec.weekday ?? "");
  const nth = NTH_VALUE.get(spec.nth ?? "") ?? 1;

  if (spec.day !== undefined) {
    const day = Number(spec.day);

    return day >= 1 && day <= length ? makeDate(year, month, day) : undefined;
  }

  if (spec.last !== undefined) {
    return makeDate(year, month, length);
  }

  if (spec.first !== undefined) {
    return makeDate(year, month, 1);
  }

  if (weekday === undefined) {
    return undefined;
  }

  // "첫째 주 금요일" is read like "첫째 금요일" (the nth such weekday), as people use it for closing days and as
  // 매월 첫째 주 월요일 already does; calendar rows put dates in the neighbouring month.
  const firstDay = makeDate(year, month, 1);
  const firstMatch = addDays(firstDay, (weekday - weekdayOf(firstDay) + 7) % 7);
  const lastDay = makeDate(year, month, length);
  const date = nth === -1 ? addDays(lastDay, -((weekdayOf(lastDay) - weekday + 7) % 7)) : addDays(firstMatch, (nth - 1) * 7);

  return partsOf(date).month === month ? date : undefined;
}

/** With several day words, a coming day beats a past one: "어제 주문한 택배 오늘 도착" is about today. */
function takeRelativeWord(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const matches = [...scanner.rest.matchAll(new RegExp(`(?<![가-힣])${RELATIVE_WORD}${WORD_END}`, "g"))];
  const match = matches.find((m) => (RELATIVE_DAY.get(m[1] ?? "") ?? 0) >= 0) ?? matches[0];

  if (match === undefined) {
    return undefined;
  }

  scanner.cut(match.index, match[0].length);

  return { kind: "single", date: relativeDay(match[1], today) };
}

/** 이번 주말, 다음주 평일, 다음주초; bare 주말 / 주중 / 주초 mean the next one to come. */
function takeWeekPart(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(
    new RegExp(`(?<![가-힣])(?:${WEEK_PREFIX}\\s*주?\\s*)?주\\s*(말|중|초)${WORD_END}|(?<![가-힣])${WEEK_PREFIX}\\s*주\\s*(평일)${WORD_END}`),
  );

  if (match === undefined) {
    return undefined;
  }

  const prefix = match[1] ?? match[3];
  const part = match[2] ?? "중";
  const [from, to] = part === "말" ? [5, 6] : part === "초" ? [0, 1] : [0, 4];
  const monday = mondayOf(today, weekOffset(prefix));
  const passed = prefix === undefined && dayNumber(addDays(monday, to)) < dayNumber(today);
  const start = addDays(monday, from + (passed ? 7 : 0));

  return { kind: "range", start, end: addDays(start, to - from) };
}

/** 다음주 수목, 이번 주 금토일: those days of that week. "다음주 화목" is no range: the week, to be checked. */
function takeWeekRun(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const pattern = new RegExp(`(?<![가-힣])${WEEK_PREFIX}\\s*주\\s*(${WEEKDAY_RUN})${WORD_END}`);
  const match = scanner.take(pattern, (m) => consecutive(m[2] ?? ""));

  if (match === undefined) {
    if (pattern.test(scanner.rest)) {
      flags.push("checkDate");
    }

    return undefined;
  }

  const days = weekdaysIn(match[2] ?? "");
  const monday = mondayOf(today, weekOffset(match[1]));
  const start = addDays(monday, ((days[0] ?? 0) + 6) % 7);
  const end = addDays(start, days.length - 1);

  return comesAgain(match[1], end, today)
    ? { kind: "range", start: addDays(start, 7), end: addDays(end, 7) }
    : { kind: "range", start, end };
}

/** 금요일, 다음주 화요일, 지난주 금요일, 차주 화요일, 목욜. */
function takeWeekday(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  // A bare weekday right after an unknown "…주" / "…째" ("그다음 주 토요일", "올해 다섯째 금요일") is not guessed.
  const match = scanner.take(
    new RegExp(`(?:(?<![가-힣])${WEEK_PREFIX}\\s*주\\s*|(?<![가-힣])(차|내|익)주\\s*|(?<![가-힣])(지난|저번)\\s+|(?<![가-힣])(?:다음|다가오는|오는)\\s+|(?<![주째]\\s*))([일월화수목금토])(?:요일|욜)`),
  );

  const weekday = WEEKDAY_BY_CHAR.get(match?.[4] ?? "");

  if (match === undefined || weekday === undefined) {
    return undefined;
  }

  // 지난 금요일: the most recent one before today.
  if (match[3] !== undefined) {
    return { kind: "single", date: addDays(today, -((weekdayOf(today) - weekday + 6) % 7) - 1) };
  }

  const prefix = match[1] ?? match[2];

  if (prefix === undefined) {
    // Said on a Monday, "월요일" means next Monday; today would be "오늘".
    return { kind: "single", date: addDays(today, ((weekday - weekdayOf(today) + 6) % 7) + 1) };
  }

  const date = addDays(mondayOf(today, weekOffset(prefix)), (weekday + 6) % 7);

  return { kind: "single", date: comesAgain(prefix, date, today) ? addDays(date, 7) : date };
}

/**
 * 다음주, 이번 주에, 지난주: the whole Monday-Sunday week. "다음주까지" is a deadline (its Sunday), "다음주부터" a start
 * (its Monday). "금주" alone is left out: it also means not drinking.
 */
function takeWholeWeek(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  const match = scanner.take(
    new RegExp(`(?<![가-힣])(?:(이번|다음|다다음|다음다음|다다다음|다다담|저번|지난|지지난|지지지난|저저번|저저저번)\\s*주|(내|익|담|다담|전전|전전전)주)(까지|부터)?${WORD_END}`),
  );

  if (match === undefined) {
    return undefined;
  }

  // "다음 주 월, 수 수업" is two days of it, which no one item can be.
  if (scanner.followedBy(/\s*[월화수목금토일](?:\s*[,·]\s*|\s+)[월화수목금토일](?![가-힣])/)) {
    flags.push("checkDate");
  }

  const monday = mondayOf(today, weekOffset(match[1] ?? match[2]));

  if (match[3] !== undefined) {
    return { kind: "single", date: match[3] === "까지" ? addDays(monday, 6) : monday };
  }

  return { kind: "range", start: monday, end: addDays(monday, 6) };
}

/**
 * 이번 달까지, 12월까지, 연말까지: due by its last day, as "다음주까지" is by its Sunday. "올해 안에" is any day until then:
 * the last one, to be checked.
 */
function takeDeadline(scanner: Scanner, today: IsoDate, flags: Flag[]): ParsedDate | undefined {
  let last: IsoDate | undefined;

  const match = scanner.take(
    new RegExp(`(?<span>(?<!음력\\s*)(?:(?:${YEAR_PREFIX})?(?<!\\d)\\d{1,2}월|(?<![가-힣])(?:${MONTH_PREFIX}|${YEAR_WORD}|연말)))\\s*(?:까지|안에|안으로|이내에?|내에|내로)(?![가-힣])`),
    (m) => {
      last = boundDay(m.groups?.["span"] ?? "", "last", today, [])?.day;

      return last !== undefined && last >= today;
    },
  );

  if (match === undefined || last === undefined) {
    return undefined;
  }

  if (!match[0].endsWith("까지")) {
    flags.push("checkDate");
  }

  return { kind: "single", date: last };
}

/** Words after "N일" that make it a length of time. */
const DURATION_NOUN = "동안|간|이내|내로|내에|연속|째|마다|전|후|뒤|챌린지|무료|체험|무이자|할부|격리|코스|과정|완성|프로그램|이용권|패스|단식|다이어트|분량|치";

/** Bare "15일": this month's, or the next month that has it. "3일간", "1일 1식", "30일 내로" are not dates. */
function takeDayOfMonth(scanner: Scanner, today: IsoDate): ParsedDate | undefined {
  const match = scanner.take(
    // "2박 3일", "30일 챌린지", "7일 무료체험", "3~4일 걸림" are lengths, not days of the month.
    new RegExp(`(?<![\\d./\\-]|\\d\\s*~\\s*|[월달박]\\s*)(\\d{1,2})일(?:\\([일월화수목금토]\\))?${WORD_END}(?!\\s*(?:\\d+\\s*(?![시:분])[가-힣]|${DURATION_NOUN}))`),
    (m) => validMonthDay("1", m[1]),
  );

  return match === undefined ? undefined : { kind: "single", date: upcomingDay(Number(match[1]), today) };
}

/** The first date on or after `from` whose day of month is `day`. */
function upcomingDay(day: number, from: IsoDate): IsoDate {
  const { year, month } = partsOf(from);

  for (let ahead = 0; ahead < 12; ahead++) {
    const first = addMonths(makeDate(year, month, 1), ahead);
    const { year: y, month: m } = partsOf(first);

    if (day <= daysInMonth(y, m) && dayNumber(makeDate(y, m, day)) >= dayNumber(from)) {
      return makeDate(y, m, day);
    }
  }

  return from;
}

type Upcoming = { date: IsoDate; rolled: boolean };

/** Month 1-12 and a day that month has in some year (2/29 counts). */
function validMonthDay(monthText: string | undefined, dayText: string | undefined): boolean {
  const month = Number(monthText);
  const day = Number(dayText);

  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(2028, month);
}

/** The first year from this one where month/day exists and has not passed (2/29 waits for a leap year). */
function upcoming(month: number, day: number, today: IsoDate): Upcoming {
  const { year } = partsOf(today);

  for (let next = year; next < year + 8; next++) {
    const date = makeDate(next, month, day);

    if (day <= daysInMonth(next, month) && dayNumber(date) >= dayNumber(today)) {
      return { date, rolled: next !== year };
    }
  }

  // Unreachable for validMonthDay input: a leap year comes within 8 years.
  return { date: makeDate(year + 1, month, day), rolled: true };
}

const MERIDIEM = `(${PERIOD}|(?<![A-Za-z])(?:AM|PM|am|pm)(?![A-Za-z]))`;

// "시(?!간)": "1시간" is a duration, not 1 o'clock.
// Digits glued to letters are model names, not hours: "S22 시리즈".
// 시 is a clock only when no other word starts there: not "1시간", "3시청", "10시방향", and with a space before
// 시 only when a clock word follows ("15 시리즈", "D-3 시험", "2 시즌" are not times).
const SI = "(?:시(?!간|청|험|즌|리즈|방향|대|절|계|작|장|조|점)|\\s+시(?=$|[\\s\\d,.!?~)\\-]|반|에|부터|까지|쯤|경|정각))";

const CLOCK = `(?<![A-Za-z\\d])(\\d{1,2})${SI}(?:\\s*(\\d{1,2})분|\\s*(반))?`;

/** The start of a range may drop 시: "3~5시". */
const RANGE_START = `(?<![A-Za-z\\d])(\\d{1,2})(?:${SI}(?:\\s*(\\d{1,2})분|\\s*(반))?)?`;

/** Whether `text` already contains an exact clock time ("3시", "15:00", "정오", "3pm"), not "3시청" or "D-3 시험". */
function hasExactTime(text: string): boolean {
  return takeTime(new Scanner(text), [])?.kind === "exact";
}

/** "10분 후", "2시간 반 뒤", "1시간 30분 있다가", "30분 안에": counted from now. "3일 후" is a date and is read elsewhere. */
function takeRelativeTime(scanner: Scanner, nowMinutes: number): { time: ParsedTime; days: number } | undefined {
  const found = scanner.take(
    new RegExp(`(?<!\\d|\\d\\s*시\\s*|\\d\\s*시간\\s*)(?:(\\d{1,2})\\s*시간\\s*(반\\s*)?)?(?:(\\d{1,3})\\s*분\\s*)?(?:(?:후|뒤|있다가)(?:에)?(?![가-힣])|${WITHIN})`),
    (m) => (m[1] !== undefined || m[3] !== undefined) && !hasExactTime(m.input.slice(0, m.index)),
  );

  if (found === undefined) {
    return undefined;
  }

  const total = nowMinutes + Number(found[1] ?? 0) * 60 + (found[2] === undefined ? 0 : 30) + Number(found[3] ?? 0);

  return { time: { kind: "exact", start: { hour: Math.floor(total / 60) % 24, minute: total % 60 } }, days: Math.floor(total / (24 * 60)) };
}

function takeTime(scanner: Scanner, flags: Flag[]): ParsedTime | undefined {
  // 정오, 자정 10분 전.
  const named = scanner.take(/(?<![가-힣])(정오|자정)(?:\s*(\d{1,2})분\s*(전|후)(?![가-힣]))?/);

  if (named !== undefined) {
    const minutes = (named[1] === "정오" ? 12 : 24) * 60 + Number(named[2] ?? 0) * (named[3] === "전" ? -1 : 1);

    return { kind: "exact", start: { hour: Math.floor(minutes / 60), minute: minutes % 60 } };
  }

  // 17시 5분 전 = 16:55.
  const before = scanner.take(new RegExp(`(?:${MERIDIEM}\\s*)?(\\d{1,2})\\s*시\\s*(\\d{1,2})\\s*분\\s*전(?![가-힣])`), (m) => validClock(m[2], m[3]));

  if (before !== undefined) {
    const clock = toClock(before[1], before[2], undefined, undefined, flags);
    const minutes = clock.hour * 60 - Number(before[3]);

    // "0시 5분 전" is 23:55 the day before: hour -1 with a positive minute, moved back a day by parseKorean.
    return { kind: "exact", start: { hour: Math.floor(minutes / 60), minute: ((minutes % 60) + 60) % 60 } };
  }

  const range = scanner.take(
    new RegExp(`(?:${MERIDIEM}\\s*)?${RANGE_START}\\s*(?:부터|~|-)\\s*(?:${MERIDIEM}\\s*)?${CLOCK}(?:\\s*까지)?`),
    (m) => validClock(m[2], m[3]) && validClock(m[6], m[7]),
  );

  if (range !== undefined) {
    const start = toClock(range[1], range[2], range[3], range[4], flags);
    const end = toClock(range[5] ?? endMeridiem(range[1], start, Number(range[6])), range[6], range[7], range[8], []);

    // "밤 10시~12시" ends at midnight: 0:00, which an end at or before its start already means.
    return { kind: "exact", start, end: { hour: end.hour % 24, minute: end.minute } };
  }

  const single = scanner.take(new RegExp(`(?:${MERIDIEM}\\s*)?${CLOCK}`), (m) => validClock(m[2], m[3]));

  if (single !== undefined) {
    return { kind: "exact", start: toClock(single[1], single[2], single[3], single[4], flags) };
  }

  // 3:30 pm, 3pm, 12 am. Checked before colon so "3:30 pm" does not stop at 03:30.
  const englishSuffix = scanner.take(/(?<![A-Za-z\d:])(\d{1,2})(?::(\d{2}))?\s*(AM|PM|am|pm)(?![A-Za-z])/, (m) =>
    validClock(m[1], m[2]) && (m[2] !== undefined || Number(m[1]) >= 1) && Number(m[1]) <= 12,
  );

  if (englishSuffix !== undefined) {
    const pm = (englishSuffix[3] ?? "").toLowerCase() === "pm";
    const hour = Number(englishSuffix[1]) % 12 + (pm ? 12 : 0);

    return { kind: "exact", start: { hour, minute: Number(englishSuffix[2] ?? 0) } };
  }

  // 14:30, 오후 3:30, PM 3:30, 14:00~16:00, 오전 11:00~오후 1:00, 14:00부터 16:00까지.
  // Without 오전/오후/AM/PM the hour is read as written (24-hour).
  const colon = scanner.take(
    new RegExp(`(?:${MERIDIEM}\\s*)?(?<![\\d:])(\\d{1,2}):(\\d{2})(?!\\d)(?:\\s*(?:부터|~|-)\\s*(?:${MERIDIEM}\\s*)?(\\d{1,2}):(\\d{2})(?!\\d)(?:\\s*까지)?)?`),
    (m) => validClock(m[2], m[3]) && (m[5] === undefined || validClock(m[5], m[6])),
  );

  if (colon !== undefined) {
    const start = colon[1] === undefined
      ? { hour: Number(colon[2]), minute: Number(colon[3]) }
      : toClock(colon[1], colon[2], colon[3], undefined, []);

    if (colon[5] === undefined) {
      return { kind: "exact", start };
    }

    // As for "3시~5시": "오전 11:00~1:00" ends in the afternoon; "22:00~24:00" ends at midnight, 0:00.
    const end = colon[4] !== undefined
      ? toClock(colon[4], colon[5], colon[6], undefined, [])
      : colon[1] === undefined
        ? { hour: Number(colon[5]), minute: Number(colon[6]) }
        : toClock(endMeridiem(colon[1], start, Number(colon[5])), colon[5], colon[6], undefined, []);

    return { kind: "exact", start, end: { hour: end.hour % 24, minute: end.minute } };
  }

  // Bare "PM 3", "AM 9": requires whitespace after AM/PM and a boundary after the hour so
  // "RAM 8기가", "PM 2차 면접", "PM10", "PM 2.5" stay untouched.
  const englishPrefix = scanner.take(/(?<![A-Za-z])(AM|PM|am|pm)\s+(\d{1,2})(?=$|[\s,!?)]|\.(?!\d)|에(?![가-힣]))/, (m) =>
    Number(m[2]) >= 1 && Number(m[2]) <= 12,
  );

  if (englishPrefix !== undefined) {
    const pm = (englishPrefix[1] ?? "").toLowerCase() === "pm";
    const hour = Number(englishPrefix[2]) % 12 + (pm ? 12 : 0);

    return { kind: "exact", start: { hour, minute: 0 } };
  }

  // A slot word on its own or with a stripped particle ("내일 저녁에 회의", "밤에 빨래"): cut it from the title.
  // Non-stripped particles ("점심은 회식") fall through to `glued` so no orphan particle stays in the title.
  const slotWord = scanner.take(new RegExp(`(?<![가-힣])(아침|점심|저녁|밤)(?:때에|때)?${SLOT_END}`));
  const slot = SLOT_BY_WORD.get(slotWord?.[1] ?? "");

  if (slot !== undefined) {
    return { kind: "slot", slot };
  }

  // Glued to a noun ("저녁약속", "점심모임") the word sets the slot but stays in the title. 밤 is left out: "밤샘".
  // "퇴근하고", "퇴근 후", "퇴근길" mean the evening and stay in the title too.
  const glued = /(?<![가-힣])(아침|점심|저녁)(?=[가-힣])|(?<![가-힣])퇴근(?:하고|\s*후|길)/.exec(scanner.rest);
  const gluedSlot = glued === null ? undefined : glued[1] === undefined ? "dinner" : SLOT_BY_WORD.get(glued[1]);

  return gluedSlot === undefined ? undefined : { kind: "slot", slot: gluedSlot };
}

/** Hour 0-24 and minute 0-59; "25시" is not a time. */
function validClock(hourText: string | undefined, minuteText: string | undefined): boolean {
  return Number(hourText) <= 24 && Number(minuteText ?? 0) <= 59;
}

/**
 * The end's meridiem when only the start says one. "밤 10시~1시" and "오후 10시~1시" cross midnight into AM;
 * "오후 10시~12시" ends at midnight; "오전 9시~11시" stays in the morning (12 is noon); an end before a morning
 * start ("오전 10시~2시", "오전 9시~7시") is afternoon.
 */
function endMeridiem(startMeridiem: string | undefined, start: ClockTime, endHour: number): string | undefined {
  if (endHour === 0 || endHour > 12) {
    return undefined;
  }

  if (start.hour === 24) {
    return "오전";
  }

  if (startMeridiem === "밤") {
    if (start.hour < 12) {
      return endHour < 12 ? "오전" : undefined;
    }

    return endHour === 12 ? "밤" : endHour < start.hour - 12 ? "오전" : "밤";
  }

  const lower = startMeridiem?.toLowerCase();
  const morning = lower === "오전" || lower === "새벽" || lower === "아침" || lower === "am";

  // Same hour counts ("새벽 2시~2시 30분"), and 오전 12시 is 0: "오전 12시~12시 30분" is 0:00–0:30.
  if (morning) {
    if ((endHour >= start.hour && endHour < 12) || (endHour === 12 && start.hour === 0)) {
      return startMeridiem;
    }

    return endHour < 12 ? "오후" : undefined;
  }

  if (start.hour >= 12) {
    if (endHour === 12) {
      return start.hour === 12 ? "오후" : "밤";
    }

    return endHour < start.hour - 12 ? "오전" : "오후";
  }

  if (start.hour === 0 && endHour < 12) {
    return "오전";
  }

  return endHour < start.hour ? "오후" : undefined;
}

function toClock(
  meridiem: string | undefined,
  hourText: string | undefined,
  minuteText: string | undefined,
  half: string | undefined,
  flags: Flag[],
): ClockTime {
  const minute = half === undefined ? Number(minuteText ?? 0) : 30;
  const lower = meridiem?.toLowerCase();
  let hour = Number(hourText);

  if (lower === "밤" && hour === 12) {
    // 밤 12시: midnight, written 24 here and moved to the next day by parseKorean.
    hour = 24;
  } else if ((lower === "오전" || lower === "새벽" || lower === "am") && hour === 12) {
    // 오전 12시, like 12 AM: midnight at the start of that day.
    hour = 0;
  } else if ((lower === "밤" && hour <= 5) || lower === "새벽" || lower === "오전" || lower === "am") {
    // 밤 1시, 새벽 3시: small hours, not afternoon.
  } else if (hour < 12) {
    if (lower === "오후" || lower === "저녁" || lower === "밤" || lower === "pm") {
      hour += 12;
    } else if ((lower === "점심" || lower === "낮") && hour <= 5) {
      hour += 12;
    } else if (lower === undefined && hour >= 1 && hour <= 6) {
      hour += 12;
      flags.push("assumedPm");
    }
  }

  return { hour, minute };
}
