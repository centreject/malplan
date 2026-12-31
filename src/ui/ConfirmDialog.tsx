import { CircleAlert, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { categoryClass } from "../domain/categories";
import { NEW_CATEGORY, cardErrors, lunarSeed, repeatSeed, type Card, type CardErrors, type CardKind, type Draft, type RepeatFreq } from "../domain/card";
import { nextLunarDate } from "../domain/recurrence";
import { isRealDate, type IsoDate, type Weekday } from "../domain/date";
import type { Category, ItemTime } from "../domain/item";
import { NO_REMINDER } from "../domain/reminders";
import type { SeriesScope } from "../domain/series";
import type { Slot } from "../parse/parseKorean";
import { applyExtraction, type EditedField, type Extraction } from "../llm/extract";
import { GUESS_TEXT, REMINDER_LEADS, SLOT_NAMES, WEEKDAY_NAMES, leadText, monthDayLabel, shortDate } from "./format";

type ConfirmDialogProps = {
  /** Cards to start from: parsed input (new) or one existing item (edit). */
  drafts: Draft[];
  /** Edit mode: shows 삭제 and the recurring-scope note. */
  editing: boolean;
  categories: Category[];
  /** The occurrence that was clicked; enables the 이 일정만 / 이후 전부 / 전체 choice for a series. */
  occurrence?: IsoDate | undefined;
  onConfirm: (drafts: Draft[], scope: SeriesScope) => void;
  onDelete: (id: string, scope: SeriesScope) => void;
  onCancel: () => void;
  /** AI results by draft id; merged into fields the user hasn't touched. */
  extractions?: ReadonlyMap<string, Extraction> | undefined;
  /** One-line AI status ("AI가 정리하는 중…", errors). */
  aiNote?: string | undefined;
};

const KINDS: [CardKind, string][] = [["event", "일정"], ["task", "할 일"], ["undated", "날짜 없는 할 일"]];

const TIME_MODES: [ItemTime["kind"], string][] = [
  ["exact", "정확한 시각"], ["slot", "시간대"], ["undecided", "미정"], ["anytime", "아무때나"],
];

const FREQS: [RepeatFreq, string][] = [
  ["daily", "매일"], ["weekly", "매주"],
  ["monthlyDay", "매월 (N일)"], ["monthlyNth", "매월 (N번째·마지막 X요일)"], ["yearly", "매년"],
  ["lunarYearly", "매년 (음력)"],
];

/** "2주마다", "3개월마다": the unit for the interval field. */
const INTERVAL_UNITS: Record<RepeatFreq, string> = {
  daily: "일",
  weekly: "주",
  monthlyDay: "개월",
  monthlyNth: "개월",
  yearly: "년",
  lunarYearly: "년",
};

const NTHS: [number, string][] = [[1, "첫째"], [2, "둘째"], [3, "셋째"], [4, "넷째"], [-1, "마지막"]];

const SLOTS: Slot[] = ["morning", "lunch", "dinner", "night"];

const REMINDERS: [string, string][] = [
  ["", "기본 (알림 설정)"],
  [String(NO_REMINDER), "없음"],
  ...[...REMINDER_LEADS, 1440].map((lead): [string, string] => [String(lead), leadText(lead)]),
];

/**
 * A lead set elsewhere (MCP, an older version) stays a visible choice instead of the select showing another one.
 * Undecided items have no time to lead: only the morning summary, on or off.
 */
function reminderChoices(current: number | undefined, undecided: boolean): [string, string][] {
  const choices = undecided ? REMINDERS.slice(0, 2) : REMINDERS;

  return current === undefined || choices.some(([value]) => value === String(current))
    ? choices
    : [...choices, [String(current), leadText(current)]];
}

const WEEKDAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** Fields whose manual edits the AI must not overwrite. */
const TRACKED: EditedField[] = ["title", "kind", "categoryId", "place", "note"];

const SCOPES: [SeriesScope, string][] = [["this", "이 일정만"], ["future", "이후 전부"], ["all", "전체"]];

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);

const MONTHS = DAYS.slice(0, 12);

