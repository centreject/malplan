// fetchModels and testConnection against a real HTTP server on 127.0.0.1 (an "OpenAI 호환 서버" on this PC, and the
// Claude API for the Anthropic SDK). Outside the desktop app the providers use window.fetch; in Node that is the global
// fetch, so `window` is pointed at globalThis. The desktop app's Rust HTTP client is not exercised here.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { aiFailureNote } from "./aiNote";
import { buildPrompt } from "./extract";
import { complete, fetchModels, testConnection, type LlmSettings } from "./providers";

type Seen = { method: string; path: string; auth: string | undefined; body: string };

type Reply = { status: number; body: string };

let server: Server;

let base = "";

let seen: Seen[] = [];

let reply: (request: Seen) => Reply = () => ({ status: 500, body: "" });

function handle(request: IncomingMessage, response: ServerResponse): void {
  let body = "";

  request.on("data", (chunk: Buffer) => {
    body += chunk.toString();
  });
  request.on("end", () => {
    const entry: Seen = { method: request.method ?? "", path: request.url ?? "", auth: request.headers.authorization, body };
    const { status, body: text } = reply(entry);

    seen.push(entry);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(text);
  });
}

beforeAll(async () => {
  vi.stubGlobal("window", globalThis);
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a server listening on a TCP port reports an AddressInfo, not a pipe name.
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  seen = [];
});

const custom = (overrides: Partial<LlmSettings> = {}): LlmSettings => ({ provider: "custom", apiKey: "", model: "qwen3:4b", baseUrl: base, saved: {}, ...overrides });

const chat = (content: string | null) => JSON.stringify({ choices: [{ message: { content } }] });

describe("fetchModels", () => {
  test("lists the server's models, sorted, asking with the key", async () => {
    reply = () => ({ status: 200, body: JSON.stringify({ data: [{ id: "qwen3:4b" }, { id: "models/gemma" }] }) });

    expect(await fetchModels(custom({ apiKey: "sk-1" }))).toEqual({ ok: true, models: ["gemma", "qwen3:4b"] });
    expect(seen).toEqual([{ method: "GET", path: "/v1/models", auth: "Bearer sk-1", body: "" }]);
  });

  test("no key, no Authorization header", async () => {
    reply = () => ({ status: 200, body: JSON.stringify({ data: [] }) });

    expect(await fetchModels(custom())).toEqual({ ok: true, models: [] });
    expect(seen[0]?.auth).toBeUndefined();
  });

  test("a refused key, a page that is not JSON, and a list of the wrong shape each say so", async () => {
    reply = () => ({ status: 401, body: "{}" });
    expect(await fetchModels(custom({ apiKey: "bad" }))).toEqual({ ok: false, message: "API 키가 맞지 않습니다. (HTTP 401)" });

    reply = () => ({ status: 200, body: "<html>login</html>" });
    expect(await fetchModels(custom())).toEqual({ ok: false, message: "OpenAI 호환 응답이 아닙니다. 주소를 확인하세요." });

    reply = () => ({ status: 200, body: JSON.stringify({ models: ["a"] }) });
    expect(await fetchModels(custom())).toEqual({ ok: false, message: "모델 목록을 읽을 수 없습니다. 주소를 확인하세요." });
  });

  test("nothing listening: a connection message, not a crash", async () => {
    const closed = createServer();

    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    // SAFETY: as above, a TCP listener.
    const port = (closed.address() as AddressInfo).port;

    await new Promise((resolve) => closed.close(resolve));

    const result = await fetchModels(custom({ baseUrl: `http://127.0.0.1:${port}/v1` }));

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.message).toMatch(/^서버에 연결하지 못했습니다/);
  });
});

describe("testConnection", () => {
  test("sends one small chat request with the model and key, and reports success", async () => {
    reply = () => ({ status: 200, body: chat("확인") });

    const result = await testConnection(custom({ apiKey: "sk-1" }));

    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect([seen[0]?.method, seen[0]?.path, seen[0]?.auth]).toEqual(["POST", "/v1/chat/completions", "Bearer sk-1"]);
    expect(JSON.parse(seen[0]?.body ?? "{}")).toMatchObject({ model: "qwen3:4b", temperature: 0 });
  });

  test("a custom server with no model name is called \"local\" without the reply schema", async () => {
    reply = () => ({ status: 200, body: chat("확인") });

    await testConnection(custom({ model: "" }));

    const body = JSON.parse(seen[0]?.body ?? "{}");

    expect(body.model).toBe("local");
    expect(body.response_format).toBeUndefined();
  });

  test("an empty or null reply is a failure that points at the model name", async () => {
    for (const content of ["", "   ", null]) {
      reply = () => ({ status: 200, body: chat(content) });

      expect(await testConnection(custom())).toEqual({ ok: false, message: "서버가 빈 응답을 보냈습니다. 모델 이름을 확인하세요." });
    }
  });

  test("an unknown model and a reply of the wrong shape each say so", async () => {
    reply = () => ({ status: 404, body: "{}" });
    expect(await testConnection(custom())).toEqual({ ok: false, message: "찾을 수 없습니다. 주소와 모델 이름을 확인하세요. (HTTP 404)" });

    reply = () => ({ status: 200, body: JSON.stringify({ choices: [] }) });
    expect((await testConnection(custom())).ok).toBe(false);
  });

  test("an address that may not be used sends nothing", async () => {
    expect(await testConnection(custom({ baseUrl: "http://ai.example.com/v1" }))).toMatchObject({ ok: false });
    expect(await testConnection(custom({ baseUrl: "" }))).toMatchObject({ ok: false });
    expect(seen).toEqual([]);
  });
});

