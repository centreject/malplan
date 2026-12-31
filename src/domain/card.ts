// The confirm/edit screen works on a flat, form-shaped Card; these pure
// functions convert between it, the parser's result and the stored Item.
import { parseKorean, type ClockTime, type Flag, type ParseResult, type Slot } from "../parse/parseKorean";
import { isRealDate, partsOf, weekdayOf, type IsoDate, type Weekday } from "./date";
import { addNamedCategory } from "./categories";
import { guessCategory } from "./categoryKinds";
import type { Category, ChecklistEntry, Item, ItemTime, ItemWhen } from "./item";
import { solarToLunar } from "./holidays";
import type { Recurrence } from "./recurrence";
import { keepDone } from "./schedule";

export type CardKind = "event" | "task" | "undated";

export type RepeatFreq = "daily" | "weekly" | "monthlyDay" | "monthlyNth" | "yearly" | "lunarYearly";

/** `categoryId` value meaning "create the category named in `newCategory` on confirm". */
export const NEW_CATEGORY = "+new";

export type Card = {
  title: string;
  kind: CardKind;
  /** Single date, range start, or recurrence start. */
  date: IsoDate;
  /** Range end; "" = single day. Ignored when repeating. */
  endDate: string;
  repeat: boolean;
  freq: RepeatFreq;
  /** Every N days/weeks/months/years (1 = every time). 격주 = weekly with 2. */
  interval: number;
  weekdays: Weekday[];
  /** Day of month for monthlyDay and yearly. */
  monthDay: number;
  /** 1..4, or -1 for the last one. */
  nth: number;
  nthWeekday: Weekday;
  yearMonth: number;
  /** Inclusive repeat end; "" = forever. */
  until: string;
  /** Skipped occurrences, carried through untouched. */
  except: IsoDate[];
  timeMode: ItemTime["kind"];
  /** "HH:MM" as native time inputs use; end "" = none. */
  start: string;
  end: string;
  slot: Slot;
  categoryId: string;
  newCategory: string;
  place: string;
  note: string;
  remindMinutes: number | undefined;
  /** Blank entries are dropped on save. */
  checklist: ChecklistEntry[];
  done: string[];
  /** Parser guesses to badge as "추정". */
  flags: CardFlag[];
};

/** Parser guesses plus LLM guesses, each badged "추정" on the confirm screen. */
export type CardFlag = Flag | "placeGuessed" | "kindGuessed" | "categoryGuessed";

export type Draft = { id: string; card: Card };

export type Committed = { items: Item[]; categories: Category[] };

export type CardErrors = Partial<
  Record<"title" | "date" | "endDate" | "until" | "weekdays" | "start" | "newCategory", string>
>;

// "저녁먹자고 해보기", "가격 알아보기": things to try or find out. Not every "보기": "영화 보기" is an outing.
const TASK_ENDINGS = ["하기", "제출", "발송", "보내기", "마감", "신청", "반납", "사기", "해보기", "물어보기", "알아보기", "찾아보기"];

/** Default kind from the title's ending verb. The LLM replaces this later. */
export function guessKind(title: string): "event" | "task" {
  const trimmed = title.trim();

  return TASK_ENDINGS.some((ending) => trimmed.endsWith(ending)) ? "task" : "event";
}

// The rules' category; the LLM replaces it later when it is on.
export { guessCategory };

/**
 * One item per line or ';'. Within a line, "," and "그리고" split it too, but only when every piece has its own date or
 * time and something left to call it: "내일 3시 치과, 금요일 회의" is two, "월, 수, 금 수영" and "내일 치과, 약 챙기기"
 * stay one.
 */
export function splitInput(text: string, today: IsoDate, nowMinutes?: number): string[] {
  return text.split(/[\n;]/).flatMap((line) => {
    const part = line.trim();

    if (part === "") {
      return [];
    }

    const pieces = part.split(/\s*,\s*(?:그리고\s+)?|\s+그리고\s+/).map((piece) => piece.trim());

    return pieces.length > 1 && pieces.every((piece) => ownsItem(piece, today, nowMinutes)) ? pieces : [part];
  });
}

