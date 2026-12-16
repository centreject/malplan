/** Whether a list of `height` opens upward from its day cell: only when it does not fit below and there is more room above. */
export function opensUp(cell: { top: number; bottom: number }, height: number, windowHeight: number): boolean {
  const below = windowHeight - cell.top;

  return height > below && cell.bottom > below;
}

/** Points a day cell's unfolded full list to the side of the window it fits in. */
export function placeList(cell: HTMLElement): void {
  const list = cell.querySelector<HTMLElement>(".month-full");

  if (list === null) {
    return;
  }

  // Measured as it opens downward, its usual way.
  list.classList.remove("opens-up");
  list.classList.toggle("opens-up", opensUp(cell.getBoundingClientRect(), list.offsetHeight, window.innerHeight));
}
