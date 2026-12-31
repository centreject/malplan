// "말로 고치기": a short Korean request ("3시로 바꿔", "하루 미뤄", "장소는 강남역으로") applied to an item's card.
// Dates and times are computed here, as everywhere; the result goes to the edit screen before anything is saved.
import { PERIOD, amountOf, normalizeNumbers } from "../parse/koreanNumbers";
import { parseKorean, type ParseResult } from "../parse/parseKorean";
import { clockText, type Card, type CardKind } from "./card";
import { addDays, addMonths, dayNumber, partsOf, type IsoDate } from "./date";
import { SLOT_NAMES, leadText, shortDate } from "./format";
import type { Category } from "./item";
import { NO_REMINDER } from "./reminders";

export type EditResult = { card: Card; changes: string[] };

/** Shown when a date change on a repeating item has no clicked occurrence to move. */
export const REPEAT_DATE_REFUSAL = "반복 일정의 날짜는 수정에서 바꿔 주세요";

/** Shown when the request is understood and changes nothing. */
export const ALREADY_SO = "이미 그렇게 되어 있습니다";

const KIND_NAMES: Record<CardKind, string> = { event: "일정", task: "할 일", undated: "날짜 없는 할 일" };

const COUNT = "(?:\\d{1,3}|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|[이삼사오]?십오?)";

/** "1시간 30분", "반시간", "45분". */
const MINUTES = `(?:반\\s*시간|${COUNT}\\s*시간(?:\\s*(?:반|\\d{1,2}\\s*분))?|${COUNT}\\s*분)`;

/** "하루", "두 주", "한 달", or some minutes. */
const AMOUNT = `(?:하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름|일주일|${MINUTES}|${COUNT}\\s*(?:일|주|개월|달))`;

/**
 * "하루 미뤄", "다음 주로 미뤄", "이틀 당겨", "1시간 뒤로": a shift from the item's own date and time. Only 다음 주/달 take
 * 로: "25일로 미뤄" names the day. "끝나는 시간 30분 늦춰" moves that end of it alone.
 */
const SHIFT = new RegExp(`(?<![가-힣\\d])(?:(끝나는|끝|종료|마치는|시작하는|시작)\\s*(?:시간|시각)?\\s*(?:은|는|을|를|만)?\\s*)?(?:(다음\\s*[주달])\\s*로?|(${AMOUNT}))\\s*(?:만큼|정도|만|더)?\\s*(뒤로|미뤄|미루|늦춰|늦추|늦게|연기|당겨|당기|앞당겨|앞당기|앞으로|일찍)`, "g");

const CLOCK = `(?:${PERIOD}\\s*)?\\d{1,2}(?:\\s*시(?:\\s*반|\\s*\\d{1,2}\\s*분)?|:\\d{2})`;

/** "끝나는 시간 5시로", or "5시까지로" with no start named before it. */
const END = new RegExp(`(?:끝나는|끝|종료|마치는)\\s*(?:시간|시각)?\\s*(?:은|는|을|를)?\\s*(${CLOCK})(?:으로|로)?|(?<!(?:부터|~|-)\\s*)(?<![\\d:])(${CLOCK})\\s*까지(?:로)?`);

const PLACE = /장소(?!(?:는|를|을)?\s*그대로)(?:는|를|을)?\s*(.+?)\s*(?:으로|로)(?=\s|,|$)/;

const TITLE = /제목(?!(?:은|을|를)?\s*그대로)(?:은|을|를)?\s*(.+?)\s*(?:으로|로)(?=\s|,|$)/;

const NOTE = /(?:비고|메모)(?:에|를)?\s*(.+?)\s*(?:추가|적어|넣어|남겨)/;

/** "장소는 강남역", "제목은 팀 회식", said without 로, to the end of the request. */
const PLACE_IS = /장소(?:는|를|을)(?!\s*그대로)\s+(.+?)\s*$/;

const TITLE_IS = /제목(?:은|을|를)(?!\s*그대로)\s+(.+?)\s*$/;

const NOTE_IS = /(?:비고|메모)(?:는|은)(?!\s*그대로)\s+(.+?)\s*$/;

/** "2시간으로", "1시간 30분짜리로": how long it takes. Not the 30분 of "5시 30분으로". */
const LASTS = new RegExp(`(?<![가-힣\\d:]|시\\s*)(${MINUTES})\\s*(?:짜리)?\\s*(?:으로|로)(?![가-힣])`);

/** "시간은 미정으로", "아무때나로". */
const NO_CLOCK = /(?:(?:시간|시각)\s*(?:은|는|을|를)?\s*)?(미정|아무\s*때나)(?:으로|로)?(?=\s|$)/;

