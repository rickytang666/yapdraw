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
import type { VoicePanelHandle } from "@/components/editor/VoicePanel";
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
  voicePanelRef: React.RefObject<VoicePanelHandle | null>;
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

export function useAIGeneration({
  id,
  diagram,
  canvasRef,
  voicePanelRef,
  settings,
}: Options) {
  const abortRef = useRef<AbortController | null>(null);
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [freeLimit, setFreeLimit] = useState<FreeLimit | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // a ref, because a waiting prompt must see a graph set after it was sent
  const lastGraphRef = useRef<GraphResponse | null>(null);
  const lastGraphInitRef = useRef(false);
  const renderRef = useRef<Promise<unknown> | undefined>(undefined);
  const micSessionRef = useRef<{ version: UnsavedVersion | null } | null>(null);
  const unansweredPromptsRef = useRef<string[]>([]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!diagram || lastGraphInitRef.current) return;
    // only the first load counts; later graphs come from generation
    lastGraphInitRef.current = true;
    lastGraphRef.current = diagram.graph;
  }, [diagram]);

  function showError(msg: string) {
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    setErrorMessage(msg);
    errorTimerRef.current = setTimeout(() => setErrorMessage(null), 4000);
  }

  function handleMicStart() {
    // the first prompt fills this in, since the canvas may be showing a preview now
    micSessionRef.current = { version: null };
  }

  function handleMicStop() {
    micSessionRef.current = null;
  }

  function handleVersionRestored(graph: GraphResponse | null) {
    lastGraphRef.current = graph;
    // the version from before the restore isn't what the next prompt changes
    if (micSessionRef.current) micSessionRef.current.version = null;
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
    // read before the waits below, since stopping the mic clears it
    const micSession = micSessionRef.current;

    try {
      // a prompt sent during a preview changes the previewed version
      await voicePanelRef.current?.restorePreviewed();
      // the previous diagram must be on the canvas before it is read below
      await renderRef.current;
      // the diagram prop is stale after a restore
      const savedDiagram = await db.diagrams.get(id);
      if (controller.signal.aborted || !savedDiagram) return;

      const liveElements = canvasRef.current?.getElements() ?? [];
      const lastGraph = lastGraphRef.current;
      // a mic session keeps one version, from before its first change
      const versionBefore =
        micSession?.version ??
        captureVersion(savedDiagram, liveElements, lastGraph);
      if (micSession) micSession.version = versionBefore;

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
          diagramType: savedDiagram.diagramType,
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
      const drawReply = async () => {
        // before drawing, since leaving a preview redraws the old diagram and turns saving back on
        await voicePanelRef.current?.leavePreview();
        const isDrawn = await canvasRef.current?.updateDiagram(elements, {
          replace: true,
          files,
        });
        if (isDrawn) lastGraphRef.current = graph;
        return isDrawn;
      };
      setLoadingPhase("rendering");
      // opening a preview cancels a draw that is still loading fonts, so draw again
      const render = drawReply().then((isDrawn) =>
        isDrawn || controller.signal.aborted ? isDrawn : drawReply(),
      );
      renderRef.current = render.catch(() => {});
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
    handleVersionRestored,
    handleMicStart,
    handleMicStop,
    handleSilence,
  };
}
