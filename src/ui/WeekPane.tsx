import { useContext, useRef, useState, type ReactNode } from "react";
import { DayMenu, ItemMenu } from "./ContextMenu";
import { partsOf, weekdayOf, type IsoDate } from "../domain/date";
import type { Category, Item } from "../domain/item";
import { occurrencesOn, type Occurrence } from "../domain/schedule";
import { shortDate, startLabel, weekdayName } from "./format";
import { droppedItem, isItemDrag, startDrag } from "./dragItem";
import { useWholeRows } from "./fitRows";
import { ItemMark, PaneHeader } from "./parts";

const VISIBLE_PER_DAY = 5;

type WeekPaneProps = {
  dates: IsoDate[];
  /** "10월 2주차". */
  title: string;
  /** The title as a week picker. */
  picker: ReactNode;
  today: IsoDate;
  selected: IsoDate;
  items: Item[];
  hideDone: boolean;
  categories: Category[];
  holidays: Map<IsoDate, string>;
  onSelect: (date: IsoDate) => void;
  /** date = the occurrence clicked, when there is one. */
  onEdit: (item: Item, date?: IsoDate) => void;
  /** An item dragged from the day `from` and dropped on `to`. */
  onMove: (id: string, from: IsoDate, to: IsoDate) => void;
  onPrev: () => void;
  onNext: () => void;
  onReset: (() => void) | undefined;
};

export function WeekPane(props: WeekPaneProps) {
  const first = props.dates[0] ?? props.today;
  const last = props.dates.at(-1) ?? props.today;
  const openDayMenu = useContext(DayMenu);
  /** The day an item is being dragged over. */
  const [dropOn, setDropOn] = useState<IsoDate>();

  return (
    <section className="pane pane-week" aria-label={`${props.title} 할 일`}>
      <PaneHeader
        unit="주"
        resetLabel="오늘"
        onPrev={props.onPrev}
        onNext={props.onNext}
        onReset={props.onReset}
        title={
          <>
            {props.picker} <span className="pane-range num">{shortDate(first)} – {shortDate(last)}</span>
          </>
        }
      />
      <ol className="week-grid">
        {props.dates.map((date) => {
          const allOccurrences = occurrencesOn(props.items, date);
          const occurrences = props.hideDone ? allOccurrences.filter((o) => !o.done) : allOccurrences;
          const holiday = props.holidays.get(date);
          const tone = holiday !== undefined || weekdayOf(date) === 0 ? "is-red" : weekdayOf(date) === 6 ? "is-blue" : "";

          return (
            <li
              key={date}
              className={`week-day ${date === props.today ? "is-today" : ""} ${date === props.selected ? "is-selected" : ""} ${date === dropOn ? "is-drop" : ""}`}
              onContextMenu={(event) => openDayMenu(event, date)}
              onDragOver={(event) => {
                if (isItemDrag(event)) {
                  event.preventDefault();
                  setDropOn(date);
                }
              }}
              onDragLeave={(event) => {
                // Into a child of this day is still over it.
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropOn(undefined);
              }}
              onDrop={(event) => {
                const item = droppedItem(event);

                setDropOn(undefined);

                if (item !== undefined) {
                  event.preventDefault();
                  props.onMove(item.id, item.date, date);
                }
              }}
            >
              <button type="button" className={`week-head ${tone}`} onClick={() => props.onSelect(date)}>
                <span className="week-weekday">{weekdayName(date)}</span>
                <span className="week-date num">{partsOf(date).day}</span>
              </button>
              {holiday !== undefined && <span className="week-holiday">{holiday}</span>}
              <DayItems date={date} occurrences={occurrences} categories={props.categories} onSelect={props.onSelect} onEdit={props.onEdit} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type DayItemsProps = Pick<WeekPaneProps, "categories" | "onSelect" | "onEdit"> & { date: IsoDate; occurrences: Occurrence[] };

/** One day's items, as many as its column shows whole, then "+n" for the rest. */
function DayItems({ date, occurrences, categories, onSelect, onEdit }: DayItemsProps) {
  const openMenu = useContext(ItemMenu);
  const list = useRef<HTMLUListElement>(null);
  const fit = useWholeRows(list, occurrences.length);
  const left = occurrences.length - Math.min(fit, VISIBLE_PER_DAY);

  return (
    <ul ref={list} className="week-items">
      {occurrences.slice(0, VISIBLE_PER_DAY).map(({ item, done }, index) => (
        // Rows that do not fit go after "+n", unseen.
        <li key={item.id} className={index < fit ? "" : "is-over"}>
          <button type="button" draggable onDragStart={(event) => startDrag(event, item.id, date)} className={`week-item item-open ${done ? "is-done" : ""}`} onClick={() => onEdit(item, date)} onContextMenu={(event) => openMenu(event, item, date)}>
            <ItemMark
              category={categories.find((c) => c.id === item.categoryId)}
              task={item.kind === "task"}
              done={done}
            />
            <span className="week-item-time num">{startLabel(item.time)}</span>
            <span className="week-item-title">{item.title}</span>
          </button>
        </li>
      ))}
      {left > 0 && (
        <li data-more>
          {/* The day pane lists them all. */}
          <button type="button" className="week-more" onClick={() => onSelect(date)} aria-label={`${partsOf(date).day}일 외 ${left}개 보기`}>
            +{left}
          </button>
        </li>
      )}
    </ul>
  );
}
