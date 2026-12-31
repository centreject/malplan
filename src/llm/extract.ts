// The LLM's one job: title, kind, category, place and note for one parsed part.
// Dates, times and recurrence never come from the model; code already computed them.
import * as v from "valibot";
import { guessKind, NEW_CATEGORY, type Card, type CardFlag } from "../domain/card";
import { CATEGORY_KINDS, namedIn } from "../domain/categoryKinds";
import type { IsoDate } from "../domain/date";
import type { Category } from "../domain/item";
import { hasDateOrTime } from "../parse/parseKorean";

/** The category the model picks when none of the user's fit; the name it proposes goes in "newCategory". */
export const NEW_CATEGORY_CHOICE = "새 분류";

const ReplySchema = v.object({
  title: v.pipe(v.string(), v.trim(), v.minLength(1)),
  kind: v.picklist(["event", "task"]),
  category: v.pipe(v.string(), v.trim(), v.minLength(1)),
  newCategory: v.optional(v.pipe(v.string(), v.trim())),
  place: v.optional(v.pipe(v.string(), v.trim())),
  note: v.optional(v.pipe(v.string(), v.trim())),
});

export type Extraction = Omit<v.InferOutput<typeof ReplySchema>, "newCategory">;

/** A past fix the user made, fed back as an example. Older stored fixes have no kind. */
export type Correction = { input: string; category: string; kind?: "event" | "task" | undefined };

/** Card fields the user has touched in the dialog; the model never overwrites them. */
export type EditedField = "title" | "kind" | "categoryId" | "place" | "note";

type SchemaField = { type: "string" | "boolean" } | { enum: string[] };

/** JSON schema of the reply, sent as llama-server's response_format so the category can only be a listed one. */
export type ReplyJsonSchema = {
  type: "object";
  properties: {
    title: SchemaField;
    kind: SchemaField;
    category: SchemaField;
    /** Extraction only: an edit never makes a category or guesses a place. */
    newCategory?: SchemaField;
    place: SchemaField;
    note: SchemaField;
  };
  required: string[];
};

export type Prompt = { system: string; user: string; schema: ReplyJsonSchema };

/** Words that say nothing about the topic: times of day, repeats, and verb stubs. */
const GENERIC_WORDS = new Set(["매일", "매주", "매월", "매년", "오전", "오후", "아침", "점심", "저녁", "하기", "가기", "사기", "보기", "준비", "정리", "확인"]);

/** Hangul words of 2+ letters that say what the text is about: no date or time words, no generic ones. */
function topicWords(text: string, today: IsoDate): string[] {
  return (text.match(/[가-힣]{2,}/g) ?? []).filter((word) => !GENERIC_WORDS.has(word) && !hasDateOrTime(word, today));
}

/** topicWords of the kept fixes, at most 100: each was parsed word by word again on every focus and every Enter. */
const fixWords = new Map<string, string[]>();

function topicWordsOfFix(input: string, today: IsoDate): string[] {
  const words = fixWords.get(input) ?? topicWords(input, today);

  fixWords.set(input, words);

  return words;
}

/** Equal words, or one starting with the other ("결혼식" / "결혼식장"), so attached particles still match. */
function sharesWord(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => x.startsWith(y) || y.startsWith(x)));
}

const SIMILAR_CORRECTIONS = 5;

const RECENT_CORRECTIONS = 3;

/**
 * The few most recent fixes, then the latest others sharing a word with the input. Recent first: they are the same
 * for every input, so the local server keeps them in its cached prompt prefix and only the similar ones are new.
 */
export function pickCorrections(corrections: Correction[], input: string, today: IsoDate): Correction[] {
  const words = topicWords(input, today);
  const recent = corrections.slice(-RECENT_CORRECTIONS);
  const similar = corrections.filter((c) => !recent.includes(c) && sharesWord(words, topicWordsOfFix(c.input, today))).slice(-SIMILAR_CORRECTIONS);

  return [...recent, ...similar];
}

export function replySchema(categories: Category[]): ReplyJsonSchema {
  const text: SchemaField = { type: "string" };

  return {
    type: "object",
    properties: {
      title: text,
      kind: { enum: ["event", "task"] },
      category: { enum: [...categories.map((c) => c.name), NEW_CATEGORY_CHOICE] },
      newCategory: text,
      place: text,
      note: text,
    },
    required: ["title", "kind", "category"],
  };
}

type PromptExample = { names: string[]; input: string; title: string; kind: "event" | "task"; place?: string; note?: string };