function ownsItem(piece: string, today: IsoDate, nowMinutes: number | undefined): boolean {
  const parsed = parseKorean(piece, today, nowMinutes);

  // "다음 주 월, 수요일 수업": the lone 월 is a day of the same item, not a name.
  return (parsed.date !== undefined || parsed.time !== undefined) && !/^(?:[일월화수목금토](?:요일)?)?$/.test(parsed.rest);
}

/** Repeat fields pre-filled from a date, so turning repeat on starts from something sensible. */
export function repeatSeed(date: IsoDate): Pick<Card, "weekdays" | "monthDay" | "nth" | "nthWeekday" | "yearMonth"> {
  if (!isRealDate(date)) {
    return { weekdays: [1], monthDay: 1, nth: 1, nthWeekday: 1, yearMonth: 1 };
  }

  const { month, day } = partsOf(date);
  const nth = Math.ceil(day / 7);

  return {
    weekdays: [weekdayOf(date)],
    monthDay: day,
    nth: nth > 4 ? -1 : nth,
    nthWeekday: weekdayOf(date),
    yearMonth: month,
  };
}

/** The lunar month/day of a date, for turning a card into a 음력 yearly repeat; the solar one outside the table. */
export function lunarSeed(date: IsoDate): Pick<Card, "yearMonth" | "monthDay"> {
  if (!isRealDate(date)) {
    return { yearMonth: 1, monthDay: 1 };
  }

  const lunar = solarToLunar(date);

  if (lunar === undefined) {
    const { month, day } = partsOf(date);

    return { yearMonth: month, monthDay: day };
  }

  return { yearMonth: lunar.month, monthDay: lunar.day };
}


export type TitleSplit = { title: string; note: string };

/** Words that end a sentence without adding meaning: "저녁약속 있음", "점심 먹기로 함", "회식 예정". */
const FILLER_END = /\s*(?:있음|있다|예정임?|할 예정|먹기로 함|하기로 함|하기로 했음|할 듯|볼 듯|같음)$/;

/**
 * Rule title when there is no AI: the first sentence, minus filler endings, keeps the person ("김철수와 저녁약속"),
 * so the calendar shows who without opening the item; later sentences go to the note.
 */
export function splitTitle(rest: string): TitleSplit {
  const end = /[.?!](?:\s|$)/.exec(rest);
  const first = end === null ? rest : rest.slice(0, end.index);
  const note = end === null ? "" : rest.slice(end.index + 1).trim();

  return { title: first.replace(FILLER_END, "").trim() || first.trim(), note };
}

export function cardFromParse(parse: ParseResult, today: IsoDate, categories: Category[]): Card {
  const { title, note } = splitTitle(parse.rest);
  const kind = guessKind(title);
  const task = kind === "task";

  const item: Item = {
    id: "",
    title,
    kind,
    categoryId: guessCategory(parse.rest, categories),
    // A time with no date ("오후 5시까지 보고서 제출") is today's, for a task as for an event: an undated task keeps no
    // time, and the parser has already cut it out of the title, so it would be lost.
    when: parse.date ?? (task && parse.time === undefined ? { kind: "none" } : { kind: "single", date: today }),
    time: parse.time ?? (task ? { kind: "anytime" } : { kind: "undecided" }),
    done: [],
  };

  if (note !== "") {
    item.note = note;
  }

  return { ...cardFromItem(item, today), flags: parse.flags };
}

export function cardFromItem(item: Item, today: IsoDate): Card {
  const { when, time } = item;
  const date = when.kind === "single" ? when.date : when.kind === "range" ? when.start : when.kind === "recurring" ? when.rule.start : today;

  const card: Card = {
    title: item.title,
    kind: when.kind === "none" ? "undated" : item.kind,
    date,
    endDate: when.kind === "range" ? when.end : "",
    repeat: when.kind === "recurring",
    freq: "weekly",
    interval: 1,
    ...repeatSeed(date),
    until: "",
    except: [],
    timeMode: time.kind,
    start: time.kind === "exact" ? clockText(time.start) : "",
    end: time.kind === "exact" && time.end !== undefined ? clockText(time.end) : "",
    slot: time.kind === "slot" ? time.slot : "morning",
    categoryId: item.categoryId,
    newCategory: "",
    place: item.place ?? "",
    note: item.note ?? "",
    remindMinutes: item.remindMinutes,
    checklist: item.checklist ?? [],
    done: item.done,
    flags: [],
  };

  return when.kind === "recurring" ? { ...card, ...repeatFields(when.rule) } : card;
}

