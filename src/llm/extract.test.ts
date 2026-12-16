import { describe, expect, test } from "vitest";
import { cardFromParse, NEW_CATEGORY, type Card } from "../domain/card";
import type { Category } from "../domain/item";
import { parseKorean } from "../parse/parseKorean";
import {
  applyExtraction,
  buildPrompt,
  guardExtraction,
  NEW_CATEGORY_CHOICE,
  parseExtraction,
  pickCorrections,
  type Extraction,
} from "./extract";

const today = "2026-10-11";

const categories: Category[] = [
  { id: "work", name: "회사", colorSlot: 1 },
  { id: "meet", name: "약속", colorSlot: 3 },
];

const text = "10월 31일에 김철수와 저녁약속 있음. 서울 어딘가에서 볼 듯? 메뉴는 안 정함";

const card: Card = cardFromParse(parseKorean(text, today), today, categories);

describe("buildPrompt", () => {
  test("names the categories and asks for JSON only; dates stay with code", () => {
    const { system, user } = buildPrompt(text, categories, [], today);

    expect(system).toContain("회사");
    expect(system).toContain("약속");
    expect(system).toContain("JSON");
    expect(system).toContain("날짜");
    expect(user).toContain(text);
  });

  test("the instructions are the same whatever the input or day, so the local server can keep them cached", () => {
    expect(buildPrompt(text, categories, [], today).system).toBe(buildPrompt("", categories, [], "2027-01-01").system);
  });

  test("recent user corrections become examples", () => {
    const { system } = buildPrompt(text, categories, [{ input: "김철수 저녁", category: "약속" }], today);

    expect(system).toContain("김철수 저녁");
  });

  test("a correction naming a category that no longer exists is not an example", () => {
    const { system } = buildPrompt(text, categories, [{ input: "김철수 저녁", category: "모임" }], today);

    expect(system).not.toContain("김철수 저녁");
  });

  test("kind corrections show up in the example", () => {
    const { system } = buildPrompt(text, categories, [{ input: "김철수 저녁", category: "약속", kind: "task" }], today);

    expect(system).toContain('"김철수 저녁" → 분류 "약속", kind "task"');
  });

  test("examples use the user's own category names", () => {
    const { system } = buildPrompt(text, [{ id: "a", name: "직장", colorSlot: 1 }, { id: "b", name: "모임", colorSlot: 2 }], [], today);

    expect(system).toContain('"title":"분기 실적 발표","kind":"event","category":"직장"');
    expect(system).toContain('"title":"민지와 브런치","kind":"event","category":"모임"');
    expect(system).not.toContain('"category":"회사"');
    expect(system).not.toContain("안경");
  });

  test("categories the examples can't fit get labelled defaults instead", () => {
    const { system } = buildPrompt(text, [{ id: "a", name: "가족", colorSlot: 1 }], [], today);

    expect(system).toContain("예시 (분류 목록이 회사, 학교, 약속, 공모전, 개인, 운동일 때):");
    expect(system).toContain('"title":"민지와 브런치","kind":"event","category":"약속"');
  });

  test("the schema limits category to the user's names plus the new-category choice", () => {
    const { schema } = buildPrompt(text, categories, [], today);

    expect(schema.properties.category).toEqual({ enum: ["회사", "약속", NEW_CATEGORY_CHOICE] });
    expect(schema.required).toEqual(["title", "kind", "category"]);
  });
});

describe("pickCorrections", () => {
  const unrelated = Array.from({ length: 30 }, (_, index) => ({ input: `택배 ${index}번 보내기`, category: "회사" }));
  const wedding = { input: "토요일 사촌 결혼식", category: "약속" };

  test("a few recent corrections come first, the same for every input, then old ones sharing a word", () => {
    const picked = pickCorrections([wedding, ...unrelated], "다음 주 일요일 친구 결혼식", today);

    expect(picked).toEqual([...unrelated.slice(-3), wedding]);
    expect(pickCorrections([wedding, ...unrelated], "", today)).toEqual(unrelated.slice(-3));
  });

  test("date words alone do not make corrections similar", () => {
    expect(pickCorrections([wedding, ...unrelated], "토요일 장보기", today)).not.toContainEqual(wedding);
  });
});

