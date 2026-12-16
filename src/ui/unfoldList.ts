/**
 * Whether a list of `height` opens upward from its day cell: only when it does not fit below and there is more room
 * above. `top` is where the visible area starts (below the input bar that stays on top of a narrow window).
 */
export function opensUp(cell: { top: number; bottom: number }, height: number, windowHeight: number, top = 0): boolean {
  const below = windowHeight - cell.top;

  return height > below && cell.bottom - top > below;
}

/** The bottom of the sentence input while it sticks to the window's top, else 0. */
function visibleTop(): number {
  const bar = document.querySelector(".top-bar");

  return bar !== null && getComputedStyle(bar).position === "sticky" ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
}

/** The invisible margin around the list (.month-full::before): past the window's bottom it gives the page a scrollbar. */
const MARGIN_PX = 16;

/** Points a day cell's unfolded full list to the side of the window it fits in. */
export function placeList(cell: HTMLElement): void {
  const list = cell.querySelector<HTMLElement>(".month-full");

  if (list === null) {
    return;
  }

  // 글자 크기 zooms the page: rectangles and the window are in zoomed pixels, the margin is not.
  const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1;

  // Measured as it opens downward, its usual way.
  list.classList.remove("opens-up");
  list.classList.toggle("opens-up", opensUp(cell.getBoundingClientRect(), list.getBoundingClientRect().height + MARGIN_PX * zoom, window.innerHeight, visibleTop()));
}
