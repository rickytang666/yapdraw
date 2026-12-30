import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/generate-diagram/route";
import {
  FreeLimitError,
  generateDiagram,
  type ProviderConfig,
} from "@/lib/ai/llm";
import { PROVIDER_IDS, PROVIDERS, type UserProvider } from "@/lib/ai/providers";
import type { GraphResponse } from "@/types/diagram";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);

const sleepMock = vi.hoisted(() => vi.fn());
vi.mock("node:timers/promises", () => ({ setTimeout: sleepMock }));

const MAIN = "qwen/qwen3.8-27b";
const FALLBACK = "openai/gpt-oss-120b";

type Service = UserProvider | "groq";

// each service's own reply format, with the fields its package checks for
function reply(
  content: string,
  service: Service,
  { isCutOff = false } = {},
): Response {
  const usage = { input_tokens: 1, output_tokens: 1 };
  if (service === "anthropic") {
    return Response.json({
      type: "message",
      id: "1",
      model: "test",
      content: [{ type: "text", text: content }],
      stop_reason: isCutOff ? "max_tokens" : "end_turn",
      usage,
    });
  }
  if (service === "openai") {
    const text = { type: "output_text", text: content, annotations: [] };
    return Response.json({
      id: "1",
      created_at: 1,
      model: "test",
      output: [
        { type: "message", role: "assistant", id: "1", content: [text] },
      ],
      incomplete_details: isCutOff ? { reason: "max_output_tokens" } : null,
      usage,
    });
  }
  if (service === "google") {
    return Response.json({
      candidates: [
        {
          content: { role: "model", parts: [{ text: content }] },
          finishReason: isCutOff ? "MAX_TOKENS" : "STOP",
        },
      ],
    });
  }
  return Response.json({
    id: "1",
    model: "test",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: isCutOff ? "length" : "stop",
      },
    ],
  });
}

function drawn(service: Service = "groq"): Response {
  const graph = {
    direction: "LR",
    nodes: [{ id: "login", label: "Login", color: "blue" }],
    edges: [],
    groups: [],
  };
  return reply(JSON.stringify(graph), service);
}

function cutOff(service: Service = "groq"): Response {
  const content = '{"nodes":[{"id":"login","label":"Login"},{"id":"da';
  return reply(content, service, { isCutOff: true });
}

function rejectedKey(provider: UserProvider): Response {
  // Google answers a bad key with a 400
  const isGoogle = provider === "google";
  const message = isGoogle
    ? "API key not valid. Please pass a valid API key."
    : "invalid key";
  const code = isGoogle ? 400 : 401;
  return Response.json(
    { type: "error", error: { code, type: "error", status: "error", message } },
    { status: code },
  );
}

function hang(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    const { signal } = init ?? {};
    signal?.addEventListener("abort", () => reject(signal.reason));
  });
}

function overloaded(): Response {
  return Response.json({ error: { message: "overloaded" } }, { status: 503 });
}