/** Each example fits a kind of category; `names` are what users call it (shared with the rules), the first being the usual name. */
const PROMPT_EXAMPLES: PromptExample[] = [
  { names: CATEGORY_KINDS.work.names, input: "내일 오후 3시 본사 3층에서 분기 실적 발표", title: "분기 실적 발표", kind: "event", place: "본사 3층" },
  { names: CATEGORY_KINDS.work.names, input: "목요일까지 협력사에 계약서 보내기", title: "협력사에 계약서 보내기", kind: "task" },
  { names: CATEGORY_KINDS.school.names, input: "수요일까지 경제학 레포트 제출", title: "경제학 레포트 제출", kind: "task" },
  { names: CATEGORY_KINDS.meet.names, input: "토요일 점심 민지랑 성수동에서 브런치. 예약은 내가", title: "민지와 브런치", kind: "event", place: "성수동", note: "예약은 내가" },
  { names: CATEGORY_KINDS.contest.names, input: "다음 달 3일 창업 공모전 접수 마감", title: "창업 공모전 접수 마감", kind: "task" },
  { names: CATEGORY_KINDS.personal.names, input: "주말에 안경 맞추러 가기", title: "안경 맞추기", kind: "task" },
  // Household bills are personal, not work: the local model filed 월세 and 전기요금 under 회사.
  { names: CATEGORY_KINDS.personal.names, input: "10일까지 통신비 내기", title: "통신비 내기", kind: "task" },
  { names: CATEGORY_KINDS.exercise.names, input: "매주 화목 저녁 수영 강습 수영복 챙기기", title: "수영 강습", kind: "event", note: "수영복 챙기기" },
];

function exampleLine({ input, title, kind, place, note }: PromptExample, category: string): string {
  return `"${input}" → ${JSON.stringify({ title, kind, category, place, note })}`;
}

/** Examples in the user's own category names. Too few matches would skew the model, so those get the labelled defaults. */
function promptExamples(categories: Category[]): string[] {
  const fitted = PROMPT_EXAMPLES.flatMap((example) => {
    const name = example.names.find((n) => categories.some((c) => c.name === n));

    return name === undefined ? [] : [exampleLine(example, name)];
  });

  if (fitted.length >= 2) {
    return ["예시:", ...fitted];
  }

  const usual = [...new Set(PROMPT_EXAMPLES.flatMap((example) => example.names.slice(0, 1)))];

  return [
    `예시 (분류 목록이 ${usual.join(", ")}일 때):`,
    ...PROMPT_EXAMPLES.map((example) => exampleLine(example, example.names[0] ?? "")),
  ];
}

export function buildPrompt(
  input: string,
  categories: Category[],
  corrections: Correction[],
  today: IsoDate,
): Prompt {
  // A category renamed or deleted since the correction would be taught back as a new category: skip those.
  const current = corrections.filter((c) => categories.some((category) => category.name === c.category));

  const examples = pickCorrections(current, input, today)
    .map((c) => `- "${c.input}" → 분류 "${c.category}"` + (c.kind === undefined ? "" : `, kind "${c.kind}"`))
    .join("\n");

  const system = [
    "너는 한국어 일정 문장에서 정보를 뽑는 도우미다.",
    "날짜·시간·반복은 이미 코드가 계산했으니 절대 다루지 마라.",
    "JSON 객체 하나만 출력하라. 설명이나 다른 글은 쓰지 마라. 모든 값은 한국어로 쓴다.",
    '- "title": 짧은 제목. 날짜·시간·반복 표현은 뺀다. 함께하는 사람이 있으면 제목에 넣는다("김철수와 저녁 약속").',
    '- "kind": 정해진 때에 가거나 만나거나 참석하는 것은 "event", 끝내야 하는 일은 "task".',
    `- "category": 분류 목록 중 하나를 그대로 쓴다. 정말 맞는 것이 없을 때만 "${NEW_CATEGORY_CHOICE}"라고 쓰고 "newCategory"에 새 이름(2~4글자).`,
    '- "place": 문장에 장소가 적혀 있을 때만 그 말 그대로. 제목에 들어간 장소도 쓴다("한강 러닝" → "한강", "약국 들러서 약 사기" → "약국"). 없으면 이 필드를 빼라. 장소를 지어내지 마라.',
    '- "note": 제목에 못 담은 중요한 정보만(준비물, 거리 등). 없으면 이 필드를 빼라.',
    "분류 목록: " + categories.map((c) => c.name).join(", "),
    "분류는 문장의 상대와 활동에 가장 구체적으로 맞는 것을 고른다. '개인'처럼 넓은 분류는 다른 분류가 모두 맞지 않을 때만 쓴다.",
    ...promptExamples(categories),
    examples === "" ? "" : "사용자가 예전에 고친 예:\n" + examples,
  ]
    .filter((line) => line !== "")
    .join("\n");

  return { system, user: input, schema: replySchema(categories) };
}

/** First {...} block in a model reply (code fences and chatter around it ignored), validated. Unusable gives undefined. */
export function parseReplyJson<S extends v.GenericSchema>(reply: string, schema: S): v.InferOutput<S> | undefined {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");

  if (start === -1 || end <= start) {
    return undefined;
  }

  try {
    const parsed = v.safeParse(schema, JSON.parse(reply.slice(start, end + 1)));

    return parsed.success ? parsed.output : undefined;
  } catch {
    return undefined;
  }
}

