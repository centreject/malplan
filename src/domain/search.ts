import type { IsoDate } from "./date";
import type { Category, Item } from "./item";
import { lastDate, lookaheadDays } from "./lists";
import { firstOccurrence } from "./schedule";

export type SearchResult = { item: Item; date: IsoDate | undefined };

/** How far ahead a recurring item's next occurrence is looked for. */
const LOOKAHEAD_DAYS = 400;

/**
 * Items whose title, place, note, category name or a checklist step contain the query, spaces aside ("정기검진" finds
 * "정기 검진"), or every word of it, each in any of them ("치과 강남"). Upcoming results come first (soonest first), then
 * past ones (latest first), then undated. `all` returns every item (for tests/lists).
 */
export function searchItems(items: Item[], query: string, today: IsoDate, options: { categories?: Category[]; all?: boolean } = {}): SearchResult[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");

  if (words.length === 0 && options.all !== true) {
    return [];
  }

  const categoryName = new Map((options.categories ?? []).map((c) => [c.id, c.name]));

  const hits = items.filter((item) => {
    const texts = [item.title, item.place ?? "", item.note ?? "", categoryName.get(item.categoryId) ?? "", ...(item.checklist ?? []).map((entry) => entry.text)]
      .map((text) => text.toLowerCase().replace(/\s/g, ""));

    const has = (word: string) => texts.some((text) => text.includes(word));

    return has(words.join("")) || words.every(has);
  });

  return hits
    .map((item) => ({ item, date: nearestDate(item, today) }))
    .toSorted((a, b) => {
      const byRank = rank(a.date, today) - rank(b.date, today);
      const byDate = (a.date ?? "").localeCompare(b.date ?? "");

      return byRank !== 0 ? byRank : rank(a.date, today) === 1 ? -byDate : byDate;
    });
}

function nearestDate(item: Item, today: IsoDate): IsoDate | undefined {
  switch (item.when.kind) {
    case "single":
      return item.when.date;
    case "range":
      return item.when.end < today ? item.when.end : item.when.start < today ? today : item.when.start;
    case "recurring": {
      const from = item.when.rule.start > today ? item.when.rule.start : today;

      // An ended series opens on its last real occurrence: its end date need not be one ("10/12까지 매주 수요일").
      return firstOccurrence(item.when.rule, from, lookaheadDays(item.when.rule, LOOKAHEAD_DAYS)) ?? lastDate(item) ?? item.when.rule.start;
    }

    case "none":
      return undefined;
  }
}

/** 0 = upcoming (soonest first), 1 = past (latest first), 2 = undated. */
function rank(date: IsoDate | undefined, today: IsoDate): number {
  if (date === undefined) {
    return 2;
  }

  return date >= today ? 0 : 1;
}
