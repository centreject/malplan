import { expect, test } from "vitest";
import { quoteCliPath } from "./McpSettings";

test("quoteCliPath keeps normal paths intact and doubles trailing backslashes for Windows CLI parsing", () => {
  expect(quoteCliPath("C:\\Users\\me\\sync")).toBe('"C:\\Users\\me\\sync"');
  expect(quoteCliPath("D:\\")).toBe('"D:\\\\"');
  expect(quoteCliPath("\\\\server\\share\\")).toBe('"\\\\server\\share\\\\"');
});
