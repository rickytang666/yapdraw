"use client";

import { useEffect, useRef, useState } from "react";
import { db } from "@/lib/db";
import { buildDebrief } from "@/lib/ai/debrief";
import { useAIChangeHistory } from "@/hooks/editor/useAIChangeHistory";
import type { LoadingPhase } from "@/components/editor/LoadingIndicator";
import type { ExcalidrawCanvasHandle } from "@/components/editor/ExcalidrawCanvas";
import type {
  ExcalidrawElement,
  GraphResponse,
  BinaryFileData,
} from "@/types/diagram";
import type { Diagram } from "@/types/library";
import type { UserSettings } from "@/hooks/useUserSettings";

interface Options {
  id: string;
  diagram: Diagram | null | undefined;
  canvasRef: React.RefObject<ExcalidrawCanvasHandle | null>;
  settings: UserSettings;
}

export function useAIGeneration({ id, diagram, canvasRef, settings }: Options) {
  const aiHistory = useAIChangeHistory(id);
  const abortRef = useRef<AbortController | null>(null);
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastGraph, setLastGraph] = useState<GraphResponse | null>(null);
  const lastGraphInitRef = useRef(false);
  const lastAIVersionIdRef = useRef<string | null>(null);
  const renderRef = useRef<Promise<void> | undefined>(undefined);
  const micSessionRef = useRef<{
    versionId: string;
    startElements: ExcalidrawElement[];
    hasChanges: boolean;
  } | null>(null);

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

  async function handleMicStart() {
    if (!diagram) return;
    // one pre-AI version per mic session
    const startElements = canvasRef.current?.getElements() ?? diagram.elements;
    const versionId = await aiHistory.snapshotBeforeChange(
      startElements as ExcalidrawElement[],
      "",
      diagram.transcript,
      diagram.version,
    );
    micSessionRef.current = {
      versionId,
      startElements: startElements as ExcalidrawElement[],
      hasChanges: false,
    };
    lastAIVersionIdRef.current = versionId;
  }

  async function handleMicStop() {
    const session = micSessionRef.current;
    micSessionRef.current = null;
    // no successful gen → remove placeholder version row
    if (session && !session.hasChanges) {
      await db.versions.delete(session.versionId);
      lastAIVersionIdRef.current = null;
    }
  }

  async function handleSilence(text: string) {
    if (!text.trim() || !diagram || diagram.locked) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingPhase("generating");
    // read before the wait below, since stopping the mic clears it
    const session = micSessionRef.current;

    // the previous diagram must be on the canvas before it is read below
    await renderRef.current;
    if (controller.signal.aborted) return;

    // mic flow reuses session snapshot; keyboard-only takes a new one
    const snapshotElements = session
      ? session.startElements
      : ((canvasRef.current?.getElements() ??
          diagram.elements) as ExcalidrawElement[]);
    let versionId = session?.versionId ?? null;
    if (!versionId) {
      versionId = await aiHistory.snapshotBeforeChange(
        snapshotElements,
        text,
        diagram.transcript,
        diagram.version,
      );
      lastAIVersionIdRef.current = versionId;
    }

    try {
      const liveElements = canvasRef.current?.getElements() ?? [];
      const hasCanvas = liveElements.length > 0;
      const debrief =
        hasCanvas && lastGraph ? buildDebrief(liveElements, lastGraph) : null;

      const res = await fetch("/api/generate-diagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: text,
          currentGraph: hasCanvas ? lastGraph : null,
          diagramType: diagram.diagramType,
          manualEditDebrief: debrief,
          providerConfig: {
            provider: settings.provider,
            apiKey: settings.apiKey,
          },
        }),
        signal: AbortSignal.any([
          abortRef.current.signal,
          AbortSignal.timeout(30000),
        ]),
      });
      if (!res.ok) {
        const reply = await res.text();
        throw new Error(`diagram request failed (${res.status}): ${reply}`);
      }
      const data = await res.json();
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
      if (session) session.hasChanges = true;
      const render = canvasRef.current?.updateDiagram(elements, {
        replace: true,
        files,
      });
      renderRef.current = render?.catch(() => {});
      await render;

      await aiHistory.recordChange(
        versionId,
        text,
        liveElements as ExcalidrawElement[],
        elements,
      );
      await db.diagrams.update(id, {
        transcript: `${diagram.transcript}\n${text}`.trim(),
        metadata: { ...diagram.metadata, generatedVia: "voice" },
        graph,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (!session) {
        await db.versions.delete(versionId);
        lastAIVersionIdRef.current = null;
      }
      if (err instanceof Error && err.name === "TimeoutError") {
        showError("took too long — try again");
      } else {
        console.error("Failed to generate diagram:", err);
        showError("something went wrong — try again");
      }
    } finally {
      setLoadingPhase("idle");
    }
  }

  return {
    loadingPhase,
    isLoading: loadingPhase !== "idle",
    errorMessage,
    showError,
    handleMicStart,
    handleMicStop,
    handleSilence,
  };
}