/** A lunar month has 29 or 30 days. */
const LUNAR_DAYS = DAYS.slice(0, 30);

/** The confirm screen (= edit screen): one card per parsed part, saved only on 확인. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { drafts: initial, editing, categories, occurrence, onConfirm, onDelete, onCancel, extractions, aiNote } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [stored, setDrafts] = useState(initial);
  const [edited, setEdited] = useState<Record<string, EditedField[]>>({});

  // AI answers arrive after the dialog opens; show them merged, without overwriting the user's edits.
  const drafts = stored.map((draft) => {
    const extraction = extractions?.get(draft.id);

    return extraction === undefined
      ? draft
      : { id: draft.id, card: applyExtraction(draft.card, extraction, categories, edited[draft.id] ?? []) };
  });

  const [scope, setScope] = useState<SeriesScope>(occurrence === undefined ? "all" : "this");

  useEffect(() => {
    if (dialog.current?.open === false) {
      dialog.current.showModal();
      // A blank form starts in the title; otherwise the dialog's own first focus stands.
      const title = dialog.current.querySelector<HTMLInputElement>("input[id$='title']");

      if (title?.value === "") {
        title.focus();
      }
    }
  }, []);

  const errors = drafts.map((draft) => cardErrors(draft.card, scope === "future" ? occurrence : undefined));

  const update = (id: string, card: Card) => {
    const before = drafts.find((draft) => draft.id === id)?.card;
    const touched = TRACKED.filter((field) => before !== undefined && before[field] !== card[field]);
    // Typing the new category's name is a category edit too: the AI's proposed name must not come back.
    const renamed: EditedField[] = before !== undefined && before.newCategory !== card.newCategory ? ["categoryId"] : [];

    touched.push(...renamed);

    if (touched.length > 0) {
      setEdited((current) => ({ ...current, [id]: [...new Set([...(current[id] ?? []), ...touched])] }));
    }

    setDrafts((current) => current.map((draft) => (draft.id === id ? { id, card } : draft)));
  };

  const exclude = (id: string) => {
    setDrafts((current) => current.filter((draft) => draft.id !== id));
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (errors.some((e) => Object.keys(e).length > 0)) {
      event.currentTarget.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();

      return;
    }

    // Saving and deleting go by the same scope the dialog shows, repeat turned off or not.
    onConfirm(drafts, scope);
  };

  const recurring = editing && drafts[0]?.card.repeat === true;

  return (
    <dialog
      ref={dialog}
      className="confirm"
      aria-labelledby="confirm-title"
      // Escape: cancel fires synchronously; close stays as the fallback when the browser skips cancel.
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onClose={onCancel}
    >
      <form className="confirm-form" onSubmit={submit} noValidate>
        <header className="settings-head">
          <h2 id="confirm-title">{editing ? "항목 수정" : drafts.length > 1 ? `새 항목 ${drafts.length}개 확인` : "새 항목 확인"}</h2>
          <button type="button" className="icon-button" onClick={onCancel} aria-label="닫기 (취소)">
            <X size={18} strokeWidth={2} />
          </button>
        </header>

        <div className="confirm-body">
          {aiNote !== undefined && <p className="confirm-note ai-note" role="status">{aiNote}</p>}
          {recurring && occurrence === undefined && <p className="confirm-note">반복 일정 전체에 적용됩니다.</p>}
          {/* An occurrence was opened, so this is a series even if repeat has just been turned off. */}
          {editing && occurrence !== undefined && (
            <fieldset className="scope-choice">
              <legend>반복 일정 중 어디에 적용할까요?</legend>
              {SCOPES.map(([value, label]) => (
                <label key={value}>
                  <input type="radio" name="scope" checked={scope === value} onChange={() => setScope(value)} />
                  {value === "this" ? `${label} (${shortDate(occurrence)})` : label}
                </label>
              ))}
            </fieldset>
          )}
          {drafts.length === 0 && <p className="empty">모든 항목을 제외했습니다. 취소를 누르세요.</p>}
          {drafts.map((draft, index) => (
            <CardEditor
              key={draft.id}
              card={draft.card}
              errors={errors[index] ?? {}}
              categories={categories}
              occurrence={occurrence}
              // "이후 전부" also starts on the clicked occurrence (series.ts): a start typed here would be dropped.
              lockStart={occurrence !== undefined && scope !== "all" && draft.card.repeat}
              heading={drafts.length > 1 ? `${index + 1} / ${drafts.length}` : undefined}
              onChange={(card) => update(draft.id, card)}
              onExclude={drafts.length > 1 ? () => exclude(draft.id) : undefined}
            />
          ))}
        </div>

        <footer className="confirm-foot">
          {editing && (
            <button type="button" className="confirm-button confirm-delete" onClick={() => onDelete(drafts[0]?.id ?? "", scope)}>
              <Trash2 size={16} strokeWidth={2} />
              삭제
            </button>
          )}
          <button type="button" className="confirm-button" onClick={onCancel}>
            취소
          </button>
          <button type="submit" className="confirm-button is-primary" disabled={drafts.length === 0}>
            확인
          </button>
        </footer>
      </form>
    </dialog>
  );
}

