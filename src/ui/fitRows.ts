import { useLayoutEffect, useState, type RefObject } from "react";

type Rows = {
  /** Heights of the rows laid out, from the top. */
  rows: number[];
  /** How many there are in all, listed or not. */
  total: number;
  height: number;
  gap: number;
  /** Height of the "+n" line. */
  more: number;
};

/** How many rows fit whole in `height`, with room for "+n" below them unless that is all of them. */
export function wholeRows({ rows, total, height, gap, more }: Rows): number {
  let end = -gap;
  let fit = 0;

  for (const [index, row] of rows.entries()) {
    end += gap + row;

    if (end + (index + 1 < total ? gap + more : 0) <= height) {
      fit = index + 1;
    }
  }

  return fit;
}

/** "+n" before it has been laid out once. */
const MORE_PX = 17;

/**
 * How many of a list's rows to show so that none is cut: the list is as high as its place allows, and its rows are
 * of different heights. The rows past that stay in the list, hidden, so they can be measured again.
 */
export function useWholeRows(list: RefObject<HTMLElement | null>, total: number): number {
  const [fit, setFit] = useState(total);

  useLayoutEffect(() => {
    const element = list.current;

    if (element === null) {
      return undefined;
    }

    const measure = () => {
      const rows = [...element.querySelectorAll<HTMLElement>(":scope > li:not([data-more])")].map((row) => row.offsetHeight);
      const more = element.querySelector<HTMLElement>(":scope > [data-more]")?.offsetHeight ?? MORE_PX;

      setFit(wholeRows({ rows, total, height: element.clientHeight, gap: Number.parseFloat(getComputedStyle(element).rowGap) || 0, more }));
    };

    measure();

    const resized = new ResizeObserver(measure);

    resized.observe(element);

    return () => resized.disconnect();
  });

  return fit;
}