describe("parseExtraction", () => {
  test("plain JSON", () => {
    const out = parseExtraction('{"title":"김철수와 저녁 약속","kind":"event","category":"약속","place":"서울 (미정)","note":"메뉴 미정"}');

    expect(out).toEqual({
      title: "김철수와 저녁 약속",
      kind: "event",
      category: "약속",
      place: "서울 (미정)",
      note: "메뉴 미정",
    });
  });

  test("tolerates a markdown fence and surrounding text", () => {
    const out = parseExtraction('네, 결과입니다:\n```json\n{"title":"우편물 발송","kind":"task","category":"회사"}\n```');

    expect(out?.title).toBe("우편물 발송");
    expect(out?.place).toBeUndefined();
  });

  test("garbage or wrong shapes give undefined, never throw", () => {
    expect(parseExtraction("모르겠습니다")).toBeUndefined();
    expect(parseExtraction('{"title": 3}')).toBeUndefined();
  });

  test("the new-category choice becomes the proposed name", () => {
    expect(parseExtraction(`{"title":"동창회","kind":"event","category":"${NEW_CATEGORY_CHOICE}","newCategory":"친구"}`)?.category).toBe("친구");
    expect(parseExtraction(`{"title":"동창회","kind":"event","category":"${NEW_CATEGORY_CHOICE}"}`)).toBeUndefined();
    expect(parseExtraction('{"title":"동창회","kind":"event","category":"약속","newCategory":"친구"}')).toEqual({ title: "동창회", kind: "event", category: "약속" });
  });
});

function guard(input: string, extraction: Extraction, list: Category[] = categories): Extraction {
  return guardExtraction(extraction, input, cardFromParse(parseKorean(input, today), today, list), list, today);
}

/** The guarded title when the model keeps the whole sentence as the title. */
function keptTitle(sentence: string, place?: string): string {
  return guard(`내일 ${sentence}`, { title: sentence, kind: "event", category: "약속", place }).title;
}

describe("guardExtraction", () => {
  test("a title still carrying dates or times falls back to the rule title", () => {
    const input = "내일 오후 3시 팀 회의";

    expect(guard(input, { title: "내일 3시 팀 회의", kind: "event", category: "회사" }).title).toBe("팀 회의");
    expect(guard(input, { title: "팀 회의", kind: "event", category: "회사" }).title).toBe("팀 회의");
  });

  test("a meal word in the title is not a time", () => {
    expect(guard("내일 저녁 7시 강남역에서 민수랑 저녁 약속", { title: "민수랑 저녁 약속", kind: "event", category: "약속" }).title).toBe("민수랑 저녁 약속");
  });

  test("a task ending wins over the model's kind", () => {
    expect(guard("금요일까지 보고서 제출", { title: "보고서 제출", kind: "event", category: "회사" }).kind).toBe("task");
    expect(guard("내일 민수랑 저녁", { title: "민수랑 저녁", kind: "event", category: "약속" }).kind).toBe("event");
  });

  test("a category named in the sentence wins", () => {
    expect(guard("회사 우편물 발송", { title: "우편물 발송", kind: "task", category: "개인" }).category).toBe("회사");
    expect(guard("우편물 발송", { title: "우편물 발송", kind: "task", category: "개인" }).category).toBe("개인");
  });

  test("a category name inside a longer word is not a naming, as in the rules: 고등학교 friends are not 학교", () => {
    const withSchool: Category[] = [...categories, { id: "school", name: "학교", colorSlot: 2 }];

    expect(guard("고등학교 친구들 모임", { title: "고등학교 친구들 모임", kind: "event", category: "약속" }, withSchool).category).toBe("약속");
    expect(guard("학교 과제 제출", { title: "과제 제출", kind: "task", category: "개인" }, withSchool).category).toBe("학교");
  });

  test("a place not written in the sentence is dropped", () => {
    const kept = guard("토요일 한강 러닝", { title: "러닝", kind: "event", category: "약속", place: "한강" });
    const dropped = guard("엄마 선물 사기", { title: "엄마 선물 사기", kind: "task", category: "약속", place: "집" });

    expect(kept.place).toBe("한강");
    expect(dropped.place).toBeUndefined();
  });

  test("a place that is really a date or time is dropped", () => {
    expect(guard("월요일 오전 9시 주간 회의", { title: "주간 회의", kind: "event", category: "회사", place: "월요일 오전 9시" }).place).toBeUndefined();
  });

  test("the place is not said again in the title, whether the model or the rules wrote it", () => {
    const input = "목요일 점심 회사에서 피자 약속";
    const pizza: Extraction = { title: "회사에서 피자 약속", kind: "event", category: "회사", place: "회사" };

    expect(guard(input, pizza)).toMatchObject({ title: "피자 약속", place: "회사" });
    // A date left in the model's title brings back the rules' title, which still says the place.
    expect(guard(input, { ...pizza, title: "목요일 회사에서 피자 약속" })).toMatchObject({ title: "피자 약속", place: "회사" });
    expect(guard("내일 민지랑 성수동에서 브런치", { title: "민지랑 성수동에서 브런치", kind: "event", category: "약속", place: "성수동" }).title).toBe("민지랑 브런치");
  });

  test("the title keeps a place it needs", () => {
    // No place field to say it instead, or not "에서".
    expect(keptTitle("회사에서 피자 약속")).toBe("회사에서 피자 약속");
    expect(keptTitle("한강 러닝", "한강")).toBe("한강 러닝");
    // Part of a longer place.
    expect(keptTitle("회사 앞 김밥집에서 모임", "김밥집")).toBe("회사 앞 김밥집에서 모임");
    // Where it comes from or starts.
    expect(keptTitle("회사에서 온 전화 받기", "회사")).toBe("회사에서 온 전화 받기");
    expect(keptTitle("학교에서 빌린 책 반납", "학교")).toBe("학교에서 빌린 책 반납");
    expect(keptTitle("서울에서 부산까지 이동", "서울")).toBe("서울에서 부산까지 이동");
    expect(keptTitle("서울에서 제주로 이동", "서울")).toBe("서울에서 제주로 이동");
    expect(keptTitle("강남에서 출발", "강남")).toBe("강남에서 출발");
    expect(keptTitle("병원에서 탄 약 먹기", "병원")).toBe("병원에서 탄 약 먹기");
    // "로" that is no destination.
    expect(keptTitle("회사에서 단체로 회식", "회사")).toBe("단체로 회식");
    // Nothing else to call it.
    expect(keptTitle("회사에서", "회사")).toBe("회사에서");
    expect(keptTitle("북한산에서 등산", "북한산")).toBe("등산");
  });

  test("a note that only shares the short title's word stays", () => {
    const hike: Extraction = { title: "북한산에서 등산", kind: "event", category: "약속", place: "북한산", note: "등산화 챙기기" };

    expect(guard("내일 북한산에서 등산. 등산화 챙기기", hike)).toMatchObject({ title: "등산", note: "등산화 챙기기" });
    expect(guard("내일 북한산에서 등산. 등산화 챙기기", { ...hike, title: "등산" }).note).toBe("등산화 챙기기");
    expect(guard("내일 북한산에서 등산", { ...hike, note: "북한산에서 등산" }).note).toBeUndefined();
    expect(guard("내일 북한산에서 등산", { ...hike, note: "등산" }).note).toBeUndefined();
  });

  test("a note that just repeats the title is dropped", () => {
    const input = "이번 주 토요일 엄마 선물 사기";

    expect(guard(input, { title: "엄마 선물 사기", kind: "task", category: "약속", note: input }).note).toBeUndefined();
    expect(guard(input, { title: "엄마 선물 사기", kind: "task", category: "약속", note: "포장 부탁" }).note).toBe("포장 부탁");
  });
});