/** "알림 30분 전으로", "하루 전에 알려줘"; "알림 꺼줘". */
const REMIND = new RegExp(`알림(?:은|을|를)?\\s*(정각|${AMOUNT})\\s*전?(?:에|으로|로)?(?![가-힣])|(?<![가-힣\\d])(${AMOUNT})\\s*전에?\\s*(?:알려|알림)`);

const REMIND_OFF = /알림(?:은|을|를)?\s*(?:꺼|끄|없|해제|빼|받지)/;

/** Edit verbs, which say nothing more once their object is read. */
const VERBS = /(?:바꿔|바꾸|변경|옮겨|옮기|미뤄|미루|당겨|당기|늘려|줄여|수정|해|하고)[가-힣]*/g;

/** "장소 지워", "메모는 없애줘": the field emptied. The local model answers these by leaving the field out, which reads as unchanged. */
const CLEAR = /(장소|비고|메모)(?:는|를|을)?\s*(?:지워|지우|없애|빼|비워|삭제)/;

const KIND = /(할\s*일|일정)\s*(?:으로|로)(?=\s|,|$)/;

const TIME_NAMES = { undecided: "미정", anytime: "아무때나", slot: "시간대", exact: "" } as const;

/**
 * `occurrence` is the clicked date of a repeating item. A date change there moves only that occurrence: the card
 * becomes a one-off, which saving turns into "이 일정만". With no occurrence the date change is refused.
 */