function postPrompt(prompt: {
  providerConfig?: ProviderConfig;
  currentGraph?: GraphResponse;
}): Promise<Response> {
  return POST(
    new NextRequest("http://localhost/api/generate-diagram", {
      method: "POST",
      body: JSON.stringify({ transcript: "add login", ...prompt }),
    }),
  );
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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

  test("uses the second model when the first hangs", async () => {
    vi.useFakeTimers();
    // fake timers don't reach the real AbortSignal.timeout
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    fetchMock.mockImplementationOnce(hang).mockResolvedValueOnce(drawn());
    const free = generateFree();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(modelsAsked()).toEqual([MAIN, FALLBACK]);
    expect((await free).graph.nodes[0].id).toBe("login");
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

describe.each(PROVIDER_IDS)("someone's own %s key", (provider) => {
  const providerConfig: ProviderConfig = { provider, apiKey: "own-key" };

  test("asks that service's model with the key", async () => {
    fetchMock.mockResolvedValueOnce(drawn(provider));
    const res = await postPrompt({ providerConfig });
    expect((await res.json()).graph.nodes[0].id).toBe("login");
    const [url, init] = fetchMock.mock.calls[0];
    // Google takes the model in the URL, the others in the body
    expect(`${url} ${init?.body}`).toContain(PROVIDERS[provider].model);
    expect(JSON.stringify([...new Headers(init?.headers)])).toContain(
      "own-key",
    );
  });

  test("reports a cut-off reply", async () => {
    fetchMock.mockResolvedValueOnce(cutOff(provider));
    const res = await postPrompt({ providerConfig });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "reply_cut_off" });
  });

  test("uses the free tier when the key is rejected", async () => {
    fetchMock
      .mockResolvedValueOnce(rejectedKey(provider))
      .mockResolvedValueOnce(drawn());
    const res = await postPrompt({ providerConfig });
    expect(await res.json()).toMatchObject({ usedFallback: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("someone's own key when its service struggles", () => {
  const providerConfig: ProviderConfig = {
    provider: "anthropic",
    apiKey: "own-key",
  };

  test("tries once more after an overload", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(overloaded())
      .mockResolvedValueOnce(drawn("anthropic"));
    const res = postPrompt({ providerConfig });
    await vi.runAllTimersAsync();
    expect((await res).status).toBe(200);
  });

  test("gives up after one retry", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => overloaded());
    const res = postPrompt({ providerConfig });
    await vi.runAllTimersAsync();
    expect((await res).status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("uses the free tier when the retry rejects the key", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(overloaded())
      .mockResolvedValueOnce(rejectedKey("anthropic"))
      .mockResolvedValueOnce(drawn());
    const res = postPrompt({ providerConfig });
    await vi.runAllTimersAsync();
    expect(await (await res).json()).toMatchObject({ usedFallback: true });
  });
});

test.each([
  ["anthropic", "ANTHROPIC_BASE_URL", "https://api.anthropic.com/"],
  ["openai", "OPENAI_BASE_URL", "https://api.openai.com/"],
] as const)(
  "the server's settings can't redirect someone's %s key",
  async (provider, variable, home) => {
    vi.stubEnv(variable, "https://elsewhere.example/v1");
    fetchMock.mockResolvedValueOnce(drawn(provider));
    await postPrompt({ providerConfig: { provider, apiKey: "own-key" } });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(new RegExp(`^${home}`));
  },
);

test("Claude and GPT answer without thinking first", async () => {
  for (const provider of ["anthropic", "openai"] as const) {
    fetchMock.mockResolvedValueOnce(drawn(provider));
    await postPrompt({ providerConfig: { provider, apiKey: "test" } });
  }
  const [claude, gpt] = fetchMock.mock.calls.map(([, init]) =>
    JSON.parse(String(init?.body)),
  );
  expect(claude.thinking).toEqual({ type: "disabled" });
  expect(gpt).toMatchObject({ reasoning: { effort: "none" }, store: false });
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

describe("a reply that isn't a full diagram", () => {
  const currentGraph: GraphResponse = {
    nodes: [{ id: "shop", label: "Shop" }],
    edges: [],
  };

  test.each([
    ["a new diagram", {}],
    ["an existing diagram", { currentGraph }],
  ])("reports a cut-off reply for %s", async (_, prompt) => {
    fetchMock.mockImplementation(async () => cutOff());
    const res = await postPrompt(prompt);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "reply_cut_off" });
  });

  test("the second model redraws what the first cut off", async () => {
    fetchMock.mockResolvedValueOnce(cutOff()).mockResolvedValueOnce(drawn());
    const { graph } = await generateFree();
    expect(graph.nodes[0].id).toBe("login");
    expect(modelsAsked()).toEqual([MAIN, FALLBACK]);
  });

  test("a cut-off reply, then a refusal, is reported as the free limit", async () => {
    fetchMock
      .mockResolvedValueOnce(cutOff())
      .mockResolvedValueOnce(refused("60"));
    await expect(generateFree()).rejects.toMatchObject({
      name: "FreeLimitError",
      retryAfterSeconds: 60,
    });
  });

  test("reports a refusal instead of returning the old diagram", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(
      Response.json({
        type: "message",
        id: "1",
        model: "test",
        content: [{ type: "text", text: '{"nodes":[{"id":"sh' }],
        stop_reason: "refusal",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
    const res = await postPrompt({
      currentGraph,
      providerConfig: { provider: "anthropic", apiKey: "own-key" },
    });
    expect(res.status).toBe(500);
  });

  test("small talk shows no error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(async () =>
      reply('{"nodes":[],"edges":[]}', "groq"),
    );
    const onNew = await postPrompt({});
    expect(await onNew.json()).toEqual({ skipped: true });
    const onExisting = await postPrompt({ currentGraph });
    expect(await onExisting.json()).toMatchObject({ graph: currentGraph });
  });
});

describe("no Groq key on the server", () => {
  const ownKey: ProviderConfig = { provider: "openrouter", apiKey: "test" };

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
    fetchMock.mockResolvedValueOnce(drawn("openrouter"));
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
    const res = await postPrompt({
      providerConfig: { ...ownKey, apiKey: "" },
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "missing_groq_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the route names it after rejecting someone's own key", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: "bad key" } }, { status: 401 }),
    );
    const res = await postPrompt({ providerConfig: ownKey });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: "missing_groq_key" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("other server errors keep the general reply", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response("{}", { status: 500, headers: { "retry-after-ms": "1" } }),
    );
    const res = await postPrompt({ providerConfig: ownKey });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to generate diagram" });
  });
});