export function parseExtraction(reply: string): Extraction | undefined {
  const parsed = parseReplyJson(reply, ReplySchema);

  if (parsed === undefined) {
    return undefined;
  }

  const { newCategory, ...extraction } = parsed;

  if (extraction.category !== NEW_CATEGORY_CHOICE) {
    return extraction;
  }

  // A new category with no name is unusable; the rules' card stands.
  return newCategory === undefined || newCategory === "" ? undefined : { ...extraction, category: newCategory };
}

/** After "X에서": where something comes from or a route starts, not where the event is ("회사에서 온 전화", "서울에서 부산까지"). */
const FROM_PLACE = /^(?:(?:산|준|탄|만든|[가-힣]*(?:온|한|된|은|는|린|낸|던))\s|(?:출발|[가-힣]+까지)(?:\s|$)|[가-힣]+로\s+(?:이동|출발|가기|복귀|이사|출장|여행))/;

/** What may stand before the place and still leave a whole title: nothing, or who it is with ("민지랑 성수동에서 브런치"). */
const BEFORE_PLACE = /^$|(?:랑|와|과|하고|같이|함께)\s+$/;

/** The title without "<place>에서", which the place field already says: "회사에서 피자 약속" → "피자 약속". */
function withoutPlace(title: string, place: string): string {
  const phrase = `${place}에서 `;
  const at = title.indexOf(phrase);
  const before = title.slice(0, Math.max(at, 0));
  const after = title.slice(at + phrase.length).trim();

  return at === -1 || after === "" || !BEFORE_PLACE.test(before) || FROM_PLACE.test(after) ? title : before + after;
}

/** A one-word title is in many a useful note ("검진" / "검진 전 금식"), so only the same text again repeats it. */
function repeatsTitle(note: string, title: string, input: string): boolean {
  return note === title || note === input.trim() || (title.includes(" ") && note.includes(title));
}

/**
 * Rules overrule the model where they are surer: a title still holding dates, a task ending,
 * a category named in the sentence,
 * a place the sentence never mentions (or that is a date), a title or a note that repeats what another field says.
 */
export function guardExtraction(
  extraction: Extraction,
  input: string,
  ruleCard: Card,
  categories: Category[],
  today: IsoDate,
): Extraction {
  // Named as the rules see it: at a word's start, so "고등학교" does not name 학교.
  const named = categories.find((c) => namedIn(input, c.name));
  const { place, note, ...rest } = extraction;

  const guarded: Extraction = {
    ...rest,
    title: hasDateOrTime(extraction.title, today) ? ruleCard.title : extraction.title,
    kind: guessKind(ruleCard.title) === "task" ? "task" : extraction.kind,
    category: named?.name ?? extraction.category,
  };

  // Before the place is cut: "등산" alone would also be found in "등산화 챙기기".
  const fullTitle = guarded.title;

  if (place !== undefined && place !== "" && input.includes(place) && !hasDateOrTime(place, today)) {
    guarded.place = place;
    guarded.title = withoutPlace(guarded.title, place);
  }

  if (note !== undefined && note !== guarded.title && !repeatsTitle(note, fullTitle, input)) {
    guarded.note = note;
  }

  return guarded;
}

/** Merge the model's answer into the card, skipping fields the user already edited. */
export function applyExtraction(card: Card, extraction: Extraction, categories: Category[], edited: EditedField[]): Card {
  const next: Card = { ...card };
  const keep = (field: EditedField) => edited.includes(field);

  if (!keep("title")) {
    next.title = extraction.title;
  }

  // "Undated" is a date decision the parser made; the model only splits event vs task.
  if (!keep("kind") && card.kind !== "undated") {
    next.kind = extraction.kind;
  }

  if (!keep("categoryId")) {
    const existing = categories.find((c) => c.name === extraction.category);

    next.categoryId = existing?.id ?? NEW_CATEGORY;
    next.newCategory = existing === undefined ? extraction.category : "";
  }

  // Where the model overruled the rules, the confirm screen badges the choice as a guess.
  const guessed: CardFlag[] = [];

  if (next.kind !== card.kind) {
    guessed.push("kindGuessed");
  }

  if (next.categoryId !== card.categoryId) {
    guessed.push("categoryGuessed");
  }

  next.flags = [...card.flags.filter((flag) => !guessed.includes(flag)), ...guessed];

  if (!keep("place") && extraction.place !== undefined && extraction.place !== "") {
    next.place = extraction.place;
  }

  if (next.place !== card.place && !next.flags.includes("placeGuessed")) {
    next.flags = [...next.flags, "placeGuessed"];
  }

  if (!keep("note") && extraction.note !== undefined && extraction.note !== "") {
    next.note = extraction.note;
  }

  return next;
}