export function applyEditCommand(
  card: Card,
  text: string,
  today: IsoDate,
  categories: Category[],
  occurrence?: IsoDate,
): EditResult | typeof REPEAT_DATE_REFUSAL | typeof ALREADY_SO | undefined {
  const next: Card = { ...card };
  // A repeating card's date is the series start; "하루 미뤄" means the clicked occurrence.
  const from = card.repeat && occurrence !== undefined ? occurrence : card.date;
  let date = from;
  let rest = takeReminder(text, next);
  /** The request shifts the date, so a day word left in it does not name another one. */
  let shifted = false;

  for (const [phrase, edge, named, amount = named ?? "", verb = ""] of rest.matchAll(SHIFT)) {
    const { days, months, minutes } = amountOf(amount.replace("다음", "한"));
    const sign = /당|앞|일찍/.test(verb) ? -1 : 1;

    if (edge !== undefined) {
      const field = edge.startsWith("시작") ? "start" : "end";

      // "종료 하루 미뤄", or no end to move: unread.
      if (minutes === 0 || card.timeMode !== "exact" || next[field] === "") {
        continue;
      }

      next[field] = clockAt(minutesOf(next[field]) + sign * minutes);
    } else if (minutes === 0) {
      date = addDays(addMonths(date, sign * months), sign * days);
      shifted = true;
    } else if (card.timeMode === "exact" && next.start !== "") {
      const moved = minutesOf(next.start) + sign * minutes;

      next.start = clockAt(moved);
      next.end = keptEnd(card, next.start);
      date = addDays(date, Math.floor(moved / DAY_MINUTES));
    } else {
      // "저녁" and 미정 have no minutes to move: the phrase stays unread.
      continue;
    }

    rest = rest.replace(phrase, " ");
  }

  const endMatch = card.timeMode === "exact" ? END.exec(rest) : null;
  // "5시까지로" on an item with no end is when it is due, its one time.
  const endText = endMatch?.[1] ?? (card.end === "" ? undefined : endMatch?.[2]);

  if (endMatch !== null && endText !== undefined) {
    rest = rest.replace(endMatch[0], " ");
  }

  let lasts: number | undefined;

  if (card.timeMode === "exact") {
    rest = takeField(rest, LASTS, (length) => {
      lasts = amountOf(length).minutes;
    });
  }

  if (card.kind !== "undated") {
    rest = takeField(rest, NO_CLOCK, (word) => {
      next.timeMode = word === "미정" ? "undecided" : "anytime";
    });
  }

  // First, and for each field it names: "장소 지우고 메모 지워"; "장소 지우고 …로" must not read "지우고 …" as a place.
  for (const _ of ["장소", "비고"]) {
    rest = takeField(rest, CLEAR, (field) => {
      if (field === "장소") {
        next.place = "";
      } else {
        next.note = "";
      }
    });
  }

  rest = takeField(rest, PLACE, (place) => {
    next.place = place;
  });
  rest = takeField(rest, TITLE, (title) => {
    next.title = title;
  });
  rest = takeField(rest, NOTE, (note) => {
    next.note = next.note === "" ? note : `${next.note}\n${note}`;
  });
  rest = takeField(rest, KIND, (kind) => {
    // An undated task has no date to keep; turning it into an event or a dated task is the edit screen's job.
    if (card.kind !== "undated") {
      next.kind = kind.startsWith("할") ? "task" : "event";
    }
  });

  // A category only when the request says so: "회사로 옮겨" could be a place.
  if (/분류|카테고리/.test(rest)) {
    const packed = rest.replace(/\s/g, "");
    const named = categories.find((c) => ["으로", "로", "분류로", "카테고리로"].some((ending) => packed.includes(`${c.name}${ending}`)));

    if (named !== undefined) {
      next.categoryId = named.id;
      rest = rest.replace(/분류|카테고리/g, " ").replace(named.name, " ");
    }
  }

  rest = takeField(rest, PLACE_IS, (place) => {
    next.place = place;
  });
  rest = takeField(rest, TITLE_IS, (title) => {
    next.title = title;
  });
  rest = takeField(rest, NOTE_IS, (note) => {
    next.note = note;
  });

  const parsed = parseKorean(rest, today);
  // A repeat ("매주 금요일 밤 12시로") carries the same flag but moves no date here.
  const midnight = parsed.date?.kind === "single" && parsed.flags.includes("nextDayMidnight");

  if (midnight) {
    // "자정으로" names no day: midnight ends the item's own day (or the shifted day for "하루 미뤄 자정으로"), not today.
    date = addDays(date, 1);
  } else if (!shifted && parsed.date?.kind === "single") {
    date = parsed.date.date;
  }

  // A range moves whole: "11월 25일로" on 11/20–11/22 is 11/25–11/27, not an end before its start.
  next.endDate = card.endDate === "" ? "" : addDays(card.endDate, dayNumber(date) - dayNumber(from));

  if (parsed.time?.kind === "exact") {
    const halfDay = hoursOff(parsed, rest, card) * 60;

    next.timeMode = "exact";
    next.start = clockAt(minutesOf(clockText(parsed.time.start)) + halfDay);
    next.end = parsed.time.end === undefined ? keptEnd(card, next.start) : clockAt(minutesOf(clockText(parsed.time.end)) + halfDay);
  } else if (parsed.time?.kind === "slot") {
    next.timeMode = "slot";
    next.slot = parsed.time.slot;
  }

  if (endText !== undefined && next.timeMode === "exact") {
    next.end = endAfter(next.start, endText, today) ?? next.end;
  }

  if (lasts !== undefined && next.timeMode === "exact" && next.start !== "") {
    next.end = clockAt(minutesOf(next.start) + lasts);
  }

  // An undated task's form holds today only as a placeholder: "오늘로", "오늘 3시", or a time alone ("3시로") gives it that date.
  const datedNow = card.kind === "undated" && (shifted || parsed.date?.kind === "single" || parsed.time !== undefined);

  if (date === from && !datedNow) {
    // Nothing left of the request but its verb: it was understood, and is so already.
    const understood = parsed.rest.replace(VERBS, "").trim() === "" && text.trim() !== parsed.rest;

    return editResult(card, next, categories) ?? (understood ? ALREADY_SO : undefined);
  }

  if (!card.repeat) {
    // An undated task has no date to keep: given one ("하루 미뤄" from today, "금요일로"), it becomes a dated task.
    return editResult(card, { ...next, date, kind: card.kind === "undated" ? "task" : next.kind }, categories);
  }

  if (occurrence === undefined) {
    return REPEAT_DATE_REFUSAL;
  }

  const moved = editResult({ ...card, date: from }, { ...next, date, repeat: false }, categories);

  return moved && { ...moved, changes: [...moved.changes, "반복: 이 일정만 옮김"] };
}

/** Reads what `text` says of the reminder into `next`, and returns the rest. Reminders look one day ahead at most. */
function takeReminder(text: string, next: Card): string {
  const match = REMIND.exec(text);
  const { days, months, minutes } = amountOf(match?.[1] ?? match?.[2] ?? "");
  const lead = days * DAY_MINUTES + minutes;

  if (match !== null && months === 0 && lead <= DAY_MINUTES) {
    next.remindMinutes = lead;

    return text.replace(match[0], " ").replace(/알림(?:은|을|를)?|알려[가-힣]*/g, " ");
  }

  if (REMIND_OFF.test(text)) {
    next.remindMinutes = NO_REMINDER;

    return text.replace(/알림(?:은|을|를)?\s*[가-힣]+/, " ");
  }

  return text;
}

/**
 * How far a bare "7시" is from the parser's reading, in hours. That takes 1시 to 6시 for the afternoon and 7시 to 11시 for
 * the morning; for an item in the evening, or one put off to it, it is the evening's, and before dawn the morning's.
 */