function repeatFields(rule: Recurrence): Partial<Card> {
  const common = { until: rule.until ?? "", except: rule.except ?? [], interval: rule.interval ?? 1 };

  switch (rule.freq) {
    case "daily":
      return { ...common, freq: "daily" };
    case "weekly":
      return { ...common, freq: "weekly", weekdays: rule.weekdays };
    case "monthly":
      return "day" in rule
        ? { ...common, freq: "monthlyDay", monthDay: rule.day }
        : { ...common, freq: "monthlyNth", nth: rule.nth, nthWeekday: rule.weekday };
    case "yearly":
      return { ...common, freq: "yearly", yearMonth: rule.month, monthDay: rule.day };
    case "lunarYearly":
      return { ...common, freq: "lunarYearly", yearMonth: rule.month, monthDay: rule.day };
  }
}

export function itemFromCard(card: Card, id: string): Item {
  const item: Item = {
    id,
    title: card.title.trim(),
    kind: card.kind === "event" ? "event" : "task",
    categoryId: card.categoryId,
    when: whenFromCard(card),
    time: card.kind === "undated" ? { kind: "anytime" } : timeFromCard(card),
    done: card.done,
  };

  if (card.place.trim() !== "") {
    item.place = card.place.trim();
  }

  if (card.note.trim() !== "") {
    item.note = card.note.trim();
  }

  if (card.remindMinutes !== undefined) {
    item.remindMinutes = card.remindMinutes;
  }

  const checklist = card.checklist.flatMap((entry) => (entry.text.trim() === "" ? [] : [{ text: entry.text.trim(), done: entry.done }]));

  if (checklist.length > 0) {
    item.checklist = checklist;
  }

  return item;
}

/**
 * Saving an edit: `opened` is the item the form started from (as the form itself would save it untouched),
 * `edited` what the form holds now. Only fields that differ between them are applied to `current`, so a title
 * or a check-off another device made while the form was open stays. A completed task whose date changed stays completed.
 */
export function applyEdit(current: Item, opened: Item, edited: Item): Item {
  // "today" only fills the form's date for an undated item, which itemFromCard drops again.
  const base = itemFromCard(cardFromItem(opened, ""), opened.id);
  const same = (field: keyof Item) => JSON.stringify(base[field]) === JSON.stringify(edited[field]);
  const pick = <K extends keyof Item>(field: K): Item[K] => (same(field) ? current[field] : edited[field]);

  const item: Item = {
    id: current.id,
    title: pick("title"),
    kind: pick("kind"),
    categoryId: pick("categoryId"),
    when: pick("when"),
    time: pick("time"),
    done: pick("done"),
  };

  const place = pick("place");
  const note = pick("note");
  const remindMinutes = pick("remindMinutes");
  const checklist = pick("checklist");

  if (checklist !== undefined) {
    item.checklist = checklist;
  }

  if (place !== undefined) {
    item.place = place;
  }

  if (note !== undefined) {
    item.note = note;
  }

  if (remindMinutes !== undefined) {
    item.remindMinutes = remindMinutes;
  }

  return keepDone(item, current);
}

function whenFromCard(card: Card): ItemWhen {
  if (card.kind === "undated") {
    return { kind: "none" };
  }

  if (card.repeat) {
    return { kind: "recurring", rule: ruleFromCard(card) };
  }

  return card.endDate === "" ? { kind: "single", date: card.date } : { kind: "range", start: card.date, end: card.endDate };
}

function ruleFromCard(card: Card): Recurrence {
  const rule = baseRule(card);

  if (card.interval > 1) {
    rule.interval = card.interval;
  }

  if (card.until !== "") {
    rule.until = card.until;
  }

  if (card.except.length > 0) {
    rule.except = card.except;
  }

  return rule;
}

function baseRule(card: Card): Recurrence {
  const start = card.date;
  const weekdays = card.weekdays.toSorted((a, b) => a - b);

  switch (card.freq) {
    case "daily":
      return { freq: "daily", start };
    case "weekly":
      return { freq: "weekly", weekdays, start };
    case "monthlyDay":
      return { freq: "monthly", day: card.monthDay, start };
    case "monthlyNth":
      return { freq: "monthly", nth: card.nth, weekday: card.nthWeekday, start };
    case "yearly":
      return { freq: "yearly", month: card.yearMonth, day: card.monthDay, start };
    case "lunarYearly":
      return { freq: "lunarYearly", month: card.yearMonth, day: card.monthDay, start };
  }
}

