import { AppWindow, Bell, CalendarDays, HardDrive, Info, Palette, Plug, Sparkles, Tags } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ContextMenu, DayMenu, ItemMenu, type MenuAction, type MenuRequest } from "./ui/ContextMenu";
import { NEW_CATEGORY, applyEdit, cardFromItem, cardFromParse, commitCards, splitInput, type Card, type Draft } from "./domain/card";
import { addCorrections, loadCorrections } from "./llm/corrections";
import { ALREADY_SO, REPEAT_DATE_REFUSAL, applyEditCommand, type EditResult } from "./domain/editCommand";
import { revertChange } from "./domain/undo";
import { applyEditReply, buildEditPrompt } from "./llm/edit";
import { buildPrompt, guardExtraction, parseExtraction, type Extraction } from "./llm/extract";
import { UNREADABLE_REPLY, aiFailureNote, commandFailureNote } from "./llm/aiNote";
import { localServer, warmUpLocal } from "./llm/localServer";
import { loadLlmKeys, saveLlmSettings, withKeys } from "./llm/llmKeys";
import { complete, loadLlmSettings } from "./llm/providers";
import { AiSettings } from "./ui/AiSettings";
import { addDays, partsOf, type IsoDate } from "./domain/date";
import type { Category, Item } from "./domain/item";
import { holidaysForYears, mergeHolidays } from "./domain/holidays";
import { shortDate } from "./domain/format";
import { moveOccurrence, reschedule } from "./domain/reschedule";
import { deleteOccurrence, editOccurrence, skipNewPast, type SeriesScope } from "./domain/series";
import { daysAround, doneKey, isDone, overdueTasks } from "./domain/schedule";
import { weekLabel, weekStartOf } from "./domain/weeks";
import { parseKorean } from "./parse/parseKorean";
import { ItemDetail } from "./ui/ItemDetail";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { addCategory, addNamedCategory, customColorCss, deleteCategory, recolorCategory, renameCategory, setCustomColor } from "./domain/categories";
import { ALL_TAB, ALL_TAB_ID, addTab, deleteTab, moveTab, updateTab, type CalendarTab } from "./domain/tabs";
import { CategorySettings } from "./ui/CategorySettings";
import { MonthPane } from "./ui/MonthPane";
import { SAMPLE_CATEGORIES, sampleItems } from "./ui/sampleData";
import { AboutSettings } from "./ui/AboutSettings";
import { McpSettings } from "./ui/McpSettings";
import { BackupSettings } from "./ui/BackupSettings";
import { HolidaySettings } from "./ui/HolidaySettings";
import { loadApiKey, saveApiKey, useSpecialDays } from "./ui/specialDays";
import { DisplaySettings, loadDisplay, saveDisplay } from "./ui/DisplaySettings";
import { NotificationSettings } from "./ui/NotificationSettings";
import { loadNotificationSettings, notify, saveNotificationSettings, useReminders, type NotificationSettings as ReminderSettings } from "./ui/notifications";
import { ListPage } from "./ui/ListPage";
import { SearchDialog } from "./ui/SearchDialog";
import { StorageSettings } from "./ui/StorageSettings";
import { report } from "./ui/report";
import { TabEditor } from "./ui/TabEditor";
import { useBoard } from "./ui/useBoard";
import { addImported, restoreBackup, restoreExactly, type Board } from "./storage/board";
import { loadScheme, loadTextSize, loadTheme, resolvedScheme, saveScheme, saveTextSize, saveTheme, type SchemeId, type TextSizeId, type ThemeId } from "./ui/themes";
import { FirstRunNotice } from "./ui/FirstRunNotice";
import { UpdateNotice } from "./ui/UpdateNotice";
import { SettingsDialog, ThemeSettings } from "./ui/SettingsDialog";
import { WindowSettings } from "./ui/WindowSettings";
import { shortcutStatus } from "./ui/appSettings";
import { TodayPane } from "./ui/TodayPane";
import { TopBar } from "./ui/TopBar";
import { useTray } from "./ui/tray";
import { useNow } from "./ui/useNow";
import { WeekPane } from "./ui/WeekPane";
import { WeekPicker } from "./ui/WeekPicker";
import "./styles.css";

/** First run: default categories. The dev build also gets synthetic items and example tabs. */
function firstBoard(today: IsoDate) {
  return import.meta.env.DEV
    ? {
        items: sampleItems(today),
        categories: SAMPLE_CATEGORIES,
        tabs: [
          ALL_TAB,
          { id: "school", name: "학교", categoryIds: ["school", "contest"] },
          { id: "work", name: "회사", categoryIds: ["work"] },
        ],
      }
    : { items: [], categories: SAMPLE_CATEGORIES, tabs: [ALL_TAB] };
}

/** How long the undo toast stays. */
const UNDO_MS = 8000;

type MonthCursor = { year: number; month: number };

type AiState = { extractions: Map<string, Extraction>; inputs: Map<string, string>; note: string | undefined };

