import { expect, test } from "vitest";
import { downloadFailed } from "./localModel";

test("hash mismatch resets received progress to zero because Rust removed the .part file", () => {
  const state = downloadFailed(2_800_000_000, "hash-mismatch");

  expect(state.phase).toBe("idle");
  expect(state.received).toBe(0);
  expect(state.error).toMatch(/SHA256/);
});

test("pause and network errors keep the received byte count for resuming", () => {
  expect(downloadFailed(500_000_000, "cancelled")).toEqual({
    phase: "idle",
    received: 500_000_000,
    error: undefined,
  });

  const failed = downloadFailed(500_000_000, "connection reset");

  expect(failed.phase).toBe("idle");
  expect(failed.received).toBe(500_000_000);
  expect(failed.error).toContain("connection reset");
});
