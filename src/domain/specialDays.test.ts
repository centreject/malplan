import { expect, test } from "vitest";
import { isStale, normalizeKey, specialDaysState, specialDaysUrl } from "./specialDays";

test("an Encoding key and its Decoding form normalize to the same key", () => {
  expect(normalizeKey("abc%2Bdef%3D%3D")).toBe("abc+def==");
  expect(normalizeKey("  abc+def==  ")).toBe("abc+def==");
});

test("request URL encodes the key exactly once", () => {
  const url = new URL(specialDaysUrl("abc+def==", 2026));

  expect(url.origin + url.pathname).toBe("https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo");
  expect(url.searchParams.get("serviceKey")).toBe("abc+def==");
  expect(url.searchParams.get("solYear")).toBe("2026");
  expect(url.searchParams.get("_type")).toBe("json");
  expect(url.searchParams.get("numOfRows")).toBe("100");
});

test("cache is stale after a week or when a year is missing", () => {
  const day = 24 * 60 * 60 * 1000;
  const cache = { fetchedAt: 0, years: [2026] };

  expect(isStale(cache, [2026], 6 * day)).toBe(false);
  expect(isStale(cache, [2026], 8 * day)).toBe(true);
  expect(isStale(cache, [2026, 2027], 1 * day)).toBe(true);
  expect(isStale(undefined, [2026], 0)).toBe(true);
});

test("saving the same key retries after failure and clears stale errors on key changes", () => {
  const initial = specialDaysState("key-a", "2026,2027", 1000, true, 0, undefined, undefined);

  expect(initial.shouldFetch).toBe(true);
  expect(initial.status).toEqual({ kind: "loading" });

  const failed = { run: initial.run, attempt: 0, failure: "HTTP 500" };
  const errored = specialDaysState("key-a", "2026,2027", 1000, true, 0, failed, 500);

  expect(errored.shouldFetch).toBe(false);
  expect(errored.status).toEqual({ kind: "error", message: "HTTP 500", fetchedAt: 500 });

  // Saving the same key bumps `requested`: clears the error and fetches again.
  const retried = specialDaysState("key-a", "2026,2027", 1000, true, 1, failed, 500);

  expect(retried.shouldFetch).toBe(true);
  expect(retried.status).toEqual({ kind: "loading" });

  // Replacing the key clears the old error immediately while the new request runs.
  const replaced = specialDaysState("key-b", "2026,2027", 1000, true, 0, failed, 500);

  expect(replaced.shouldFetch).toBe(true);
  expect(replaced.status).toEqual({ kind: "loading" });

  // Clearing the key turns it off; re-entering a different key on a fresh cache does not keep the old error.
  expect(specialDaysState("", "2026,2027", 1000, false, 0, failed, 500).status).toEqual({ kind: "off" });
  expect(specialDaysState("key-b", "2026,2027", 1000, false, 0, failed, 500).status).toEqual({ kind: "ok", fetchedAt: 500 });
});

test("manual refresh runs once on a fresh cache and does not re-fetch on later days", () => {
  const forced = specialDaysState("key-a", "2026,2027", 1000, false, 1, undefined, 500);

  expect(forced.shouldFetch).toBe(true);
  expect(forced.status).toEqual({ kind: "loading" });

  const settled = { run: forced.run, attempt: 1 };
  const nextDay = specialDaysState("key-a", "2026,2027", 2000, false, 1, settled, 1000);

  expect(nextDay.shouldFetch).toBe(false);
  expect(nextDay.status).toEqual({ kind: "ok", fetchedAt: 1000 });
});