function shiftMonth(cursor: MonthCursor, delta: number): MonthCursor {
  const index = cursor.year * 12 + (cursor.month - 1) + delta;

  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export default function App() {
  const now = useNow();
  const [theme, setTheme] = useState<ThemeId>(loadTheme);
  const [scheme, setScheme] = useState<SchemeId>(loadScheme);
  const [textSize, setTextSize] = useState<TextSizeId>(loadTextSize);
  const persisted = useBoard(() => firstBoard(now.today));
  const { items, categories, tabs } = persisted.board;
  const setCategories = (next: Category[]) => persisted.update((b) => ({ ...b, categories: next }));
  const setTabs = (next: CalendarTab[]) => persisted.update((b) => ({ ...b, tabs: next }));

  const addCategoryNamed = (name: string) => {
    const added = addNamedCategory(categories, name, crypto.randomUUID());

    if (added !== undefined) {
      setCategories(added.categories);
    }

    return added?.id;
  };

  const [notifications, setNotifications] = useState(loadNotificationSettings);
  const [display, setDisplay] = useState(loadDisplay);
  const [searchOpen, setSearchOpen] = useState(false);
  const [view, setView] = useState<"board" | "list">("board");

  /** Set below on every render, so the one listener always sees the current state. */
  const shortcuts = useRef<(event: KeyboardEvent) => void>(undefined);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => shortcuts.current?.(event);

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useReminders(items, now, notifications, persisted.ready && persisted.caughtUp);

  const changeNotifications = (next: ReminderSettings) => {
    setNotifications(next);
    saveNotificationSettings(next);
  };

  useTray(notifications.enabled, () => {
    const enabled = !notifications.enabled;

    changeNotifications({ ...notifications, enabled });

    // The menu has closed with nothing to see: turned on, it shows what it turned on.
    if (enabled) {
      notify("malplan", "일정 알림을 켰습니다.");
    }
  });

  const [selected, setSelected] = useState<IsoDate>(now.today);
  const [weekAnchor, setWeekAnchor] = useState<IsoDate>(now.today);
  const [monthCursor, setMonthCursor] = useState<MonthCursor>(() => partsOf(now.today));
  const [activeTab, setActiveTab] = useState(ALL_TAB_ID);
  const shownToday = useRef(now.today);

  // The app stays open for days in the tray: views left on "today" follow the date when it changes.
  useEffect(() => {
    const before = shownToday.current;

    if (before === now.today) {
      return;
    }

    const old = partsOf(before);

    shownToday.current = now.today;
    setSelected((date) => (date === before ? now.today : date));
    setWeekAnchor((date) => (date === before ? now.today : date));
    setMonthCursor((cursor) => (cursor.year === old.year && cursor.month === old.month ? partsOf(now.today) : cursor));
  }, [now.today]);
  /** The settings page shown, or undefined while settings are closed. */
  const [settingsOpen, setSettingsOpen] = useState<string>();
  /** Why the global shortcut is not registered (another program holds it), refreshed when settings close. */
  const [shortcutWarning, setShortcutWarning] = useState<string | null>(null);

  useEffect(() => {
    if (settingsOpen !== undefined) {
      return;
    }

    let stale = false;

    void shortcutStatus().then((status) => {
      if (!stale) {
        setShortcutWarning(status);
      }
    });

    return () => {
      stale = true;
    };
  }, [settingsOpen]);
  const [allFilter, setAllFilter] = useState<string[]>();
  /** Tab being edited: an id, "new", or undefined when the editor is closed. */
  const [editing, setEditing] = useState<string>();
  /** Bumped when new items are saved, so the sentence input empties. */
  const [inputClear, setInputClear] = useState(0);

  const [confirm, setConfirm] = useState<{
    drafts: Draft[];
    editing: boolean;
    /** Opened from the top quick-add input, so saving should clear that input. */
    fromQuickAdd?: boolean | undefined;
    occurrence?: IsoDate | undefined;
    /** The item as it stood when the editor opened, so saving writes only the fields this form changed. */
    opened?: Item | undefined;
    /** The detail view this editor came from, to return to on 취소. */
    back?: { item: Item; date: IsoDate | undefined } | undefined;
    /** "말로 고치기": what the request changed, shown above the edit screen. */
    changes?: string[] | undefined;
  }>();

  const [llm, setLlm] = useState(loadLlmSettings);

  // Keys come from the Credential Manager a moment after start (moved there from app storage the first time).
  useEffect(() => {
    void loadLlmKeys().then(
      (keys) => setLlm((current) => withKeys(current, keys)),
      (error: Error | string) => report(`api keys read failed: ${error instanceof Error ? error.message : error}`),
    );
  }, []);
  const [ai, setAi] = useState<AiState>({ extractions: new Map(), inputs: new Map(), note: undefined });
  /** Bumped per dialog so late AI answers for a closed dialog are dropped. */
  const aiSession = useRef(0);

  /** A blank form for direct entry, no AI, dated `date`; `preset` fills fields ahead (a new repeating task). */
  const openBlank = (date: IsoDate, preset: Partial<Card> = {}) => {
    // An AI answer still on its way belongs to the sentence before: it must not land on this form.
    aiSession.current += 1;
    setConfirm({ drafts: [{ id: crypto.randomUUID(), card: { ...cardFromParse(parseKorean("", date), date, categories), ...preset } }], editing: false });
    setAi({ extractions: new Map(), inputs: new Map(), note: undefined });
  };

  const openNew = (quickText: string) => {
    // Nothing typed: a blank form for direct entry, no AI.
    if (quickText.trim() === "") {
      openBlank(now.today);

      return;
    }

    const parts = splitInput(quickText, now.today, now.minutes).map((part) => ({ part, id: crypto.randomUUID() }));
    const drafts = parts.map(({ part, id }) => ({ id, card: cardFromParse(parseKorean(part, now.today, now.minutes), now.today, categories) }));
    const session = ++aiSession.current;

    setConfirm({ drafts, editing: false, fromQuickAdd: true });
    setAi({
      extractions: new Map(),
      inputs: new Map(parts.map(({ part, id }) => [id, part])),
      note: llm.provider === "off" ? undefined : "AI가 제목·분류·장소를 정리하는 중…",
    });

    if (llm.provider === "off") {
      return;
    }

    // Each sentence on its own: one that fails leaves the others' answers in place.
    void Promise.allSettled(
      parts.map(async ({ part, id }, index) => {
        const reply = await complete(llm, buildPrompt(part, categories, loadCorrections(), now.today));
        const extraction = parseExtraction(reply);
        const ruleCard = drafts[index]?.card;

        // Counted with the failures below: otherwise the "정리 중" note just went away, as if the AI had helped.
        if (extraction === undefined) {
          throw new Error(UNREADABLE_REPLY);
        }

        if (ruleCard !== undefined && aiSession.current === session) {
          const guarded = guardExtraction(extraction, part, ruleCard, categories, now.today);

          setAi((current) => ({ ...current, extractions: new Map(current.extractions).set(id, guarded) }));
        }
      }),
    ).then((results) => {
      if (aiSession.current !== session) {
        return;
      }

      const note = aiFailureNote(results, llm.provider, localServer?.status());

      setAi((current) => ({ ...current, note }));
    });
  };

  const [detail, setDetail] = useState<{ item: Item; date: IsoDate | undefined }>();
  const [commandNote, setCommandNote] = useState<string>();
  /** Bumped per "말로 고치기" request and whenever the detail view closes or changes: a late AI answer is dropped. */
  const commandRun = useRef(0);

  /** Clicking a saved item shows its details first; 수정 there opens the editor. */
  const openEdit = (item: Item, date?: IsoDate) => showDetail({ item, date });

  /** Opens, changes or (undefined) closes the detail view; a "말로 고치기" answer still on its way is dropped. */
  const showDetail = (next: { item: Item; date: IsoDate | undefined } | undefined) => {
    commandRun.current += 1;
    setCommandNote(undefined);
    setDetail(next);
  };

  const openEditor = (item: Item, date?: IsoDate, edited?: EditResult, fromDetail = false) => {
    const occurrence = item.when.kind === "recurring" ? date : undefined;
    const card = edited?.card ?? cardFromItem(item, now.today);

    setConfirm({
      drafts: [{ id: item.id, card }],
      editing: true,
      occurrence,
      opened: item,
      back: fromDetail ? { item, date } : undefined,
      changes: edited?.changes,
    });
  };


  /** Start the local model while the user is still typing, and prime its cache with the instructions about to be sent. */
  const prestartAi = (system: () => string, cacheFile?: string) => {
    if (llm.provider === "local") {
      localServer?.prestart((connection, canSave) => warmUpLocal(connection, system(), cacheFile, canSave));
    }
  };

  /** "말로 고치기" from the detail view: rules first, the AI for what they cannot read, then the edit screen to confirm. */
  const runCommand = async (target: { item: Item; date: IsoDate | undefined }, text: string) => {
    const run = ++commandRun.current;
    const card = cardFromItem(target.item, now.today);
    let result = applyEditCommand(card, text, now.today, categories, target.date);

    if (result === REPEAT_DATE_REFUSAL || result === ALREADY_SO) {
      setCommandNote(result);

      return;
    }

    if (result === undefined && llm.provider !== "off") {
      setCommandNote("AI가 요청을 정리하는 중…");

      try {
        result = applyEditReply(card, await complete(llm, buildEditPrompt(card, text, categories)), categories, text);
      } catch (error) {
        if (commandRun.current !== run) {
          return;
        }

        setCommandNote(commandFailureNote(error instanceof Error ? error : String(error), llm.provider, localServer?.status()));

        return;
      }
    }

    if (commandRun.current !== run) {
      return;
    }

    if (result === undefined) {
      setCommandNote("무엇을 바꿀지 알아듣지 못했습니다. 예: 3시로 바꿔, 하루 미뤄, 장소는 강남역으로");

      return;
    }

    showDetail(undefined);
    openEditor(target.item, target.date, result, true);
  };

  const [undo, setUndo] = useState<{ label: string; before: Board; after: Board }>();

  useEffect(() => {
    if (undo === undefined) {
      return;
    }

    const timer = window.setTimeout(() => setUndo(undefined), UNDO_MS);

    return () => window.clearTimeout(timer);
  }, [undo]);

  /** Apply an undoable change to the latest board; the toast reverts just the records it touched. */
  const act = (label: string, change: (board: Board) => Board) =>
    persisted.update((before) => {
      const after = change(before);

      setUndo({ label, before, after });

      return after;
    });

  const saveDrafts = (drafts: Draft[], scope: SeriesScope) => {
    // Saved: an AI answer arriving now is for a form that is gone.
    aiSession.current += 1;
    // Learn from category and kind fixes: what the AI proposed vs what the user kept.
    addCorrections(
      drafts.flatMap((draft) => {
        const proposed = ai.extractions.get(draft.id);
        const input = ai.inputs.get(draft.id);
        const kind = draft.card.kind === "undated" ? undefined : draft.card.kind;

        const kept = draft.card.categoryId === NEW_CATEGORY
          ? draft.card.newCategory
          : categories.find((c) => c.id === draft.card.categoryId)?.name;

        const fixed = kept !== proposed?.category || (kind !== undefined && kind !== proposed?.kind);

        return proposed !== undefined && input !== undefined && kept !== undefined && fixed
          ? [{ input, category: kept, kind }]
          : [];
      }),
    );
    const occurrence = confirm?.occurrence;
    const opened = confirm?.editing === true ? confirm.opened : undefined;

    act(confirm?.editing === true ? "수정했습니다" : `${drafts.length}개 추가했습니다`, (board) => {
      const result = commitCards(drafts, board.items, board.categories, () => crypto.randomUUID());
      const original = board.items.find((item) => item.id === drafts[0]?.id);
      const form = result.items.find((item) => item.id === original?.id);
      // Only what the form changed is saved: the item may have changed on another device since it was opened.
      const edited = original !== undefined && form !== undefined && opened !== undefined ? skipNewPast(applyEdit(original, opened, form), original, now.today) : form;

      return {
        ...board,
        categories: result.categories,
        items: original !== undefined && edited !== undefined && occurrence !== undefined
          ? editOccurrence(board.items, original, edited, occurrence, scope, () => crypto.randomUUID())
          : result.items.map((item) => (item.id === edited?.id ? edited : item)),
      };
    });

    if (confirm?.fromQuickAdd === true) {
      setInputClear((n) => n + 1);
    }

    setConfirm(undefined);
  };

  const deleteItem = (id: string, scope: SeriesScope) => {
    const occurrence = confirm?.occurrence;

    act("삭제했습니다", (board) => ({
      ...board,
      items: occurrence !== undefined ? deleteOccurrence(board.items, id, occurrence, scope) : board.items.filter((item) => item.id !== id),
    }));
    setConfirm(undefined);
  };

  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset["text"] = textSize;
    saveTextSize(textSize);
  }, [textSize]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      document.documentElement.dataset["scheme"] = resolvedScheme(scheme, media.matches);
    };

    apply();
    saveScheme(scheme);
    media.addEventListener("change", apply);

    return () => media.removeEventListener("change", apply);
  }, [scheme]);

  const tab = tabs.find((t) => t.id === activeTab);
  // Fall back to 전체 whenever the active tab disappears (remote delete, restoreExactly) so keyboard tab focus stays valid.
  const liveTab = tab?.id ?? ALL_TAB_ID;
  // A category deleted here or on another device drops out of the 전체 filter; a filter left with nothing, or
  // with every category, shows everything.
  const liveFilter = allFilter?.filter((id) => categories.some((c) => c.id === id));
  const filterAll = liveFilter === undefined || (liveFilter.length === 0 && allFilter?.length !== 0) || categories.every((c) => liveFilter.includes(c.id));
  const shownIds = tab?.categoryIds ?? (filterAll ? undefined : liveFilter);

  // Memoized: App re-renders every minute and on every dialog change, and overdue walks whole series.
  // Keyed by the ids' text: the 전체 filter builds a new array each render, and a new `visible` array would make the
  // panes' per-day results (remembered per array) start over.
  const shownKey = shownIds === undefined ? undefined : shownIds.join("\0");

  const visible = useMemo(() => {
    if (shownKey === undefined) {
      return items;
    }

    const ids = shownKey === "" ? [] : shownKey.split("\0");

    return items.filter((item) => ids.includes(item.categoryId));
  }, [items, shownKey]);

  const overdue = useMemo(() => overdueTasks(visible, now.today), [visible, now.today]);

  const editedTab = tabs.find((t) => t.id === editing);

  const chooseTab = (id: string) => {
    if (id === liveTab) {
      return;
    }

    setActiveTab(id);
    setAllFilter(undefined);
  };

  const removeCategory = (id: string) => {
    act("분류를 삭제했습니다", (board) => ({ ...board, ...deleteCategory(board.categories, board.tabs, board.items, id) }));
  };

  const todayMonth = partsOf(now.today);

  // Every year any pane can show (adjacent-month cells included), so navigation never loses holidays.
  const holidayYears = [...new Set([now.today, selected, weekAnchor].map((date) => partsOf(date).year).concat(monthCursor.year))]
    .flatMap((year) => [year - 1, year, year + 1])
    .join(",");

  const [holidayKey, setHolidayKey] = useState(loadApiKey);
  const thisYear = partsOf(now.today).year;
  // Re-checked at most once a day: the day's start is the clock the hook sees.
  const special = useSpecialDays(holidayKey, [thisYear, thisYear + 1], Date.parse(now.today));

  const holidays = useMemo(
    () => mergeHolidays(holidaysForYears(holidayYears.split(",").map(Number)), special.supplement),
    [holidayYears, special.supplement],
  );

  const isCurrentMonth = monthCursor.year === todayMonth.year && monthCursor.month === todayMonth.month;
  // The week pane: an aligned week ("10월 2주차") stepping a week at a time, or a sliding 7 days stepping a day.
  const weekFirst = weekStartOf(weekAnchor, display.weekNumberStart);
  const isCurrentWeek = display.weekMove === "week" ? weekFirst === weekStartOf(now.today, display.weekNumberStart) : weekAnchor === now.today;
  const week = display.weekMove === "week" ? Array.from({ length: 7 }, (_, index) => addDays(weekFirst, index)) : daysAround(weekAnchor);
  // Labelled by the first day shown, so the sliding 7 days never claim a week they do not show.
  const { month: weekMonth, nth: weekNth } = weekLabel(week[0] ?? weekAnchor, display.weekNumberStart);

  // In day steps the pane shows three days either side of its anchor: a picked week is centred, not started, there.
  const pickWeek = (weekStart: IsoDate) => moveWeek(display.weekMove === "week" ? weekStart : addDays(weekStart, 3));

  const moveWeek = (next: IsoDate) => {
    setWeekAnchor(next);

    // The month calendar follows when the week pane crosses into another month (can be turned off).
    if (display.syncMonth) {
      const first = weekStartOf(next, display.weekNumberStart);

      setMonthCursor({ year: partsOf(first).year, month: weekLabel(next, display.weekNumberStart).month });
    }
  };

  const weekStep = display.weekMove === "week" ? 7 : 1;

  const select = (date: IsoDate) => {
    setSelected(date);
    setWeekAnchor(date);
  };

  const revertLast = () => {
    if (undo === undefined) {
      return;
    }

    const { before, after } = undo;

    persisted.update((board) => ({
      ...board,
      items: revertChange(board.items, before.items, after.items),
      categories: revertChange(board.categories, before.categories, after.categories),
      tabs: revertChange(board.tabs, before.tabs, after.tabs),
    }));
    setUndo(undefined);
  };

  /**
   * Ctrl+F 검색, / 입력창, T 오늘로, ←/→ 하루 앞뒤, Ctrl+Z 방금 한 일 되돌리기. Never over an open dialog (search would
   * stack on unsaved work), and the single keys never while typing in a field.
   */
  useEffect(() => {
    shortcuts.current = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") !== null) {
        return;
      }

      const command = event.ctrlKey || event.metaKey;
      const typing = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']") !== null;
      const key = event.key.toLowerCase();

      if (command && key === "f") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (command && key === "z" && !typing && undo !== undefined) {
        event.preventDefault();
        revertLast();
      } else if (command || event.altKey || typing) {
        // Only the plain keys below.
      } else if (key === "/") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>("#quick-add-input")?.focus();
      } else if (key === "t" || key === "ㅅ") {
        select(now.today);
        setMonthCursor(partsOf(now.today));
      } else if ((key === "arrowleft" || key === "arrowright") && event.target === document.body) {
        // Only from the page itself: a focused calendar cell or tab keeps the arrows for itself.
        select(addDays(selected, key === "arrowleft" ? -1 : 1));
      }
    };
  });

  /** Dragged to another day: undoable, as a drop is easy to make by accident. */
  const moveItem = (id: string, from: IsoDate, to: IsoDate) => {
    if (from !== to) {
      act(`${shortDate(to)}로 옮겼습니다`, (board) => ({ ...board, items: moveOccurrence(board.items, id, from, to, () => crypto.randomUUID()) }));
    }
  };

  /** Undoable: a check in 밀린 할 일 or 날짜 없는 할 일 takes the row off the screen. */
  const toggleDone = (target: Item, date: IsoDate | undefined) => {
    const key = doneKey(target, date);

    if (key === undefined) {
      return;
    }

    const wasDone = target.done.includes(key);

    act(wasDone ? "완료를 취소했습니다" : "완료했습니다", (board) => ({
      ...board,
      items: board.items.map((item) => {
        if (item.id !== target.id) {
          return item;
        }

        const doneNow = item.done.includes(key);

        return { ...item, done: doneNow ? item.done.filter((d) => d !== key) : [...new Set([...item.done, key])] };
      }),
    }));
  };

  const [menu, setMenu] = useState<MenuRequest>();

  /** Right-click on an item: the things its detail view can do, without opening it. */
  const itemMenu = (event: MouseEvent, item: Item, date?: IsoDate) => {
    // A repeating task is done per occurrence: without a date there is nothing to tick (no key).
    const key = item.kind === "task" ? doneKey(item, date) : undefined;

    const actions: MenuAction[] = [
      { label: "열기", run: () => openEdit(item, date) },
      { label: "수정", run: () => openEditor(item, date) },
    ];

    if (key !== undefined) {
      actions.push({ label: item.done.includes(key) ? "완료 취소" : "완료", run: () => toggleDone(item, date) });
    }

    actions.push({ label: "복제", run: () => act("복제했습니다", (board) => ({ ...board, items: [...board.items, { ...duplicate(item), id: crypto.randomUUID() }] })) });

    const remove = (scope: SeriesScope) => (board: Board) => ({
      ...board,
      items: item.when.kind === "recurring" && date !== undefined && scope !== "all"
        ? deleteOccurrence(board.items, item.id, date, scope)
        : board.items.filter((other) => other.id !== item.id),
    });

    // A repeating item clicked on one of its days: that one, it and the following, or all of them.
    if (item.when.kind === "recurring" && date !== undefined) {
      actions.push(
        { label: "이 일정만 삭제", run: () => act("이 일정을 삭제했습니다", remove("this")) },
        { label: "이후 전부 삭제", run: () => act("이후 일정을 삭제했습니다", remove("future")) },
        { label: "반복 전체 삭제", run: () => act("반복 일정을 삭제했습니다", remove("all")) },
      );
    } else {
      actions.push({ label: item.when.kind === "recurring" ? "반복 전체 삭제" : "삭제", run: () => act("삭제했습니다", remove("all")) });
    }

    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, actions });
  };

  /** Right-click on a day: an item's own menu, already opened, wins. */
  const dayMenu = (event: MouseEvent, date: IsoDate) => {
    if (event.defaultPrevented) {
      return;
    }

    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, actions: [{ label: `${shortDate(date)}에 추가`, run: () => openBlank(date) }] });
  };

  // The webview's own menu (back, reload, print) has no place in the app; text fields keep it for copy and paste.
  useEffect(() => {
    const block = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest("input, textarea") !== null)) {
        event.preventDefault();
      }
    };

    document.addEventListener("contextmenu", block);

    return () => document.removeEventListener("contextmenu", block);
  }, []);

  // The item as it is now: another device's sync or a checklist tick can change it while the detail view stays open.
  const liveDetail = detail === undefined ? undefined : { item: items.find((item) => item.id === detail.item.id) ?? detail.item, date: detail.date };

  return (
    <ItemMenu value={itemMenu}>
    <DayMenu value={dayMenu}>
    <div className="app">
      {/* Custom category colours: one rule per category, generated from validated hex values. */}
      <style>{customColorCss(categories)}</style>
      <TopBar
        today={now.today}
        nowMinutes={now.minutes}
        clearKey={inputClear}
        onFocus={() => prestartAi(() => buildPrompt("", categories, loadCorrections(), now.today).system, "extract.bin")}
        onSubmit={openNew}
        onSettings={() => setSettingsOpen("screen")}
        onSearch={() => setSearchOpen(true)}
        listOpen={view === "list"}
        onList={() => setView(view === "list" ? "board" : "list")}
      />
      {persisted.warning !== undefined && (
        <p className="save-warning" role="alert">
          <span>{persisted.warning}</span>
          <button type="button" className="text-button" onClick={() => setSettingsOpen("storage")}>
            저장 설정
          </button>
        </p>
      )}
      {persisted.warning === undefined && shortcutWarning !== null && (
        <p className="save-warning" role="alert">
          <span>{shortcutWarning}</span>
          <button type="button" className="text-button" onClick={() => setSettingsOpen("window")}>
            단축키 설정
          </button>
        </p>
      )}
      {view === "list" && (
        <main className="board list-view">
          <ListPage
            items={visible}
            categories={categories}
            today={now.today}
            weekStart={display.weekStart}
            onEdit={openEdit}
            onEditSeries={(item) => openEditor(item)}
            onToggle={toggleDone}
            onEndSeries={(target) => {
              act("반복을 끝냈습니다", (board) => ({
                ...board,
                items: board.items.map((item) =>
                  item.id === target.id && item.when.kind === "recurring"
                    ? { ...item, when: { kind: "recurring", rule: { ...item.when.rule, until: now.today } } }
                    : item,
                ),
              }));
            }}
            onDelete={(target) => {
              act("삭제했습니다", (board) => ({ ...board, items: board.items.filter((item) => item.id !== target.id) }));
            }}
            onAddRecurring={() => openBlank(now.today, { kind: "task", repeat: true })}
          />
        </main>
      )}
      <main className="board" hidden={view === "list"}>
        <TodayPane
          date={selected}
          isToday={selected === now.today}
          nowMinutes={now.minutes}
          items={visible}
          hideDone={display.hideDone}
          categories={categories}
          holiday={holidays.get(selected)}
          overdue={overdue}
          undated={visible.filter((item) => item.when.kind === "none" && !isDone(item, undefined))}
          onToggle={toggleDone}
          onEdit={openEdit}
          today={now.today}
          onReschedule={(ids, target) => {
            act(`${ids.length}개를 옮겼습니다`, (board) => ({
              ...board,
              items: reschedule(board.items, ids, target, now.today, () => crypto.randomUUID()),
            }));
          }}
          onPrev={() => select(addDays(selected, -1))}
          onNext={() => select(addDays(selected, 1))}
          onReset={selected === now.today ? undefined : () => select(now.today)}
        />
        <div className="board-side">
          <WeekPane
            dates={week}
            today={now.today}
            selected={selected}
            items={visible}
            hideDone={display.hideDone}
            categories={categories}
            holidays={holidays}
            onSelect={select}
            onEdit={openEdit}
            onMove={moveItem}
            title={`${weekMonth}월 ${weekNth}주차`}
            picker={<WeekPicker label={`${weekMonth}월 ${weekNth}주차`} first={week[0] ?? weekAnchor} today={now.today} start={display.weekNumberStart} onPick={pickWeek} />}
            onPrev={() => moveWeek(addDays(weekAnchor, -weekStep))}
            onNext={() => moveWeek(addDays(weekAnchor, weekStep))}
            onReset={isCurrentWeek ? undefined : () => moveWeek(now.today)}
          />
          <MonthPane
            year={monthCursor.year}
            month={monthCursor.month}
            weekStart={display.weekStart}
            today={now.today}
            selected={selected}
            items={visible}
            hideDone={display.hideDone}
            categories={categories}
            holidays={holidays}
            cellCapacity={3}
            menuOpen={menu !== undefined}
            tabs={tabs}
            activeTab={liveTab}
            onTab={chooseTab}
            onAddTab={() => setEditing("new")}
            onEditTab={setEditing}
            onTabMenu={(event, id) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, actions: [{ label: "탭 편집", run: () => setEditing(id) }] });
            }}
            onMoveTab={(id, index) => setTabs(moveTab(tabs, id, index))}
            allFilter={filterAll ? undefined : liveFilter}
            onAllFilter={setAllFilter}
            onAddCategory={addCategoryNamed}
            onSelect={select}
            onEdit={openEdit}
            onMove={moveItem}
            onPrev={() => setMonthCursor(shiftMonth(monthCursor, -1))}
            onNext={() => setMonthCursor(shiftMonth(monthCursor, 1))}
            onPickMonth={(year, month) => setMonthCursor({ year, month })}
            onReset={isCurrentMonth ? undefined : () => setMonthCursor(todayMonth)}
          />
        </div>
      </main>
      <UpdateNotice suppressed={settingsOpen !== undefined} />
      <FirstRunNotice localAi={llm.provider === "local"} onDownload={() => setSettingsOpen("ai")} />
      <SettingsDialog
        key={settingsOpen ?? "closed"}
        open={settingsOpen !== undefined}
        initialPage={settingsOpen}
        onClose={() => setSettingsOpen(undefined)}
        pages={[
          {
            id: "screen",
            label: "화면",
            icon: Palette,
            content: (
              <>
                <ThemeSettings theme={theme} onTheme={setTheme} scheme={scheme} onScheme={setScheme} textSize={textSize} onTextSize={setTextSize} />
                <DisplaySettings
                  display={display}
                  onChange={(next) => {
                    setDisplay(next);
                    saveDisplay(next);
                  }}
                />
              </>
            ),
          },
          {
            id: "categories",
            label: "분류",
            icon: Tags,
            content: (
              <CategorySettings
                categories={categories}
                tabs={tabs}
                onAdd={() => {
                  const id = crypto.randomUUID();

                  setCategories(addCategory(categories, id));

                  return id;
                }}
                onRename={(id, name) => setCategories(renameCategory(categories, id, name))}
                onRecolor={(id, slot) => setCategories(recolorCategory(categories, id, slot))}
                onCustomColor={(id, hex) => setCategories(setCustomColor(categories, id, hex))}
                onDelete={removeCategory}
              />
            ),
          },
          {
            id: "ai",
            label: "AI 변환",
            icon: Sparkles,
            content: (
              <AiSettings
                settings={llm}
                onChange={(next) => {
                  setLlm(next);
                  void saveLlmSettings(next).catch((error: Error | string) => report(`api keys save failed: ${error instanceof Error ? error.message : error}`));
                }}
              />
            ),
          },
          {
            id: "notifications",
            label: "알림",
            icon: Bell,
            content: (
              <NotificationSettings settings={notifications} onChange={changeNotifications} />
            ),
          },
          { id: "window", label: "시작 · 창", icon: AppWindow, content: <WindowSettings /> },
          {
            id: "storage",
            label: "저장 · 백업",
            icon: HardDrive,
            content: (
              <>
                <StorageSettings dir={persisted.dir} errors={persisted.errors} unsaved={persisted.unsaved} onSwitch={persisted.switchFolder} drive={persisted.drive} />
                <BackupSettings
                  board={persisted.board}
                  today={now.today}
                  onImport={(imported) =>
                    act(`캘린더에서 ${imported.length}개를 가져왔습니다`, (board) => addImported(board, imported, crypto.randomUUID()))
                  }
                  onRestore={(backup, mode) =>
                    act(mode === "exact" ? "백업 상태로 되돌렸습니다" : "백업에서 복원했습니다", (board) => (mode === "exact" ? restoreExactly(backup) : restoreBackup(board, backup)))
                  }
                />
              </>
            ),
          },
          {
            id: "holidays",
            label: "공휴일",
            icon: CalendarDays,
            content: (
              <HolidaySettings
                apiKey={holidayKey}
                status={special.status}
                onSave={(key) => {
                  saveApiKey(key);
                  const saved = loadApiKey();

                  setHolidayKey(saved);

                  if (saved !== "") {
                    special.refresh();
                  }
                }}
              />
            ),
          },
          { id: "mcp", label: "AI 도구 연결", icon: Plug, content: <McpSettings dir={persisted.dir} /> },
          { id: "about", label: "정보", icon: Info, content: <AboutSettings /> },
        ]}
      />
      {editing !== undefined && (
        <TabEditor
          tab={editedTab}
          tabs={tabs}
          categories={categories}
          onAddCategory={addCategoryNamed}
          onSave={(name, categoryIds, colorSlot) => {
            if (editedTab === undefined) {
              const id = crypto.randomUUID();

              setTabs(addTab(tabs, id, name, categoryIds, colorSlot));
              setActiveTab(id);
            } else {
              setTabs(updateTab(tabs, editedTab.id, name, categoryIds, colorSlot));
            }

            setEditing(undefined);
          }}
          onDelete={() => {
            act("탭을 삭제했습니다", (board) => ({ ...board, tabs: deleteTab(board.tabs, editing) }));
            chooseTab(ALL_TAB_ID);
            setEditing(undefined);
          }}
          onMove={(delta) => setTabs(moveTab(tabs, editing, tabs.findIndex((t) => t.id === editing) + delta))}
          onClose={() => setEditing(undefined)}
        />
      )}
      {undo !== undefined && (
        <div className="toast" role="status">
          <span>{undo.label}</span>
          <button
            type="button"
            className="text-button"
            onClick={revertLast}
            title="Ctrl+Z"
          >
            되돌리기
          </button>
        </div>
      )}
      {searchOpen && (
        <SearchDialog
          items={items}
          categories={categories}
          today={now.today}
          onOpen={(item, date) => {
            setSearchOpen(false);
            openEdit(item, date);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {liveDetail !== undefined && (
        <ItemDetail
          key={liveDetail.item.id}
          item={liveDetail.item}
          date={liveDetail.date}
          categories={categories}
          commandNote={commandNote}
          onCommandFocus={() => prestartAi(() => buildEditPrompt(cardFromItem(liveDetail.item, now.today), "", categories).system)}
          onCommand={(text) => void runCommand(liveDetail, text)}
          onClose={() => showDetail(undefined)}
          onEdit={() => {
            showDetail(undefined);
            openEditor(liveDetail.item, liveDetail.date, undefined, true);
          }}
          onToggle={() => {
            showDetail(undefined);
            toggleDone(liveDetail.item, liveDetail.date);
          }}
          onCheck={(index) => {
            const tick = (item: Item): Item => ({ ...item, checklist: (item.checklist ?? []).map((entry, i) => (i === index ? { ...entry, done: !entry.done } : entry)) });

            // Only this field, on the item as stored now: a title, a date or another tick changed elsewhere stays.
            persisted.update((board) => ({ ...board, items: board.items.map((item) => (item.id === liveDetail.item.id ? tick(item) : item)) }));
          }}
          onDelete={() => {
            showDetail(undefined);
            act("삭제했습니다", (board) => ({ ...board, items: board.items.filter((item) => item.id !== liveDetail.item.id) }));
          }}
        />
      )}
      {confirm !== undefined && (
        <ConfirmDialog
          // A different set of drafts is a new form, never the previous one's state.
          key={confirm.drafts.map((draft) => draft.id).join(" ")}
          drafts={confirm.drafts}
          editing={confirm.editing}
          occurrence={confirm.occurrence}
          extractions={confirm.editing ? undefined : ai.extractions}
          aiNote={confirm.editing ? (confirm.changes === undefined ? undefined : `바뀐 내용 · ${confirm.changes.join(" · ")}`) : ai.note}
          categories={categories}
          onConfirm={saveDrafts}
          onDelete={deleteItem}
          onCancel={() => {
            aiSession.current += 1;
            // Opened from 항목 상세: 취소 goes back there.
            setDetail(confirm.back);
            setConfirm(undefined);
          }}
        />
      )}
      {menu !== undefined && <ContextMenu key={`${menu.x},${menu.y}`} request={menu} onClose={() => setMenu(undefined)} />}
    </div>
    </DayMenu>
    </ItemMenu>
  );
}

/** A copy starts unfinished: no completed days, no ticked steps. */
function duplicate(item: Item): Item {
  const copy: Item = { ...item, done: [] };

  if (item.checklist !== undefined) {
    copy.checklist = item.checklist.map((entry) => ({ ...entry, done: false }));
  }

  return copy;
}