describe("applyExtraction", () => {
  const extraction: Extraction = {
    title: "김철수와 저녁 약속",
    kind: "event",
    category: "약속",
    place: "서울 (미정)",
    note: "메뉴 미정",
  };

  test("fills title, kind, category, place and note; dates and times untouched", () => {
    const next = applyExtraction(card, extraction, categories, []);

    expect(next.title).toBe("김철수와 저녁 약속");
    expect(next.categoryId).toBe("meet");
    expect(next.place).toBe("서울 (미정)");
    expect(next.note).toBe("메뉴 미정");
    expect(next.flags).toContain("placeGuessed");
    expect(next.date).toBe(card.date);
    expect(next.timeMode).toBe(card.timeMode);
  });

  test("a kind or category the model changed from the rules' guess is badged; one it kept is not", () => {
    const changed = applyExtraction({ ...card, kind: "task", categoryId: "work" }, extraction, categories, []);
    const kept = applyExtraction({ ...card, kind: "event", categoryId: "meet", place: "서울 (미정)" }, extraction, categories, []);

    expect(changed.flags).toEqual(expect.arrayContaining(["kindGuessed", "categoryGuessed", "placeGuessed"]));
    expect(kept.flags).not.toContain("kindGuessed");
    expect(kept.flags).not.toContain("categoryGuessed");
    expect(kept.flags).not.toContain("placeGuessed");
  });

  test("an unknown category becomes a proposed new one", () => {
    const next = applyExtraction(card, { ...extraction, category: "친구" }, categories, []);

    expect(next.categoryId).toBe(NEW_CATEGORY);
    expect(next.newCategory).toBe("친구");
  });

  test("fields the user already edited are left alone", () => {
    const next = applyExtraction({ ...card, title: "내가 고친 제목" }, extraction, categories, ["title"]);

    expect(next.title).toBe("내가 고친 제목");
    expect(next.place).toBe("서울 (미정)");
  });

  test("applying twice is harmless (no duplicate flags)", () => {
    const once = applyExtraction(card, extraction, categories, []);

    expect(applyExtraction(once, extraction, categories, [])).toEqual(once);
  });

  test("an undated card stays undated even if the model says task", () => {
    const next = applyExtraction({ ...card, kind: "undated" }, { ...extraction, kind: "task" }, categories, []);

    expect(next.kind).toBe("undated");
  });
});