type CardEditorProps = {
  card: Card;
  errors: CardErrors;
  categories: Category[];
  /** The series date that was opened: turning repeat off keeps that date, not the series start. */
  occurrence: IsoDate | undefined;
  /** 이 일정만 on a series: the date shown is the series start, so changing it would mean nothing. */
  lockStart: boolean;
  heading: string | undefined;
  onChange: (card: Card) => void;
  onExclude: (() => void) | undefined;
};

function CardEditor({ card, errors, categories, occurrence, lockStart, heading, onChange, onExclude }: CardEditorProps) {
  const base = useId();
  const id = (field: string) => `${base}-${field}`;
  const set = (patch: Partial<Card>) => onChange({ ...card, ...patch });

  /** Props tying a control to its inline error. */
  const invalid = (field: keyof CardErrors) => ({
    "aria-invalid": errors[field] !== undefined,
    "aria-describedby": errors[field] === undefined ? undefined : id(`${field}-error`),
  });

  const error = (field: keyof CardErrors) => <FieldError id={id(`${field}-error`)} message={errors[field]} />;
  const dated = card.kind !== "undated";

  return (
    <section className="confirm-card" aria-label={heading === undefined ? card.title : `항목 ${heading}`}>
      {heading !== undefined && (
        <header className="confirm-card-head">
          <span className="num">{heading}</span>
          {onExclude !== undefined && (
            <button type="button" className="text-button" onClick={onExclude}>
              <X size={14} strokeWidth={2} aria-hidden="true" /> 이 항목 제외
            </button>
          )}
        </header>
      )}

      <Field label="제목" htmlFor={id("title")}>
        <input
          id={id("title")}
          className="cf-input"
          value={card.title}
          onChange={(event) => set({ title: event.target.value })}
          autoComplete="off"
          {...invalid("title")}
        />
        {error("title")}
      </Field>

      <Field
        label="종류"
        groupId={id("kind")}
        badge={
          !dated && card.flags.includes("checkDate") ? <Guess text={GUESS_TEXT.checkDate} /> : card.flags.includes("kindGuessed") ? <Guess text="AI가 고른 종류" /> : undefined
        }
      >
        <Segmented name={id("kind-radio")} labelledBy={id("kind")} value={card.kind} options={KINDS} onChange={(kind) => set({ kind })} />
      </Field>

      {dated && (
        <>
          <Field
            label={card.repeat ? "시작일" : "날짜"}
            htmlFor={id("date")}
            badge={dateBadge(card)}
          >
            <span className="cf-row">
              <input
                id={id("date")}
                type="date"
                className="cf-input cf-date num"
                value={card.date}
                min="0100-01-01"
                max="9999-12-31"
                disabled={lockStart}
                title={lockStart ? "고른 회차부터 적용됩니다. 이 일정만 옮기려면 반복을 끄고 날짜를 고르세요" : undefined}
                onChange={(event) => set({ date: event.target.value })}
                {...invalid("date")}
              />
              <label className="cf-check">
                <input
                  type="checkbox"
                  checked={card.repeat}
                  onChange={(event) =>
                    set(
                      event.target.checked
                        ? (isRealDate(card.date) ? { repeat: true, ...repeatSeed(card.date) } : { repeat: true })
                        : { repeat: false, date: occurrence ?? card.date },
                    )
                  }
                />
                반복
              </label>
            </span>
            {error("date")}
          </Field>

          {card.repeat ? (
            <RepeatFields card={card} set={set} id={id} invalid={invalid} error={error} />
          ) : (
            <Field label="기간" htmlFor={id("end-date")}>
              <span className="cf-row">
                <span className="cf-hint">~</span>
                <input
                  id={id("end-date")}
                  type="date"
                  className="cf-input cf-date num"
                  value={card.endDate}
                  min={isRealDate(card.date) ? card.date : "0100-01-01"}
                  max="9999-12-31"
                  // A half-cleared date reads as "" here; keep the old end date rather than saving a one-day item.
                  onChange={(event) => event.target.value !== "" && set({ endDate: event.target.value })}
                  {...invalid("endDate")}
                />
                {card.endDate === "" ? (
                  <span className="cf-hint">하루 일정이면 비워 두세요</span>
                ) : (
                  <ClearButton label="기간 끝 날짜 지우기" onClick={() => set({ endDate: "" })} />
                )}
              </span>
              {error("endDate")}
            </Field>
          )}

          <Field
            label="시간"
            groupId={id("time")}
            badge={card.flags.includes("assumedPm") ? <Guess text={GUESS_TEXT.assumedPm} /> : undefined}
          >
            <Segmented name={id("time-radio")} labelledBy={id("time")} value={card.timeMode} options={TIME_MODES} onChange={(timeMode) => set({ timeMode })} />
            {card.timeMode === "exact" && (
              <span className="cf-row">
                <input
                  type="time"
                  className="cf-input cf-time num"
                  value={card.start}
                  onChange={(event) => set({ start: event.target.value })}
                  aria-label="시작 시각"
                  {...invalid("start")}
                />
                <span className="cf-hint">~</span>
                <input
                  type="time"
                  className="cf-input cf-time num"
                  value={card.end}
                  // Same as the end date: a half-cleared time is not "no end time".
                  onChange={(event) => event.target.value !== "" && set({ end: event.target.value })}
                  aria-label="끝 시각 (선택)"
                />
                {card.end !== "" && <ClearButton label="끝 시각 지우기" onClick={() => set({ end: "" })} />}
                {card.end !== "" && card.start !== "" && card.end <= card.start && <span className="cf-hint">다음 날 끝남</span>}
              </span>
            )}
            {card.timeMode === "slot" && (
              <select
                className="cf-input cf-select"
                value={card.slot}
                onChange={(event) => set({ slot: SLOTS.find((slot) => slot === event.target.value) ?? "morning" })}
                aria-label="시간대"
              >
                {SLOTS.map((slot) => (
                  <option key={slot} value={slot}>{SLOT_NAMES[slot]}</option>
                ))}
              </select>
            )}
            {error("start")}
          </Field>
        </>
      )}

      <Field label="분류" htmlFor={id("category")} badge={card.flags.includes("categoryGuessed") ? <Guess text="AI가 고른 분류" /> : undefined}>
        <div className="cf-row cf-category-row">
          <select
            id={id("category")}
            // The calendar's category colour, as a bar on the field and on each option.
            className={`cf-input cf-select cf-category ${categoryClass(categories.find((c) => c.id === card.categoryId))}`}
            value={card.categoryId}
            onChange={(event) => set({ categoryId: event.target.value })}
          >
            {card.categoryId !== NEW_CATEGORY && !categories.some((c) => c.id === card.categoryId) && (
              <option value={card.categoryId} className="cat-0">미분류</option>
            )}
            {categories.map((category) => (
              <option key={category.id} value={category.id} className={categoryClass(category)}>{category.name}</option>
            ))}
            <option value={NEW_CATEGORY}>+ 분류 추가</option>
          </select>
          {card.categoryId !== NEW_CATEGORY && (
            <button type="button" className="cf-chip" onClick={() => set({ categoryId: NEW_CATEGORY })}>
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              새 분류
            </button>
          )}
        </div>
        {card.categoryId === NEW_CATEGORY && (
          <input
            className="cf-input"
            value={card.newCategory}
            onChange={(event) => set({ newCategory: event.target.value })}
            placeholder="새 분류 이름 (확인을 누르면 만들어집니다)"
            aria-label="새 분류 이름"
            autoComplete="off"
            autoFocus
            {...invalid("newCategory")}
          />
        )}
        {error("newCategory")}
      </Field>

      <Field
        label="장소"
        htmlFor={id("place")}
        badge={card.flags.includes("placeGuessed") ? <Guess text="AI가 추측한 장소" /> : undefined}
      >
        <input id={id("place")} className="cf-input" value={card.place} onChange={(event) => set({ place: event.target.value })} autoComplete="off" />
      </Field>

      <Field label="비고" htmlFor={id("note")}>
        <textarea id={id("note")} className="cf-input cf-note" rows={2} value={card.note} onChange={(event) => set({ note: event.target.value })} />
      </Field>

      <Field label="체크리스트" groupId={id("checklist")}>
        <ul className="cf-checklist">
          {card.checklist.map((entry, index) => (
            // Entries have no id of their own; the position is the identity while the form is open.
            <li key={index} className="cf-row">
              <input
                type="checkbox"
                checked={entry.done}
                onChange={(event) => set({ checklist: card.checklist.map((e, i) => (i === index ? { ...e, done: event.target.checked } : e)) })}
                aria-label={`${entry.text || "새 항목"} 완료`}
              />
              <input
                className="cf-input"
                value={entry.text}
                onChange={(event) => set({ checklist: card.checklist.map((e, i) => (i === index ? { ...e, text: event.target.value } : e)) })}
                placeholder="예: 여권 챙기기"
                aria-label={`체크리스트 ${index + 1}`}
                autoComplete="off"
              />
              <button
                type="button"
                className="icon-button"
                onClick={() => set({ checklist: card.checklist.filter((_, i) => i !== index) })}
                aria-label={`체크리스트 ${index + 1} 지우기`}
                title="지우기"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="cf-chip" onClick={() => set({ checklist: [...card.checklist, { text: "", done: false }] })}>
          <Plus size={14} strokeWidth={2} aria-hidden="true" />
          항목 추가
        </button>
        {card.repeat && card.checklist.length > 0 && <span className="cf-hint">반복 일정은 체크가 모든 회차에 같이 남습니다</span>}
      </Field>

      {/* "아무때나" has no time to remind before; a slot reminds at its start, undecided in the morning summary. */}
      {dated && card.timeMode !== "anytime" && (
        <Field label="알림" htmlFor={id("remind")}>
          <select
            id={id("remind")}
            className="cf-input cf-select"
            value={card.remindMinutes === undefined ? "" : String(card.remindMinutes)}
            onChange={(event) => set({ remindMinutes: event.target.value === "" ? undefined : Number(event.target.value) })}
          >
            {reminderChoices(card.remindMinutes, card.timeMode === "undecided").map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </Field>
      )}
    </section>
  );
}

type RepeatFieldsProps = {
  card: Card;
  set: (patch: Partial<Card>) => void;
  id: (field: string) => string;
  invalid: (field: keyof CardErrors) => { "aria-invalid": boolean; "aria-describedby": string | undefined };
  error: (field: keyof CardErrors) => ReactNode;
};

function RepeatFields({ card, set, id, invalid, error }: RepeatFieldsProps) {
  const weekly = card.freq === "weekly";

  const toggleWeekday = (weekday: Weekday, on: boolean) => {
    set({ weekdays: on ? [...card.weekdays, weekday] : card.weekdays.filter((d) => d !== weekday) });
  };

  return (
    <>
      <Field label="반복" htmlFor={id("freq")}>
        <span className="cf-row">
          <select
            id={id("freq")}
            className="cf-input cf-select"
            value={card.freq}
            onChange={(event) => {
              const freq = FREQS.find(([f]) => f === event.target.value)?.[0] ?? "weekly";

              // Month and day mean different calendars: switching between 매년 and 매년 (음력) restarts them from the date.
              if (freq === "lunarYearly" && card.freq !== "lunarYearly") {
                set(isRealDate(card.date) ? { freq, ...lunarSeed(card.date) } : { freq });
              } else if (freq === "yearly" && card.freq === "lunarYearly") {
                if (isRealDate(card.date)) {
                  const seed = repeatSeed(card.date);

                  set({ freq, yearMonth: seed.yearMonth, monthDay: seed.monthDay });
                } else {
                  set({ freq });
                }
              } else {
                set({ freq });
              }
            }}
          >
            {FREQS.map(([freq, label]) => (
              <option key={freq} value={freq}>{label}</option>
            ))}
          </select>

          <label className="cf-interval">
            <IntervalInput value={card.interval} onChange={(interval) => set({ interval })} />
            {INTERVAL_UNITS[card.freq]}마다
          </label>

          {card.freq === "monthlyDay" && (
            <NumberSelect label="매월 며칠" values={DAYS} name={monthDayLabel} value={card.monthDay} onChange={(monthDay) => set({ monthDay })} />
          )}

          {card.freq === "monthlyNth" && (
            <>
              <select
                className="cf-input cf-select"
                value={card.nth}
                onChange={(event) => set({ nth: Number(event.target.value) })}
                aria-label="몇째 주"
              >
                {NTHS.map(([nth, label]) => (
                  <option key={nth} value={nth}>{label}</option>
                ))}
              </select>
              <select
                className="cf-input cf-select"
                value={card.nthWeekday}
                onChange={(event) => set({ nthWeekday: WEEKDAYS.find((d) => d === Number(event.target.value)) ?? 0 })}
                aria-label="요일"
              >
                {WEEKDAYS.map((weekday) => (
                  <option key={weekday} value={weekday}>{WEEKDAY_NAMES[weekday]}요일</option>
                ))}
              </select>
            </>
          )}

          {card.freq === "yearly" && (
            <>
              <NumberSelect label="매년 몇 월" values={MONTHS} name={monthName} value={card.yearMonth} onChange={(yearMonth) => set({ yearMonth })} />
              <NumberSelect label="매년 며칠" values={DAYS} name={dayName} value={card.monthDay} onChange={(monthDay) => set({ monthDay })} />
            </>
          )}

          {card.freq === "lunarYearly" && (
            <>
              <NumberSelect label="음력 몇 월" values={MONTHS} name={monthName} value={card.yearMonth} onChange={(yearMonth) => set({ yearMonth })} />
              <NumberSelect label="음력 며칠" values={LUNAR_DAYS} name={dayName} value={card.monthDay} onChange={(monthDay) => set({ monthDay })} />
              <LunarNext month={card.yearMonth} day={card.monthDay} from={card.date} />
            </>
          )}
        </span>
      </Field>

      {weekly && (
        <Field label="요일" groupId={id("weekdays")}>
          <span className="cf-chips" role="group" aria-labelledby={id("weekdays")} {...invalid("weekdays")}>
            {WEEKDAYS.map((weekday) => (
              <label key={weekday} className="cf-chip">
                <input
                  type="checkbox"
                  checked={card.weekdays.includes(weekday)}
                  onChange={(event) => toggleWeekday(weekday, event.target.checked)}
                />
                {WEEKDAY_NAMES[weekday]}
              </label>
            ))}
          </span>
          {error("weekdays")}
        </Field>
      )}

      <Field label="종료일" htmlFor={id("until")}>
        <span className="cf-row">
          <input
            id={id("until")}
            type="date"
            className="cf-input cf-date num"
            value={card.until}
            min={isRealDate(card.date) ? card.date : "0100-01-01"}
            max="9999-12-31"
            disabled={card.until === ""}
            // A half-cleared date reads as "" here; keep the old end date rather than turning the series endless.
            onChange={(event) => event.target.value !== "" && set({ until: event.target.value })}
            {...invalid("until")}
          />
          <label className="cf-check">
            <input
              type="checkbox"
              checked={card.until === ""}
              onChange={(event) => set({ until: event.target.checked ? "" : card.date })}
            />
            무기한
          </label>
        </span>
        {error("until")}
      </Field>
    </>
  );
}

function ClearButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" onClick={onClick} aria-label={label} title={label}>
      <X size={16} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

type FieldProps = {
  label: string;
  /** Id of the single control the label names. */
  htmlFor?: string;
  /** Id given to the label text when the field is a group (radios, chips). */
  groupId?: string;
  badge?: ReactNode;
  children: ReactNode;
};

/** The field may be empty while typing ("1" deleted to type "2"); the card keeps the last whole number from 1 to 99. */
function IntervalInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));

  return (
    <input
      type="number"
      className="cf-input"
      min={1}
      max={99}
      value={text}
      aria-label="반복 간격"
      onChange={(event) => {
        const typed = Number(event.target.value);

        setText(event.target.value);

        if (Number.isInteger(typed) && typed >= 1 && typed <= 99) {
          onChange(typed);
        }
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function Field({ label, htmlFor, groupId, badge, children }: FieldProps) {
  return (
    <div className="cf-field">
      <span className="cf-label">
        {htmlFor === undefined ? <span id={groupId}>{label}</span> : <label htmlFor={htmlFor}>{label}</label>}
        {badge}
      </span>
      <div className="cf-control">{children}</div>
    </div>
  );
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (message === undefined) {
    return null;
  }

  return (
    <p id={id} className="cf-error">
      <CircleAlert size={14} strokeWidth={2} aria-hidden="true" />
      {message}
    </p>
  );
}

/** Date words the rules could not read come first: the date shown may be wrong or missing. */
function dateBadge(card: Card): ReactNode {
  const flag = (["checkDate", "nextDayMidnight", "rolledToNextYear"] as const).find((guess) => card.flags.includes(guess));

  return flag === undefined ? undefined : <Guess text={GUESS_TEXT[flag]} />;
}

/** "추정" badge for parser guesses, with what was guessed. */
function Guess({ text }: { text: string }) {
  return (
    <span className="cf-guess">
      <span className="cf-guess-badge">추정</span>
      <span className="cf-guess-text">{text}</span>
    </span>
  );
}

type SegmentedProps<T extends string> = {
  name: string;
  labelledBy: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
};

function Segmented<T extends string>({ name, labelledBy, value, options, onChange }: SegmentedProps<T>) {
  return (
    <span className="cf-chips" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map(([option, label]) => (
        <label key={option} className="cf-chip">
          <input type="radio" name={name} value={option} checked={option === value} onChange={() => onChange(option)} />
          {label}
        </label>
      ))}
    </span>
  );
}

const monthName = (month: number) => `${month}월`;

const dayName = (day: number) => `${day}일`;

type NumberSelectProps = {
  label: string;
  values: number[];
  /** How an option reads: "5월", "말일". */
  name: (value: number) => string;
  value: number;
  onChange: (value: number) => void;
};

/** Which solar day the next 음력 date is, so the user sees what they picked. */
function LunarNext({ month, day, from }: { month: number; day: number; from: IsoDate }) {
  if (!isRealDate(from)) {
    return null;
  }

  const next = nextLunarDate(month, day, from);

  return <span className="cf-hint">{next === undefined ? "2050년 이후는 계산하지 않습니다" : `다음: ${shortDate(next)}`}</span>;
}

function NumberSelect({ label, values, name, value, onChange }: NumberSelectProps) {
  return (
    <select className="cf-input cf-select num" value={value} onChange={(event) => onChange(Number(event.target.value))} aria-label={label}>
      {values.map((n) => (
        <option key={n} value={n}>{name(n)}</option>
      ))}
    </select>
  );
}
