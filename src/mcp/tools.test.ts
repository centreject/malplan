import { describe, expect, test } from "vitest";
import { boardWrites, type Board } from "../storage/board";
import { MemoryBackend, SyncStore } from "../storage/store";
import { addSchedule, completeTask, deleteSchedule, editSchedule, findSchedule, listSchedule, loadBoard, previewSchedule, uncompleteTask } from "./tools";

// 2026-10-05 is a Monday.
const today = "2026-10-05";

const empty: Board = { items: [], categories: [{ id: "work", name: "회사", colorSlot: 1 }], tabs: [] };

async function seeded(): Promise<{ store: SyncStore; board: Board; backend: MemoryBackend }> {
  const backend = new MemoryBackend();
  const app = new SyncStore(backend, "app", () => 1);

  await app.load();
  await app.setMany(boardWrites({ items: [], categories: [], tabs: [] }, empty));

  let clock = 100;
  const store = new SyncStore(backend, "mcp", () => clock++);

  return { store, board: await loadBoard(store), backend };
}

describe("mcp tools", () => {
  test("preview reads dates with the app's parser and saves nothing", async () => {
    const { store, board, backend } = await seeded();

    expect(previewSchedule(board, "내일 오후 3시 회사 회의", today)).toBe("저장하면: 회사 회의 · 10/6(화) · 15:00 · 회사 · 일정");
    expect(previewSchedule(board, "", today)).toMatch(/^저장할 수 없습니다/);
    expect([...backend.files.keys()]).not.toContain("log-mcp.jsonl");
    expect(store.errors).toEqual([]);
  });

  test("add writes to the server's own log, and the app sees it on its next load", async () => {
    const { store, board, backend } = await seeded();
    const saved = await addSchedule(store, board, "금요일까지 보고서 제출", today, () => "t1");

    expect(saved.text).toBe("저장했습니다: 보고서 제출 · 10/9(금) · 아무때나 · 회사 · 할 일 id=t1");
    expect([...backend.files.keys()]).toContain("log-mcp.jsonl");

    const app = await loadBoard(new SyncStore(backend, "app", () => 999));

    expect(app.items.map((i) => i.title)).toEqual(["보고서 제출"]);
  });

  test("list, find and complete", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "수요일까지 보고서 제출", today, () => "t1");

    expect(listSchedule(next, today, 7)).toContain("10/7(수)\n  - 아무때나 보고서 제출 [회사] (할 일) id=t1");
    expect(listSchedule(next, "2026-11-01", 3)).toBe("11/1(일)부터 3일 동안 일정이 없습니다.");
    expect(findSchedule(next, "보고서", today)).toContain("id=t1");

    const done = await completeTask(store, next, "t1", undefined);

    expect(done.text).toBe("완료했습니다: 보고서 제출 (10/7(수))");
    expect(listSchedule(done.next, today, 7)).toContain("(완료)");
    expect((await completeTask(store, done.next, "nope", undefined)).text).toMatch(/^그 id의 할 일이 없습니다/);
  });
  test("a sentence with nothing to save writes nothing", async () => {
    const { store, board, backend } = await seeded();
    const saved = await addSchedule(store, board, "", today, () => "x");

    expect(saved.text).toMatch(/^저장하지 않았습니다/);
    expect(saved.next).toBe(board);
    expect([...backend.files.keys()]).not.toContain("log-mcp.jsonl");
  });

  test("complete refuses an event and an unknown id, and writes nothing", async () => {
    const { store, board, backend } = await seeded();
    const { next } = await addSchedule(store, board, "내일 오후 3시 치과", today, () => "e1");
    const before = backend.files.get("log-mcp.jsonl");

    for (const id of ["e1", "missing"]) {
      const result = await completeTask(store, next, id, undefined);

      expect(result.text).toMatch(/^그 id의 할 일이 없습니다/);
      expect(result.next).toBe(next);
    }

    expect(backend.files.get("log-mcp.jsonl")).toBe(before);
  });

  test("a repeating task needs the date, and is done for that date only, as the app sees it", async () => {
    const { store, board, backend } = await seeded();
    // Every Monday from today (2026-10-05).
    const { next } = await addSchedule(store, board, "매주 월요일 분리수거 하기", today, () => "r1");

    expect((await completeTask(store, next, "r1", undefined)).text).toBe("반복 할 일은 완료할 날짜(date)가 필요합니다.");

    const done = await completeTask(store, next, "r1", "2026-10-12");
    const app = await loadBoard(new SyncStore(backend, "app", () => 999_999));

    expect(done.text).toBe("완료했습니다: 분리수거 하기 (10/12(월))");
    expect(listSchedule(app, today, 15)).toContain("10/12(월)\n  - 아무때나 분리수거 하기 [회사] (완료)");
    expect(listSchedule(app, today, 15)).toContain("10/19(월)\n  - 아무때나 분리수거 하기 [회사] (할 일)");
    expect((await completeTask(store, done.next, "r1", "2026-10-12")).text).toBe("이미 완료된 할 일입니다: 분리수거 하기");
  });

  test("a range task is done on its last day; an undated one just once", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "10월 6일부터 10월 9일까지 보고서 작성하기", today, () => "g1");
    const ranged = await completeTask(store, next, "g1", undefined);

    expect(ranged.text).toBe("완료했습니다: 보고서 작성하기 (10/9(금))");

    const { next: withUndated } = await addSchedule(store, ranged.next, "언젠가 책장 정리하기", today, () => "u1");
    const undated = await completeTask(store, withUndated, "u1", "2026-10-20");

    expect(undated.text).toMatch(/^완료했습니다: .*책장 정리하기$/);
    expect(undated.next.items.find((i) => i.id === "u1")?.done).toEqual(["done"]);
  });

  test("a repeating task is completed only on a date it falls on", async () => {
    const { store, board } = await seeded();
    // Every Monday; 2026-10-06 is a Tuesday.
    const { next } = await addSchedule(store, board, "매주 월요일 분리수거 하기", today, () => "r1");
    const wrong = await completeTask(store, next, "r1", "2026-10-06");

    expect(wrong.text).toMatch(/^그 날짜에는 이 할 일이 없습니다/);
    expect(wrong.next).toBe(next);
    expect((await completeTask(store, next, "r1", "2026-10-12")).text).toBe("완료했습니다: 분리수거 하기 (10/12(월))");
  });

  test("uncomplete takes a done mark off, for that date only", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "매주 월요일 분리수거 하기", today, () => "r1");
    const done = await completeTask(store, next, "r1", "2026-10-12");

    expect((await uncompleteTask(store, done.next, "r1", "2026-10-19")).text).toBe("완료된 할 일이 아닙니다: 분리수거 하기 (10/19(월))");

    const undone = await uncompleteTask(store, done.next, "r1", "2026-10-12");

    expect(undone.text).toBe("완료를 취소했습니다: 분리수거 하기 (10/12(월))");
    expect(undone.next.items[0]?.done).toEqual([]);
  });

  test("edit previews first and saves only with save", async () => {
    const { store, board, backend } = await seeded();
    const { next } = await addSchedule(store, board, "내일 오후 3시 치과", today, () => "e1");
    const before = backend.files.get("log-mcp.jsonl");
    const preview = await editSchedule(store, next, { id: "e1", text: "하루 미뤄", date: undefined, save: false }, today, () => "x");

    expect(preview.text).toMatch(/^바꾸면: 치과 — .*10\/7/);
    expect(backend.files.get("log-mcp.jsonl")).toBe(before);

    const saved = await editSchedule(store, next, { id: "e1", text: "하루 미뤄", date: undefined, save: true }, today, () => "x");
    const app = await loadBoard(new SyncStore(backend, "app", () => 999_999));

    expect(saved.text).toMatch(/^바꿨습니다: 치과/);
    expect(app.items[0]?.when).toEqual({ kind: "single", date: "2026-10-07" });
    expect((await editSchedule(store, next, { id: "e1", text: "음", date: undefined, save: true }, today, () => "x")).text).toMatch(/^바꿀 내용을 찾지 못했습니다/);
  });

  test("a completed task stays completed when its date is moved", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "수요일까지 보고서 제출", today, () => "t1");
    const done = await completeTask(store, next, "t1", undefined);
    const moved = await editSchedule(store, done.next, { id: "t1", text: "하루 미뤄", date: undefined, save: true }, today, () => "x");

    expect(moved.next.items[0]).toMatchObject({ when: { kind: "single", date: "2026-10-08" }, done: ["2026-10-08"] });
  });

  test("moving one occurrence of a repeating item needs its date and leaves the rest", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "매주 월요일 오후 3시 회의", today, () => "r1");

    expect((await editSchedule(store, next, { id: "r1", text: "하루 미뤄", date: undefined, save: true }, today, () => "one")).text).toMatch(/date를 주세요/);

    const moved = await editSchedule(store, next, { id: "r1", text: "하루 미뤄", date: "2026-10-12", save: true }, today, () => "one");

    expect(listSchedule(moved.next, today, 15)).toContain("10/13(화)\n  - 15:00 회의");
    expect(listSchedule(moved.next, today, 15)).not.toContain("10/12(월)");
    expect(listSchedule(moved.next, today, 15)).toContain("10/19(월)\n  - 15:00 회의");
  });

  test("delete: a one-off at once, a repeating item only with a scope", async () => {
    const { store, board } = await seeded();
    const { next } = await addSchedule(store, board, "내일 오후 3시 치과", today, () => "e1");
    const gone = await deleteSchedule(store, next, { id: "e1", date: undefined, scope: undefined });

    expect(gone.text).toBe("삭제했습니다: 치과");
    expect(gone.next.items).toEqual([]);

    const { next: series } = await addSchedule(store, gone.next, "매주 월요일 오후 3시 회의", today, () => "r1");

    expect((await deleteSchedule(store, series, { id: "r1", date: undefined, scope: undefined })).text).toMatch(/^반복 일정입니다/);

    const one = await deleteSchedule(store, series, { id: "r1", date: "2026-10-12", scope: "this" });

    expect(one.text).toBe("삭제했습니다: 회의 (10/12(월)만)");
    expect(listSchedule(one.next, today, 15)).not.toContain("10/12(월)");
    expect(listSchedule(one.next, today, 15)).toContain("10/19(월)");
  });
});