const claude: LlmSettings = { provider: "anthropic", apiKey: "sk-ant-test", model: "claude-opus-5-5", baseUrl: "", saved: {} };

const prompt = buildPrompt("토요일 점심 민지랑 브런치", [{ id: "meet", name: "약속", colorSlot: 1 }], [], "2026-12-10");

/** A Messages API reply: a thinking block (its text omitted, as by default), then the reply text. */
const message = (stopReason: string, text: string) =>
  JSON.stringify({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 900, output_tokens: 2000 },
  });

const apiError = (status: number, type: string): Reply => ({ status, body: JSON.stringify({ type: "error", error: { type, message: "test" }, request_id: "req_test" }) });

describe("Claude API through the Anthropic SDK", () => {
  beforeAll(() => {
    // The SDK's own address setting: this server instead of api.anthropic.com.
    vi.stubEnv("ANTHROPIC_BASE_URL", new URL(base).origin);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  test("asks for the model with a small max_tokens at low effort, and returns the reply text", async () => {
    reply = () => ({ status: 200, body: message("end_turn", "확인") });

    expect(await testConnection(claude)).toMatchObject({ ok: true });
    expect([seen[0]?.method, seen[0]?.path, seen[0]?.auth]).toEqual(["POST", "/v1/messages", "Bearer sk-ant-test"]);
    expect(JSON.parse(seen[0]?.body ?? "{}")).toMatchObject({ model: "claude-opus-5-5", max_tokens: 2000, output_config: { effort: "low" } });
  });

  test("a reply cut off at max_tokens says so, whether half the JSON came back or only thinking", async () => {
    for (const text of ['{"title":"민지와 브', ""]) {
      reply = () => ({ status: 200, body: message("max_tokens", text) });

      expect(await testConnection(claude)).toEqual({ ok: false, message: "응답이 길이 제한에 걸려 중간에 잘렸습니다." });
    }

    // The note on the confirm screen when a sentence's reply was cut off.
    expect(aiFailureNote(await Promise.allSettled([complete(claude, prompt)]), "anthropic", undefined)).toBe(
      "AI 정리 실패: 응답이 길이 제한에 걸려 중간에 잘렸습니다. 규칙 기반 결과를 확인하세요.",
    );
  });

  test("a refusal says so, not that the server could not be reached", async () => {
    reply = () => ({ status: 200, body: message("refusal", "") });

    expect(await testConnection(claude)).toEqual({ ok: false, message: "요청이 거절되었습니다." });
  });

  test("an API error is read from the SDK's status, not its message text, and keeps its Korean text", async () => {
    reply = () => apiError(401, "authentication_error");
    // The same failure the OpenAI-compatible providers throw, so connectionErrorText reads every provider alike.
    await expect(complete(claude, prompt)).rejects.toThrow(/^HTTP 401$/);
    expect(await testConnection(claude)).toEqual({ ok: false, message: "API 키가 맞지 않습니다. (HTTP 401)" });

    reply = () => apiError(404, "not_found_error");
    expect(await testConnection(claude)).toEqual({ ok: false, message: "찾을 수 없습니다. 주소와 모델 이름을 확인하세요. (HTTP 404)" });
  });

  test("a timeout is read from the SDK's timeout error and keeps its Korean text", async () => {
    // fetch fails like this when the SDK's own timer aborts it.
    vi.stubGlobal("window", { fetch: () => Promise.reject(new DOMException("This operation was aborted", "AbortError")) });

    try {
      // The same failure fetch's own timeout gives the other providers.
      await expect(complete(claude, prompt)).rejects.toMatchObject({ name: "TimeoutError" });
      expect(await testConnection(claude)).toEqual({ ok: false, message: "응답을 기다리다 시간이 초과되었습니다." });
    } finally {
      vi.stubGlobal("window", globalThis);
    }
  });
});
