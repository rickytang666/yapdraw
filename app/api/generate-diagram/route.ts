import { APICallError, RetryError } from "ai";
import type { NextRequest } from "next/server";
import {
  CutOffReplyError,
  FreeLimitError,
  generateDiagram,
  MissingGroqKeyError,
} from "@/lib/ai/llm";
import type { ProviderConfig } from "@/lib/ai/llm";
import type { GraphResponse } from "@/types/diagram";
import type { DiagramType } from "@/types/library";

function isRejectedKey(err: unknown): boolean {
  const lastError = RetryError.isInstance(err) ? err.lastError : err;
  if (!APICallError.isInstance(lastError)) return false;
  const { statusCode, message } = lastError;
  if (statusCode === 401 || statusCode === 403) return true;
  // Google answers a bad key with a 400
  return statusCode === 400 && /valid api key/i.test(message);
}

export async function POST(request: NextRequest) {
  try {
    let body: {
      transcript?: string;
      currentGraph?: GraphResponse;
      diagramType?: DiagramType;
      manualEditDebrief?: {
        text: string;
        deletedNodeIds: string[];
        deletedEdgeKeys: Array<{ from: string; to: string }>;
      };
      providerConfig?: ProviderConfig;
    };

    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "request body must be valid JSON" },
        { status: 400 },
      );
    }

    if (typeof body.transcript !== "string" || !body.transcript.trim()) {
      return Response.json(
        { error: "transcript is required and must be a non-empty string" },
        { status: 400 },
      );
    }

    const args = [
      body.transcript,
      body.currentGraph,
      body.diagramType,
      body.manualEditDebrief,
    ] as const;

    try {
      const { elements, graph, files } = await generateDiagram(
        ...args,
        body.providerConfig,
        request.signal,
      );
      return Response.json({ elements, graph, files });
    } catch (err) {
      // bad BYOK → retry on server Groq
      if (isRejectedKey(err) && body.providerConfig?.apiKey) {
        const { elements, graph, files } = await generateDiagram(
          ...args,
          null,
          request.signal,
        );
        return Response.json({ elements, graph, files, usedFallback: true });
      }
      throw err;
    }
  } catch (error) {
    // a newer prompt replaced this one, so nobody reads the reply
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof FreeLimitError) {
      return Response.json(
        { error: error.message, retryAfterSeconds: error.retryAfterSeconds },
        { status: 429 },
      );
    }
    if (error instanceof MissingGroqKeyError) {
      return Response.json(
        { error: error.message, code: "missing_groq_key" },
        { status: 500 },
      );
    }
    if (error instanceof CutOffReplyError) {
      return Response.json(
        { error: error.message, code: "reply_cut_off" },
        { status: 422 },
      );
    }
    if (error instanceof Error && error.message.includes("empty graph")) {
      return Response.json({ skipped: true });
    }
    if (error instanceof Error && error.message.includes("timeout")) {
      return Response.json({ error: "LLM request timed out" }, { status: 503 });
    }

    // the whole error holds the user's prompt
    console.error(
      "generate-diagram error:",
      error instanceof Error ? error.stack : error,
    );
    return Response.json(
      { error: "Failed to generate diagram" },
      { status: 500 },
    );
  }
}
