import { CornerDownLeft, LayoutGrid, ListChecks, Search, Settings } from "lucide-react";
import { useState } from "react";
import type { IsoDate } from "../domain/date";
import { splitInput } from "../domain/card";
import { parseKorean } from "../parse/parseKorean";
import { parseSummary } from "./format";

type TopBarProps = {
  today: IsoDate;
  /** Minutes after midnight now, for "10분 후" in the preview line. */
  nowMinutes: number;
  /** Changes when the typed sentence was saved: the input empties. */
  clearKey: number;
  /** The input got focus: a good moment to start the local AI. */
  onFocus: () => void;
  /** Opens the confirm screen for the typed text. */
  onSubmit: (text: string) => void;
  onSettings: () => void;
  onSearch: () => void;
  /** The list page is showing; the button then leads back to the board. */
  listOpen: boolean;
  onList: () => void;
};

export function TopBar({ today, nowMinutes, clearKey, onFocus, onSubmit, onSettings, onSearch, listOpen, onList }: TopBarProps) {
  // The text lives here, not in App: a keystroke re-renders this bar only, not the three panes.
  const [text, setText] = useState("");
  const [cleared, setCleared] = useState(clearKey);

  if (cleared !== clearKey) {
    setCleared(clearKey);
    setText("");
  }

  // Several items in one line open several cards: the preview says so instead of reading it as one.
  const pieces = text.trim() === "" ? [] : splitInput(text, today, nowMinutes);
  const summary = pieces.length === 0 ? "" : pieces.length > 1 ? `일정 ${pieces.length}개` : parseSummary(parseKorean(text, today, nowMinutes), today);

  return (
    <header className="top-bar">
      <span className="brand">malplan</span>

      <form
        className="quick-add"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(text);
        }}
      >
        <label className="visually-hidden" htmlFor="quick-add-input">
          일정을 문장으로 입력
        </label>
        <input
          id="quick-add-input"
          className="quick-add-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={onFocus}
          placeholder="예: 12월 28일까지 매주 수요일 오후 4시 회사 우편물 발송"
          autoComplete="off"
        />
        <button
          type="submit"
          className="quick-add-submit"
          aria-label={text.trim() === "" ? "빈 양식으로 직접 입력" : "확인 화면 열기"}
          title={text.trim() === "" ? "빈 양식으로 직접 입력" : "확인 화면 열기"}
        >
          <CornerDownLeft size={16} strokeWidth={2} />
        </button>
        <output className="quick-add-preview" htmlFor="quick-add-input" aria-live="polite">
          {summary}
        </output>
      </form>

      <div className="top-actions">
        <button
          type="button"
          className="icon-button settings-button"
          onClick={onList}
          aria-label={listOpen ? "보드로 돌아가기" : "목록 보기"}
          title={listOpen ? "보드로 돌아가기" : "목록 보기 (모든 할 일, 주기적 일정)"}
        >
          {listOpen ? <LayoutGrid size={20} strokeWidth={2} /> : <ListChecks size={20} strokeWidth={2} />}
        </button>
        <button type="button" className="icon-button settings-button" onClick={onSearch} aria-label="검색 (Ctrl+F)" title="검색 (Ctrl+F)">
          <Search size={20} strokeWidth={2} />
        </button>
        <button type="button" className="icon-button settings-button" onClick={onSettings} aria-label="설정">
          <Settings size={20} strokeWidth={2} />
        </button>
      </div>
    </header>
  );
}
