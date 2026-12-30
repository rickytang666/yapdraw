import { setTimeout as sleep } from "node:timers/promises";
import OpenAI from "openai";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";
import type { DiagramType, UserProvider } from "@/types/library";
import { getSystemPrompt } from "./prompts";
import { layoutGraph } from "../render/layout";
import { fetchIcons } from "../render/icons";

export type { UserProvider };

export interface ProviderConfig {
  provider: UserProvider;
  apiKey: string; // empty → Groq
}

const USER_PROVIDERS: Record<UserProvider, { baseURL: string; model: string }> =
  {
    openrouter: {
      baseURL: "https://openrouter.ai/api/v1",
      model: "google/gemini-3.5-flash-lite",
    },
    google: {
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      model: "gemini-3.5-flash-lite",
    },
  };

// Google wraps errors in an array, which the OpenAI SDK reads as an empty body
async function fetchUnwrappingErrors(
  url: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  // react-doctor-disable-next-line react-doctor/no-fetch-response-used-without-status-check -- the next line checks it
  const res = await fetch(url, init);
  if (res.ok) return res;
  const body = await res.text();
  return new Response(body.trim().replace(/^\[([\s\S]*)\]$/, "$1"), res);
}

// both models and one retry must fit in the browser's 30s request timeout
const FREE_BUDGET_MS = 28_000;
const FREE_MODEL_TIMEOUT_MS = 14_000;
const MAX_RETRY_WAIT_MS = 12_000;
// Groq's estimate of a prompt's size varies, so its exact wait can fall a second short
const RETRY_CUSHION_MS = 2_000;

export class FreeLimitError extends Error {
  constructor(readonly retryAfterSeconds: number | null) {
    super("free AI limit reached");
    this.name = "FreeLimitError";
  }
}

export class MissingGroqKeyError extends Error {
  constructor() {
    super("GROQ_API_KEY not set");
    this.name = "MissingGroqKeyError";
  }
}

export class CutOffReplyError extends Error {
  constructor() {
    super("AI reply was cut off");
    this.name = "CutOffReplyError";
  }
}

// free tier; key from server env only
const groqClient = new OpenAI({
  baseURL: "https://api.groq.com/openai/v1",
  // the client throws without a key, which would break a build that has none set
  apiKey: process.env.GROQ_API_KEY || "EMPTY",
  timeout: FREE_MODEL_TIMEOUT_MS,
  maxRetries: 0,
});
const MAX_TOKENS = 8000;
const GROQ_MODEL = {
  model: "qwen/qwen3.8-27b",
  // Groq refuses more of Qwen's prompts when this is higher
  max_tokens: 3000,
  temperature: 0.2,
  reasoning_effort: "none",
} as const;
const GROQ_FALLBACK_MODEL = {
  model: "openai/gpt-oss-120b",
  max_tokens: MAX_TOKENS,
  temperature: 0.2,
  reasoning_effort: "low",
} as const;

type GroqModel = typeof GROQ_MODEL | typeof GROQ_FALLBACK_MODEL;

function requestGroq(
  model: GroqModel,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  signal?: AbortSignal,
): Promise<OpenAI.Chat.ChatCompletion> {
  return groqClient.chat.completions.create({ messages, ...model }, { signal });
}

function isCutOff(completion: OpenAI.Chat.ChatCompletion): boolean {
  return completion.choices[0]?.finish_reason === "length";
}

function readRetryAfter(err: unknown): number | null {
  if (!(err instanceof OpenAI.RateLimitError)) return null;
  // Groq sends no header when it counts the prompt as over the whole limit
  const seconds = Number.parseFloat(err.headers.get("retry-after") ?? "");
  return Number.isNaN(seconds) ? null : seconds;
}

async function requestFreeCompletion(
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  signal?: AbortSignal,
): Promise<OpenAI.Chat.ChatCompletion> {
  if (!process.env.GROQ_API_KEY) throw new MissingGroqKeyError();

  const deadline = Date.now() + FREE_BUDGET_MS;
  const refusals: Array<{ model: GroqModel; waitSeconds: number }> = [];

  for (const model of [GROQ_MODEL, GROQ_FALLBACK_MODEL]) {
    const isLastModel = model === GROQ_FALLBACK_MODEL;
    try {
      const completion = await requestGroq(model, messages, signal);
      if (isLastModel || !isCutOff(completion)) return completion;
      console.warn(`${model.model} reply was cut off`);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (isLastModel && !(err instanceof OpenAI.RateLimitError)) throw err;
      console.warn(`${model.model} failed:`, err);
      const waitSeconds = readRetryAfter(err);
      if (waitSeconds !== null) refusals.push({ model, waitSeconds });
    }
  }

  const [soonest] = refusals.sort((a, b) => a.waitSeconds - b.waitSeconds);
  if (!soonest) throw new FreeLimitError(null);
  const waitMs = soonest.waitSeconds * 1000 + RETRY_CUSHION_MS;
  const hasTimeToRetry =
    waitMs <= MAX_RETRY_WAIT_MS &&
    Date.now() + waitMs + FREE_MODEL_TIMEOUT_MS <= deadline;
  if (!hasTimeToRetry) throw new FreeLimitError(soonest.waitSeconds);

  await sleep(waitMs, undefined, { signal });
  try {
    return await requestGroq(soonest.model, messages, signal);
  } catch (err) {
    if (!(err instanceof OpenAI.RateLimitError)) throw err;
    throw new FreeLimitError(readRetryAfter(err));
  }
}

