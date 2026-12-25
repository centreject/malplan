// Editing or deleting one occurrence of a recurring item: this one only, this and following, or all.
import { addDays, dayNumber, type IsoDate } from "./date";
import type { Item } from "./item";
import { expand, type Recurrence } from "./recurrence";
import { doneKey, firstOccurrence } from "./schedule";

export type SeriesScope = "this" | "future" | "all";

/** Apply `edited` (the dialog's version of `original`) to the occurrence on `date`. */
export function editOccurrence(
  items: Item[],
  original: Item,
  edited: Item,
  date: IsoDate,
  scope: SeriesScope,
  newId: () => string,
): Item[] {
  const rule = recurrenceOf(original);

  if (rule === undefined || scope === "all" || (scope === "future" && !hasEarlierOccurrence(rule, date))) {
    const replacement: Item =
      scope === "future" && rule !== undefined
        ? edited.when.kind === "recurring"
          ? edited.when.rule.start === rule.start && rule.start < date
            ? { ...edited, when: { kind: "recurring", rule: { ...edited.when.rule, start: date } } }
            : edited
          : carryDone(edited, original, date)
        : edited;

    return items.map((item) => (item.id === original.id ? replacement : item));
  }

  if (scope === "this") {
    const single = carryDone({
      ...edited,
      id: newId(),
      // Keep a date the user changed; otherwise the occurrence becomes a one-off on its own date.
      when: edited.when.kind === "recurring" ? { kind: "single", date } : edited.when,
    }, original, date);

    return items.flatMap((item) => (item.id === original.id ? [skip(original, rule, date), single] : [item]));
  }

  const head = endBefore(original, rule, date);

  const tail: Item = edited.when.kind === "recurring"
    ? { ...edited, id: newId(), when: { kind: "recurring", rule: { ...edited.when.rule, start: date } }, done: original.done.filter((d) => d >= date) }
    : carryDone({ ...edited, id: newId() }, original, date);

  return items.flatMap((item) => (item.id === original.id ? [head, tail] : [item]));
}

/** Looked up by id in `items`, so a caller holding an older copy never writes its stale fields back. */
export function deleteOccurrence(items: Item[], id: string, date: IsoDate, scope: SeriesScope): Item[] {
  const original = items.find((item) => item.id === id);

  if (original === undefined) {
    return items;
  }

  const rule = recurrenceOf(original);

  if (rule === undefined || scope === "all" || (scope === "future" && !hasEarlierOccurrence(rule, date))) {
    return items.filter((item) => item.id !== original.id);
  }

  const replacement = scope === "this" ? skip(original, rule, date) : endBefore(original, rule, date);

  return items.map((item) => (item.id === original.id ? replacement : item));
}

/**
 * A repeating task moved to other days as a whole ("매주 수요일" → 목요일): the new days before today were never due, so
 * they are skipped rather than all turning up as 밀린 할 일. Only where both rules ran: days before the old start or
 * after the old end are there because the user moved those.
 */
export function skipNewPast(edited: Item, original: Item, today: IsoDate): Item {
  const before = recurrenceOf(original);
  const rule = recurrenceOf(edited);

  if (before === undefined || rule === undefined || edited.kind !== "task") {
    return edited;
  }

  const yesterday = addDays(today, -1);

  const both = {
    from: before.start > rule.start ? before.start : rule.start,
    to: before.until !== undefined && before.until < yesterday ? before.until : yesterday,
  };

  const due = new Set(expand(before, both));
  const never = expand(rule, both).filter((date) => !due.has(date) && !edited.done.includes(date));

  return never.length === 0 ? edited : { ...edited, when: { kind: "recurring", rule: { ...rule, except: [...new Set([...(rule.except ?? []), ...never])].toSorted() } } };
}

/** A one-off made from the occurrence on `date`: done if that occurrence was, under its own key (it may have moved). */
function carryDone(item: Omit<Item, "done">, original: Item, date: IsoDate): Item {
  const key = doneKey({ ...item, done: [] }, undefined);

  return { ...item, done: original.done.includes(date) && key !== undefined ? [key] : [] };
}

function recurrenceOf(item: Item): Recurrence | undefined {
  return item.when.kind === "recurring" ? item.when.rule : undefined;
}

/** Whether `rule` actually occurs at least once before `date`; avoids leaving a 0-occurrence head on "future" splits. */
function hasEarlierOccurrence(rule: Recurrence, date: IsoDate): boolean {
  if (date <= rule.start) {
    return false;
  }

  return firstOccurrence(rule, rule.start, dayNumber(date) - dayNumber(rule.start) - 1) !== undefined;
}

function skip(item: Item, rule: Recurrence, date: IsoDate): Item {
  const except = [...new Set([...(rule.except ?? []), date])].toSorted();

  return { ...item, when: { kind: "recurring", rule: { ...rule, except } } };
}

function endBefore(item: Item, rule: Recurrence, date: IsoDate): Item {
  return {
    ...item,
    when: { kind: "recurring", rule: { ...rule, until: addDays(date, -1) } },
    done: item.done.filter((d) => d < date),
  };
}
