import { setTimeout as sleep } from "node:timers/promises";
import {
  createAnthropic,
  type AnthropicLanguageModelOptions,
} from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { groq, type GroqLanguageModelChatOptions } from "@ai-sdk/groq";
import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, generateText, type LanguageModel } from "ai";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";
import type { DiagramType } from "@/types/library";
import { getSystemPrompt } from "./prompts";
import { PROVIDERS, type UserProvider } from "./providers";
import { layoutGraph } from "../render/layout";
import { fetchIcons } from "../render/icons";

export interface ProviderConfig {
  provider: UserProvider;
  apiKey: string; // empty → Groq
}

interface Prompt {
  instructions: string;
  prompt: string;
}

type Completion = Awaited<ReturnType<typeof generateText>>;

// a base URL in the server env would otherwise redirect people's keys
function createUserModel({ provider, apiKey }: ProviderConfig): LanguageModel {
  switch (provider) {
    case "openrouter":
      return createOpenRouter({ apiKey })(PROVIDERS.openrouter.model);
    case "google":
      return createGoogle({ apiKey })(PROVIDERS.google.model);
    case "anthropic":
      return createAnthropic({
        apiKey,
        baseURL: "https://api.anthropic.com/v1",
      })(PROVIDERS.anthropic.model);
    case "openai":
      return createOpenAI({
        apiKey,
        baseURL: "https://api.openai.com/v1",
      })(PROVIDERS.openai.model);
  }
}

// Claude and GPT think first unless told not to, which is slow for live speech
const USER_MODEL_OPTIONS = {
  anthropic: {
    thinking: { type: "disabled" },
  } satisfies AnthropicLanguageModelOptions,
  openai: {
    reasoningEffort: "none",
    // OpenAI keeps replies on its servers by default
    store: false,
  } satisfies OpenAILanguageModelResponsesOptions,
};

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

const MAX_TOKENS = 8000;
const GROQ_MODEL = {
  id: "qwen/qwen3.8-27b",
  // Groq refuses more of Qwen's prompts when this is higher
  maxOutputTokens: 3000,
  reasoningEffort: "none",
} as const;
const GROQ_FALLBACK_MODEL = {
  id: "openai/gpt-oss-120b",
  maxOutputTokens: MAX_TOKENS,
  reasoningEffort: "low",
} as const;

type GroqModel = typeof GROQ_MODEL | typeof GROQ_FALLBACK_MODEL;

function requestGroq(
  { id, maxOutputTokens, reasoningEffort }: GroqModel,
  prompt: Prompt,
  signal?: AbortSignal,
): Promise<Completion> {
  return generateText({
    ...prompt,
    // groq() reads GROQ_API_KEY from the server env
    model: groq(id),
    maxOutputTokens,
    temperature: 0.2,
    providerOptions: {
      groq: { reasoningEffort } satisfies GroqLanguageModelChatOptions,
    },
    // requestFreeCompletion does its own retry, inside the time budget
    maxRetries: 0,
    timeout: FREE_MODEL_TIMEOUT_MS,
    abortSignal: signal,
  });
}

function isCutOff(completion: Completion): boolean {
  return completion.finishReason === "length";
}

function isRateLimit(err: unknown): err is APICallError {
  return APICallError.isInstance(err) && err.statusCode === 429;
}

function readRetryAfter(err: unknown): number | null {
  if (!isRateLimit(err)) return null;
  // Groq sends no header when it counts the prompt as over the whole limit
  const seconds = Number.parseFloat(err.responseHeaders?.["retry-after"] ?? "");
  return Number.isNaN(seconds) ? null : seconds;
}

async function requestFreeCompletion(
  prompt: Prompt,
  signal?: AbortSignal,
): Promise<Completion> {
  if (!process.env.GROQ_API_KEY) throw new MissingGroqKeyError();

  const deadline = Date.now() + FREE_BUDGET_MS;
  const refusals: Array<{ model: GroqModel; waitSeconds: number }> = [];

  for (const model of [GROQ_MODEL, GROQ_FALLBACK_MODEL]) {
    const isLastModel = model === GROQ_FALLBACK_MODEL;
    try {
      const completion = await requestGroq(model, prompt, signal);
      if (isLastModel || !isCutOff(completion)) return completion;
      console.warn(`${model.id} reply was cut off`);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (isLastModel && !isRateLimit(err)) throw err;
      // the whole error holds the user's prompt
      console.warn(`${model.id} failed:`, String(err));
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
    return await requestGroq(soonest.model, prompt, signal);
  } catch (err) {
    if (!isRateLimit(err)) throw err;
    throw new FreeLimitError(readRetryAfter(err));
  }
}

async function requestCompletion(
  prompt: Prompt,
  config?: ProviderConfig | null,
  signal?: AbortSignal,
): Promise<Completion> {
  if (config?.apiKey) {
    // no temperature: recent Claude and Gemini models reject or ignore it
    return generateText({
      ...prompt,
      model: createUserModel(config),
      maxOutputTokens: MAX_TOKENS,
      providerOptions: USER_MODEL_OPTIONS,
      // more would leave someone out of quota waiting on an error
      maxRetries: 1,
      abortSignal: signal,
    });
  }

  return requestFreeCompletion(prompt, signal);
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
    { instructions: getSystemPrompt(diagramType), prompt: userMessage },
    providerConfig,
    signal,
  );
  if (isCutOff(response)) throw new CutOffReplyError();
  if (response.finishReason === "content-filter") {
    throw new Error("AI refused the prompt");
  }
  const content = response.text;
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
