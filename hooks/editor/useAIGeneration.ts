"use client";

import { useEffect, useRef, useState } from "react";
import { db } from "@/lib/db";
import { buildDebrief, withCanvasLabels } from "@/lib/ai/debrief";
import {
  captureVersion,
  saveVersionBeforeChange,
  type UnsavedVersion,
} from "@/lib/aiVersions";
import type { LoadingPhase } from "@/components/editor/LoadingIndicator";
import type { ExcalidrawCanvasHandle } from "@/components/editor/ExcalidrawCanvas";
import type {
  ExcalidrawElement,
  GraphResponse,
  BinaryFileData,
} from "@/types/diagram";
import type { Diagram } from "@/types/library";
import type { UserSettings } from "@/hooks/useUserSettings";

export interface FreeLimit {
  retryAfterSeconds: number | null;
  isKeyRejected: boolean;
}

interface Options {
  id: string;
  diagram: Diagram | null | undefined;
  canvasRef: React.RefObject<ExcalidrawCanvasHandle | null>;
  settings: UserSettings;
}

function readErrorCode(reply: string): string | null {
  try {
    return JSON.parse(reply).code ?? null;
  } catch {
    // the host's own error pages aren't JSON
    return null;
  }
}

export function useAIGeneration({ id, diagram, canvasRef, settings }: Options) {
  const abortRef = useRef<AbortController | null>(null);
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [freeLimit, setFreeLimit] = useState<FreeLimit | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastGraph, setLastGraph] = useState<GraphResponse | null>(null);
  const lastGraphInitRef = useRef(false);
  const renderRef = useRef<Promise<unknown> | undefined>(undefined);
  const micVersionRef = useRef<UnsavedVersion | null>(null);
  const unansweredPromptsRef = useRef<string[]>([]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!diagram || lastGraphInitRef.current) return;
    // only the first load counts; later graphs come from generation
    lastGraphInitRef.current = true;
    // biome-ignore lint/nursery/useReactCompiler: the diagram loads from IndexedDB after the first render
    if (diagram.graph) setLastGraph(diagram.graph);
  }, [diagram]);

  function showError(msg: string) {
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    setErrorMessage(msg);
    errorTimerRef.current = setTimeout(() => setErrorMessage(null), 4000);
  }

  function handleMicStart() {
    if (!diagram) return;
    micVersionRef.current = captureVersion(
      diagram,
      canvasRef.current?.getElements() ?? diagram.elements,
      lastGraph,
    );
  }

  function handleMicStop() {
    micVersionRef.current = null;
  }

  async function handleSilence(text: string) {
    if (!text.trim() || !diagram || diagram.locked) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingPhase("generating");
    // a replaced prompt was never answered, so its words go out with this one
    unansweredPromptsRef.current.push(text.trim());
    const prompt = unansweredPromptsRef.current.join("\n");
    // read before the wait below, since stopping the mic clears it
    const micVersion = micVersionRef.current;

    // the previous diagram must be on the canvas before it is read below
    await renderRef.current;
    if (controller.signal.aborted) return;

    // a mic session keeps one version, from before its first change
    const versionBefore =
      micVersion ??
      captureVersion(
        diagram,
        canvasRef.current?.getElements() ?? diagram.elements,
        lastGraph,
      );

    try {
      const liveElements = canvasRef.current?.getElements() ?? [];
      const hasCanvas = liveElements.length > 0;
      const currentGraph =
        hasCanvas && lastGraph
          ? withCanvasLabels(lastGraph, liveElements)
          : null;
      const debrief = currentGraph && buildDebrief(liveElements, currentGraph);

      const res = await fetch("/api/generate-diagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: prompt,
          currentGraph,
          diagramType: diagram.diagramType,
          manualEditDebrief: debrief,
          providerConfig: {
            provider: settings.provider,
            apiKey: settings.apiKey,
          },
        }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(30000),
        ]),
      });
      // with a key saved, the free tier is only used after that key is rejected
      const hasOwnKey = settings.apiKey !== "";
      if (res.status === 429) {
        const { retryAfterSeconds } = await res.json();
        setFreeLimit({ retryAfterSeconds, isKeyRejected: hasOwnKey });
        return;
      }
      if (!res.ok) {
        const reply = await res.text();
        if (readErrorCode(reply) === "missing_groq_key") {
          showError(
            hasOwnKey
              ? "Your API key was rejected, and the server has no GROQ_API_KEY to fall back on. Check your key."
              : "GROQ_API_KEY is not set on the server. Set it, or add your own key in settings.",
          );
          return;
        }
        throw new Error(`diagram request failed (${res.status}): ${reply}`);
      }
      const data = await res.json();
      unansweredPromptsRef.current = [];
      setFreeLimit(null);
      if (data.skipped) return;
      if (data.usedFallback)
        showError("api key invalid — used free tier instead");
      if (!data.elements) throw new Error("response had no elements");

      const {
        elements,
        graph,
        files = [],
      }: {
        elements: ExcalidrawElement[];
        graph: GraphResponse;
        files: BinaryFileData[];
      } = data;
      setLastGraph(graph);
      setLoadingPhase("rendering");
      const render = canvasRef.current?.updateDiagram(elements, {
        replace: true,
        files,
      });
      renderRef.current = render?.catch(() => {});
      const isDrawn = await render;
      if (!isDrawn) return;

      await saveVersionBeforeChange(
        versionBefore,
        prompt,
        liveElements,
        elements,
      );
      // diagram.transcript is stale if the previous prompt saved after this one started
      await db.diagrams.update(id, (saved) => {
        saved.transcript = `${saved.transcript}\n${prompt}`.trim();
        saved.metadata = { ...saved.metadata, generatedVia: "voice" };
        saved.graph = graph;
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (err instanceof Error && err.name === "TimeoutError") {
        showError("took too long — try again");
      } else {
        console.error("Failed to generate diagram:", err);
        showError("something went wrong — try again");
      }
    } finally {
      // a replaced prompt must not clear the newer one's words or loading state
      if (abortRef.current === controller) {
        unansweredPromptsRef.current = [];
        setLoadingPhase("idle");
      }
    }
  }

  return {
    loadingPhase,
    isLoading: loadingPhase !== "idle",
    errorMessage,
    showError,
    freeLimit,
    dismissFreeLimit: () => setFreeLimit(null),
    replaceGraph: setLastGraph,
    handleMicStart,
    handleMicStop,
    handleSilence,
  };
}