function timeFromCard(card: Card): ItemTime {
  switch (card.timeMode) {
    case "exact":
      return card.end === ""
        ? { kind: "exact", start: clockOf(card.start) }
        : { kind: "exact", start: clockOf(card.start), end: clockOf(card.end) };
    case "slot":
      return { kind: "slot", slot: card.slot };
    case "undecided":
      return { kind: "undecided" };
    case "anytime":
      return { kind: "anytime" };
  }
}

/** "HH:MM", as native time inputs use. */
export function clockText(clock: ClockTime): string {
  return `${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;
}

function clockOf(text: string): ClockTime {
  const [hour = 0, minute = 0] = text.split(":").map(Number);

  return { hour, minute };
}

/**
 * Inline validation; any entry blocks 확인. Fields hidden by the current kind/mode are not checked.
 * `appliesFrom`: editing a series from this date on (이후 전부); the end date cannot be before it.
 */
export function cardErrors(card: Card, appliesFrom?: string): CardErrors {
  const errors: CardErrors = {};

  if (card.title.trim() === "") {
    errors.title = "제목을 입력하세요.";
  }

  if (card.categoryId === NEW_CATEGORY && card.newCategory.trim() === "") {
    errors.newCategory = "새 분류 이름을 입력하세요.";
  }

  if (card.kind === "undated") {
    return errors;
  }

  if (card.date === "") {
    errors.date = "날짜를 고르세요.";
  } else if (!isRealDate(card.date)) {
    errors.date = "올바른 날짜를 입력하세요.";
  }

  if (!card.repeat && card.endDate !== "") {
    if (!isRealDate(card.endDate)) {
      errors.endDate = "올바른 날짜를 입력하세요.";
    } else if (isRealDate(card.date) && card.endDate < card.date) {
      errors.endDate = "종료일이 시작일보다 빠릅니다.";
    }
  }

  if (card.repeat && card.until !== "") {
    if (!isRealDate(card.until)) {
      errors.until = "올바른 날짜를 입력하세요.";
    } else if (isRealDate(card.date) && card.until < card.date) {
      errors.until = "종료일이 시작일보다 빠릅니다.";
    } else if (appliesFrom !== undefined && card.until < appliesFrom) {
      // The edit starts on that date: an end before it would leave nothing to apply it to.
      errors.until = "이후 전부에 적용할 때는 종료일이 고른 날짜보다 빠를 수 없습니다.";
    }
  }

  if (card.repeat && card.freq === "weekly" && card.weekdays.length === 0) {
    errors.weekdays = "요일을 하나 이상 고르세요.";
  }

  if (card.timeMode === "exact" && card.start === "") {
    errors.start = "시작 시각을 입력하세요.";
  }

  // An end at or before the start is not an error: it is on the next day ("밤 10시~새벽 1시"), as the parser
  // reads it and the .ics export writes it.

  return errors;
}

/**
 * Saves confirmed drafts into `items` (same id = replace in place, else append),
 * creating each requested new category once.
 */
export function commitCards(drafts: Draft[], items: Item[], categories: Category[], makeId: () => string): Committed {
  let next = categories;

  const saved = drafts.map(({ id, card }) => {
    if (card.categoryId !== NEW_CATEGORY) {
      return itemFromCard(card, id);
    }

    // The same rule as adding a category anywhere else: an existing name is reused, a new one gets the least-used colour.
    const added = addNamedCategory(next, card.newCategory, makeId());

    // cardErrors does not let a blank new name through.
    if (added === undefined) {
      return itemFromCard(card, id);
    }

    next = added.categories;

    return itemFromCard({ ...card, categoryId: added.id }, id);
  });

  const byId = new Map(saved.map((item) => [item.id, item]));
  const storedIds = new Set(items.map((item) => item.id));

  return {
    items: [...items.map((item) => byId.get(item.id) ?? item), ...saved.filter((item) => !storedIds.has(item.id))],
    categories: next,
  };
}
