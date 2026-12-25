import { expect, test } from "vitest";
import { wholeRows } from "./fitRows";

// Rows of 20 and 40px, 4px apart, "+n" 16px high.
const rows = [20, 40, 20, 40, 20];

test("everything that fits is shown, with no room kept for +n", () => {
  expect(wholeRows({ rows, total: 5, height: 156, gap: 4, more: 16 })).toBe(5);
});

test("a row cut at the bottom gives way to +n", () => {
  // Three rows end at 88 and +n needs 20 more; 107 has room for two.
  expect(wholeRows({ rows, total: 5, height: 108, gap: 4, more: 16 })).toBe(3);
  expect(wholeRows({ rows, total: 5, height: 107, gap: 4, more: 16 })).toBe(2);
});

test("items never listed (the sixth on) count as left over too", () => {
  expect(wholeRows({ rows, total: 8, height: 156, gap: 4, more: 16 })).toBe(4);
  expect(wholeRows({ rows, total: 8, height: 176, gap: 4, more: 16 })).toBe(5);
});

test("with no room at all only +n is left, and no items need nothing", () => {
  expect(wholeRows({ rows, total: 5, height: 18, gap: 4, more: 16 })).toBe(0);
  expect(wholeRows({ rows: [], total: 0, height: 0, gap: 4, more: 16 })).toBe(0);
});
