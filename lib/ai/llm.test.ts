import { NextRequest } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/generate-diagram/route";
import {
  FreeLimitError,
  generateDiagram,
  type ProviderConfig,
} from "@/lib/ai/llm";

// the Groq client keeps the fetch it finds when llm.ts is imported
const fetchMock = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  globalThis.fetch = mock;
  return mock;
});

const sleepMock = vi.hoisted(() => vi.fn());
vi.mock("node:timers/promises", () => ({ setTimeout: sleepMock }));

const MAIN = "qwen/qwen3.8-27b";
const FALLBACK = "openai/gpt-oss-120b";

function drawn(): Response {
  const graph = {
    direction: "LR",
    nodes: [{ id: "login", label: "Login", color: "blue" }],
    edges: [],
    groups: [],
  };
  return Response.json({
    choices: [{ message: { content: JSON.stringify(graph) } }],
  });
}

function refused(retryAfter?: string): Response {
  return Response.json(
    { error: { message: "Rate limit reached", code: "rate_limit_exceeded" } },
    { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} },
  );
}

function modelsAsked(): string[] {
  return fetchMock.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)).model,
  );
}

function generateFree(signal?: AbortSignal) {
  return generateDiagram("add login", null, "freeform", null, null, signal);
}

beforeEach(() => {
  fetchMock.mockReset();
  sleepMock.mockReset();
  vi.stubEnv("GROQ_API_KEY", "test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("free AI limit", () => {
  test("uses the second model when the first refuses", async () => {
    fetchMock
      .mockResolvedValueOnce(refused("6"))
      .mockResolvedValueOnce(drawn());
    await generateFree();
    expect(modelsAsked()).toEqual([MAIN, FALLBACK]);
  });

  test("waits and asks the model that is free soonest", async () => {
    fetchMock
      .mockResolvedValueOnce(refused("6"))
      .mockResolvedValueOnce(refused("60"))
      .mockResolvedValueOnce(drawn());
    const { graph } = await generateFree();
    expect(sleepMock.mock.calls[0][0]).toBeGreaterThanOrEqual(6000);
    expect(graph.nodes[0].id).toBe("login");
    expect(modelsAsked()).toEqual([MAIN, FALLBACK, MAIN]);
  });

  test("retries only once, then reports the newest wait", async () => {
    fetchMock
      .mockResolvedValueOnce(refused("6"))
      .mockResolvedValueOnce(refused("6"))
      .mockResolvedValueOnce(refused("30"));
    await expect(generateFree()).rejects.toMatchObject({
      name: "FreeLimitError",
      retryAfterSeconds: 30,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("reports a long wait without retrying", async () => {
    fetchMock
      .mockResolvedValueOnce(refused())
      .mockResolvedValueOnce(refused("864"));
    await expect(generateFree()).rejects.toMatchObject({
      name: "FreeLimitError",
      retryAfterSeconds: 864,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("reports no wait when none is given", async () => {
    fetchMock.mockImplementation(async () => refused());
    await expect(generateFree()).rejects.toMatchObject({
      name: "FreeLimitError",
      retryAfterSeconds: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("a server error isn't reported as the free limit", async () => {
    fetchMock
      .mockResolvedValueOnce(refused("1"))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }));
    await expect(generateFree()).rejects.not.toBeInstanceOf(FreeLimitError);
  });

  test("a cancelled prompt doesn't go on to the second model", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const generation = generateFree(controller.signal);
    setTimeout(() => controller.abort(), 10);
    await expect(generation).rejects.toThrow();
    expect(modelsAsked()).toEqual([MAIN]);
  });

  test("a cancelled prompt stops waiting to retry", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => refused("5"));
    const { setTimeout: realSleep } = await vi.importActual<
      typeof import("node:timers/promises")
    >("node:timers/promises");
    sleepMock.mockImplementation(realSleep);
    const generation = generateFree(controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(generation).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

test("a limit on someone's own key isn't reported as the free limit", async () => {
  fetchMock.mockImplementation(
    async () =>
      new Response("{}", { status: 429, headers: { "retry-after-ms": "1" } }),
  );
  // that client is made per request, so it uses the stubbed fetch too
  const generation = generateDiagram("add login", null, "freeform", null, {
    provider: "google",
    apiKey: "test",
  });
  await expect(generation).rejects.not.toBeInstanceOf(FreeLimitError);
});

describe("no Groq key on the server", () => {
  const ownKey: ProviderConfig = { provider: "openrouter", apiKey: "test" };

  function postPrompt(providerConfig: ProviderConfig): Promise<Response> {
    return POST(
      new NextRequest("http://localhost/api/generate-diagram", {
        method: "POST",
        body: JSON.stringify({ transcript: "add login", providerConfig }),
      }),
    );
  }

  beforeEach(() => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  test("the free tier reports it without asking Groq", async () => {
    await expect(generateFree()).rejects.toMatchObject({
      name: "MissingGroqKeyError",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("someone's own key still works", async () => {
    fetchMock.mockResolvedValueOnce(drawn());
    const { graph } = await generateDiagram(
      "add login",
      null,
      "freeform",
      null,
      ownKey,
    );
    expect(graph.nodes[0].id).toBe("login");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("the route names it when no key is saved", async () => {
    const res = await postPrompt({ ...ownKey, apiKey: "" });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "missing_groq_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the route names it after rejecting someone's own key", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: "bad key" } }, { status: 401 }),
    );
    const res = await postPrompt(ownKey);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "missing_groq_key" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("other server errors keep the general reply", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response("{}", { status: 500, headers: { "retry-after-ms": "1" } }),
    );
    const res = await postPrompt(ownKey);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to generate diagram" });
  });
});