function hoursOff({ time, flags }: ParseResult, text: string, card: Card): number {
  const digits = normalizeNumbers(text);
  const bare = /(?<![\d:])\d{1,2}\s*시/.test(digits) && !new RegExp(`${PERIOD}\\s*\\d`).test(digits);

  if (time?.kind !== "exact" || !bare || card.timeMode !== "exact" || card.start === "") {
    return 0;
  }

  const now = minutesOf(card.start);
  const said = minutesOf(clockText(time.start));

  if (flags.includes("assumedPm")) {
    return now < 7 * 60 ? -12 : 0;
  }

  const evening = now >= 17 * 60 || (now >= 12 * 60 && /미뤄|미루|늦/.test(text));

  return said >= 7 * 60 && said < 12 * 60 && evening ? 12 : 0;
}

/** The edited card with one line per changed field, or undefined when nothing changed. */
export function editResult(before: Card, after: Card, categories: Category[]): EditResult | undefined {
  const changes: string[] = [];

  describeChanges(before, after, categories, changes);

  return changes.length === 0 ? undefined : { card: after, changes };
}

function takeField(text: string, pattern: RegExp, apply: (value: string) => void): string {
  const match = pattern.exec(text);
  const value = match?.[1]?.trim() ?? "";

  if (match === null || value === "") {
    return text;
  }

  apply(value);

  return text.replace(match[0], " ");
}

function minutesOf(clock: string): number {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);

  return hour * 60 + minute;
}

const DAY_MINUTES = 24 * 60;

/**
 * "3시로" on a 14:00–15:30 item keeps its length (15:00–16:30). An end at or before the start is on the next
 * day, both in the item it had and in the one it gets. Nothing kept if it had no end.
 */
function keptEnd(card: Card, start: string): string {
  if (card.timeMode !== "exact" || card.end === "") {
    return "";
  }

  return clockAt(minutesOf(start) + minutesOf(card.end) - minutesOf(card.start));
}

/** The clock `minutes` after midnight, on whichever day that is. */
function clockAt(minutes: number): string {
  const inDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

  return clockText({ hour: Math.floor(inDay / 60), minute: inDay % 60 });
}

/** "5시" as the end of an item from `start`, as the parser reads "14시~5시"; undefined when it is no time. */
function endAfter(start: string, text: string, today: IsoDate): string | undefined {
  const minutes = minutesOf(start);
  const hour = Math.floor(minutes / 60);
  // The parser takes a bare "4시" for the afternoon: a morning start says so.
  const from = text.includes(":") ? start : `${hour < 12 ? "오전 " : ""}${hour}시 ${minutes % 60}분`;
  const { time } = parseKorean(`${from}~${text}`, today);

  return time?.kind === "exact" && time.end !== undefined ? clockText(time.end) : undefined;
}

function formatEditDate(date: IsoDate, withYear: boolean): string {
  return withYear ? `${partsOf(date).year}/${shortDate(date)}` : shortDate(date);
}

function dateText(card: Card, withYear: boolean): string {
  if (card.kind === "undated") {
    return "";
  }

  return card.endDate === ""
    ? formatEditDate(card.date, withYear)
    : `${formatEditDate(card.date, withYear)}–${formatEditDate(card.endDate, withYear)}`;
}

function timeText(card: Card): string {
  if (card.timeMode === "exact") {
    return card.end === "" ? card.start : `${card.start}–${card.end}`;
  }

  if (card.timeMode === "slot") {
    return SLOT_NAMES[card.slot];
  }

  return TIME_NAMES[card.timeMode];
}

function reminderText({ remindMinutes }: Card): string {
  return remindMinutes === undefined ? "기본" : remindMinutes === NO_REMINDER ? "없음" : leadText(remindMinutes);
}

/** One line per changed field, "시간: 16:00 → 15:00", shown above the edit screen. */
function describeChanges(before: Card, after: Card, categories: Category[], changes: string[]): void {
  const nameOf = (id: string) => categories.find((c) => c.id === id)?.name ?? id;

  const withYear = before.kind !== "undated" && after.kind !== "undated" && (
    before.date.slice(0, 4) !== after.date.slice(0, 4) ||
    (before.endDate !== "" && after.endDate !== "" && before.endDate.slice(0, 4) !== after.endDate.slice(0, 4))
  );

  const pairs: [string, string, string][] = [
    ["종류", KIND_NAMES[before.kind], KIND_NAMES[after.kind]],
    ["날짜", dateText(before, withYear), dateText(after, withYear)],
    ["시간", timeText(before), timeText(after)],
    ["제목", before.title, after.title],
    ["장소", before.place, after.place],
    ["분류", nameOf(before.categoryId), nameOf(after.categoryId)],
    ["비고", before.note, after.note],
    ["알림", reminderText(before), reminderText(after)],
  ];

  for (const [label, from, to] of pairs) {
    if (from !== to) {
      changes.push(`${label}: ${from === "" ? "없음" : from} → ${to === "" ? "없음" : to}`);
    }
  }
}