describe("edit_schedule, review fixes (2026-11-19)", () => {
  test("a new date moves a range whole", async () => {
    const { store, board } = await seeded();
    const trip = { id: "r1", title: "여행", kind: "event" as const, categoryId: "work", when: { kind: "range" as const, start: "2026-10-20", end: "2026-10-22" }, time: { kind: "anytime" as const }, done: [] };
    const next = { ...board, items: [trip] };

    await store.setMany(boardWrites(board, next));
    const saved = await editSchedule(store, next, { id: "r1", text: "10월 25일로", date: undefined, save: true }, today, () => "x");

    expect(saved.next.items[0]?.when).toEqual({ kind: "range", start: "2026-10-25", end: "2026-10-27" });
  });
});

describe("guesses are passed on (2026-12-25)", () => {
  test("preview and add say what the parser guessed, so the assistant can ask", async () => {
    const { store, board } = await seeded();

    expect(previewSchedule(board, "2월 30일 모임", today)).toBe("저장하면: 2월 30일 모임 · 10/5(월) · 미정 · 회사 · 일정 · 추정: 날짜 확인");
    expect(previewSchedule(board, "3시 회의", today)).toMatch(/ · 추정: 오후로 해석함$/);
    expect(previewSchedule(board, "1월 3일 신년회", today)).toMatch(/ · 추정: 내년으로 해석함$/);
    expect(previewSchedule(board, "내일 오후 3시 회의", today)).not.toContain("추정");
    expect(previewSchedule(board, "내일부터 매일 약 먹기", today)).toContain(" · 매일 (10/6부터) · ");
    expect((await addSchedule(store, board, "2월 30일 모임", today, () => "f1")).text).toBe("저장했습니다: 2월 30일 모임 · 10/5(월) · 미정 · 회사 · 일정 · 추정: 날짜 확인 id=f1");
  });
});

describe("one sentence with several items (2026-12-31)", () => {
  const two = "내일 오후 3시 회사 회의, 금요일 치과";

  test("comes in as the app's input box would split it", async () => {
    const { store, board } = await seeded();
    const ids = ["a", "b"];

    expect(previewSchedule(board, two, today)).toBe("저장하면 2개:\n- 회사 회의 · 10/6(화) · 15:00 · 회사 · 일정\n- 치과 · 10/9(금) · 미정 · 회사 · 일정");

    const saved = await addSchedule(store, board, two, today, () => ids.shift() ?? "x");

    expect(saved.text).toBe("저장했습니다 2개:\n- 회사 회의 · 10/6(화) · 15:00 · 회사 · 일정 id=a\n- 치과 · 10/9(금) · 미정 · 회사 · 일정 id=b");
    expect((await loadBoard(store)).items.map((item) => item.title).toSorted()).toEqual(["치과", "회사 회의"]);
  });
});
