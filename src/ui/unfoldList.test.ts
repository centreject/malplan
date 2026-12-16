import { describe, expect, test } from "vitest";
import { opensUp } from "./unfoldList";

// A 70px day cell in an 860px window; the list starts at the cell's top going down, and at its bottom going up.
const cell = (top: number) => ({ top, bottom: top + 70 });

describe("which way a crowded day's list opens", () => {
  test("down while it fits below, whichever week it is", () => {
    expect(opensUp(cell(490), 85, 860)).toBe(false);
    expect(opensUp(cell(700), 85, 860)).toBe(false);
    expect(opensUp(cell(700), 160, 860)).toBe(false);
  });

  test("up once it would run past the window's bottom", () => {
    expect(opensUp(cell(700), 161, 860)).toBe(true);
    expect(opensUp(cell(770), 110, 860)).toBe(true);
  });

  test("fitting neither way, to the side with more room", () => {
    expect(opensUp(cell(100), 900, 860)).toBe(false);
    expect(opensUp(cell(700), 900, 860)).toBe(true);
  });

  test("the input bar stuck to the top is no room above", () => {
    expect(opensUp(cell(400), 480, 860)).toBe(true);
    expect(opensUp(cell(400), 480, 860, 86)).toBe(false);
  });
});