async function requestCompletion(
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  config?: ProviderConfig | null,
  signal?: AbortSignal,
): Promise<OpenAI.Chat.ChatCompletion> {
  if (config?.apiKey) {
    const { baseURL, model } = USER_PROVIDERS[config.provider];
    const client = new OpenAI({
      baseURL,
      apiKey: config.apiKey,
      fetch: fetchUnwrappingErrors,
    });
    // no temperature: Gemini 3.5 deprecates it and later models may reject it
    return client.chat.completions.create(
      { messages, max_tokens: MAX_TOKENS, model },
      { signal },
    );
  }

  return requestFreeCompletion(messages, signal);
}

function extractJSON(content: string): string {
  const fenceMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenceMatch) return fenceMatch[1].trim();

  const start = content.indexOf("{");
  if (start === -1) return content;
  let depth = 0;
  for (let i = start; i < content.length; i++) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") {
      depth--;
      if (depth === 0) return content.slice(start, i + 1);
    }
  }
  // truncated stream: best-effort from first `{`
  return content.slice(start);
}

export async function generateDiagram(
  transcript: string,
  currentGraph?: GraphResponse | null,
  diagramType: DiagramType = "freeform",
  manualEditDebrief?: {
    text: string;
    deletedNodeIds: string[];
    deletedEdgeKeys: Array<{ from: string; to: string }>;
  } | null,
  providerConfig?: ProviderConfig | null,
  signal?: AbortSignal,
): Promise<{
  elements: ExcalidrawElement[];
  graph: GraphResponse;
  files: import("@/types/diagram").BinaryFileData[];
}> {
  const userMessage = currentGraph
    ? `Current diagram:\n${JSON.stringify(currentGraph)}\n\n${manualEditDebrief ? `${manualEditDebrief.text}\n\n` : ""}Latest instruction:\n${transcript}`
    : transcript;

  const response = await requestCompletion(
    [
      { role: "system", content: getSystemPrompt(diagramType) },
      { role: "user", content: userMessage },
    ],
    providerConfig,
    signal,
  );
  if (isCutOff(response)) throw new CutOffReplyError();
  const content = response.choices[0]?.message?.content ?? "";
  if (!content) throw new Error("LLM returned empty content");

  const jsonStr = extractJSON(content);
  let graph: GraphResponse;

  try {
    graph = JSON.parse(jsonStr) as GraphResponse;
  } catch {
    console.warn("Failed to parse LLM response as JSON:", content);
    if (currentGraph && currentGraph.nodes.length > 0) {
      console.warn("Falling back to current graph");
      const { elements: fbElements, iconRequests: fbRequests } =
        layoutGraph(currentGraph);
      const fbFiles = fetchIcons(fbRequests);
      return { elements: fbElements, graph: currentGraph, files: fbFiles };
    }
    throw new Error("LLM returned empty graph");
  }

  // empty graph only if user asked to wipe — don't trust LLM alone
  const explicitWipe =
    /\b(delete|clear|wipe|erase|remove)\s+(every|all)(\s*thing)?\b/i.test(
      transcript,
    );

  if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    if (currentGraph && currentGraph.nodes.length > 0 && !explicitWipe) {
      console.warn(
        "LLM returned empty nodes; keeping current graph (no explicit wipe instruction)",
      );
      graph = currentGraph;
    } else if (!explicitWipe) {
      console.error("LLM returned empty graph. Parsed:", JSON.stringify(graph));
      console.error("Raw content:", content);
      throw new Error("LLM returned empty graph");
    }
  }

  // if ≥1 old id survives LLM output, restore accidental drops (never graph.remove / debrief deletes); 0 overlap = redesign, skip
  if (currentGraph && !explicitWipe) {
    const explicitlyRemovedNodes = new Set([
      ...(graph.remove?.nodes ?? []),
      ...(manualEditDebrief?.deletedNodeIds ?? []),
    ]);
    const explicitlyRemovedEdgeKeys = new Set([
      ...(graph.remove?.edges ?? []).map((e) => `${e.from}|${e.to}`),
      ...(manualEditDebrief?.deletedEdgeKeys ?? []).map(
        (e) => `${e.from}|${e.to}`,
      ),
    ]);
    const llmNodeIds = new Set(graph.nodes.map((n) => n.id));
    const overlap = currentGraph.nodes.filter(
      (n) => llmNodeIds.has(n.id) || explicitlyRemovedNodes.has(n.id),
    ).length;
    if (overlap > 0) {
      const restoredNodes = currentGraph.nodes.filter(
        (n) => !llmNodeIds.has(n.id) && !explicitlyRemovedNodes.has(n.id),
      );
      const allNodeIds = new Set(
        [...graph.nodes, ...restoredNodes].map((n) => n.id),
      );
      const llmEdgeKeys = new Set(graph.edges.map((e) => `${e.from}|${e.to}`));
      const restoredEdges = (currentGraph.edges ?? []).filter(
        (e) =>
          !llmEdgeKeys.has(`${e.from}|${e.to}`) &&
          !explicitlyRemovedEdgeKeys.has(`${e.from}|${e.to}`) &&
          !explicitlyRemovedNodes.has(e.from) &&
          !explicitlyRemovedNodes.has(e.to) &&
          allNodeIds.has(e.from) &&
          allNodeIds.has(e.to),
      );
      graph = {
        direction: graph.direction ?? currentGraph.direction,
        nodes: [...graph.nodes, ...restoredNodes],
        edges: [...graph.edges, ...restoredEdges],
        groups:
          graph.groups && graph.groups.length > 0
            ? graph.groups
            : (currentGraph.groups ?? []),
      };
    }
  }

  const { elements, iconRequests } = layoutGraph(graph);
  const files = fetchIcons(iconRequests);
  return { elements, graph, files };
}
