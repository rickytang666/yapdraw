import {
  useRef,
  useCallback,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";
import { db } from "@/lib/db";
import { nanoid } from "nanoid";
import { pruneVersionsForDiagram } from "./useVersionHistory";
import type { ExcalidrawCanvasHandle } from "@/components/editor/ExcalidrawCanvas";
import type { BinaryFileData, ExcalidrawElement } from "@/types/diagram";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "quota";

const SAVE_DEBOUNCE_MS = 2000;
const MAX_THUMBNAIL_ELEMENTS = 2000; // large scenes are slow to rasterize
const VERSION_SNAPSHOT_INTERVAL = 15 * 60 * 1000; // 15min safety net
const VERSION_SNAPSHOT_EVERY_N = 50; // also every N saves

const HASH_SEED = 5381;

interface Scene {
  elements: ExcalidrawElement[];
  files: Record<string, BinaryFileData>;
}

// Excalidraw gives an element a new versionNonce on every edit, but also reports scrolls and selections as changes
function hashScene(elements: ExcalidrawElement[]): number {
  let hash = HASH_SEED;
  for (const el of elements) hash = (hash * 33) ^ Number(el.versionNonce ?? 0);
  return hash;
}

export function useAutoSave(
  diagramId: string,
  canvasRef: RefObject<ExcalidrawCanvasHandle | null>,
) {
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [openedAt] = useState(() => Date.now());
  const lastVersionTimeRef = useRef(openedAt);
  const saveCountRef = useRef(0);
  const pausedRef = useRef(false);
  const latestSceneRef = useRef<Scene | null>(null);
  const sceneHashRef = useRef<number | null>(null);
  const isDirtyRef = useRef(false);
  const lastSaveRef = useRef<Promise<boolean> | null>(null);

  const writeScene = useCallback(
    async (
      { elements, files }: Scene,
      thumbnailExport: Promise<string> | undefined,
    ): Promise<boolean> => {
      setSaveStatus("saving");
      try {
        const diagram = await db.diagrams.get(diagramId);
        if (!diagram) return false;

        const now = Date.now();
        const newVersion = diagram.version + 1;
        saveCountRef.current++;

        const metadata = {
          ...diagram.metadata,
          elementCount: elements.length,
          arrowCount: elements.filter(
            (e) => (e as { type?: string }).type === "arrow",
          ).length,
          colorPalette: [
            ...new Set(
              elements
                .map((e) => (e as { backgroundColor?: string }).backgroundColor)
                .filter(Boolean) as string[],
            ),
          ].slice(0, 6),
        };

        await db.diagrams.update(diagramId, {
          elements,
          files,
          updatedAt: now,
          version: newVersion,
          metadata,
        });

        const timeSinceLastVersion = now - lastVersionTimeRef.current;
        const shouldSnapshot =
          saveCountRef.current % VERSION_SNAPSHOT_EVERY_N === 0 ||
          timeSinceLastVersion > VERSION_SNAPSHOT_INTERVAL;

        if (shouldSnapshot) {
          await db.versions.add({
            id: nanoid(),
            diagramId,
            version: newVersion,
            elements,
            graph: diagram.graph,
            transcript: diagram.transcript,
            savedAt: now,
            label: null,
          });
          lastVersionTimeRef.current = now;
          // prune old snapshots whenever we add a new auto-checkpoint
          pruneVersionsForDiagram(diagramId).catch(() => {});
        }

        setSaveStatus("saved");

        // written last: it is slow, and the page may be closing
        const thumbnail = await thumbnailExport?.catch(() => "");
        if (thumbnail) await db.diagrams.update(diagramId, { thumbnail });
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === "QuotaExceededError") {
          setSaveStatus("quota");
        } else {
          console.error("Auto-save failed:", err);
          setSaveStatus("error");
        }
        return false;
      }
    },
    [diagramId],
  );

  const queueSave = useCallback(
    (scene: Scene) => {
      isDirtyRef.current = false;
      // start now, the canvas may close before the save runs; while paused it shows an old version
      const thumbnailExport =
        scene.elements.length <= MAX_THUMBNAIL_ELEMENTS && !pausedRef.current
          ? canvasRef.current?.exportThumbnail?.()
          : undefined;
      // queued so an older, slower save can't overwrite a newer one
      const previousSave = lastSaveRef.current ?? Promise.resolve();
      lastSaveRef.current = previousSave.then(() =>
        writeScene(scene, thumbnailExport),
      );
      return lastSaveRef.current;
    },
    [canvasRef, writeScene],
  );

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
  }, []);

  const flushSave = useCallback(() => {
    clearSaveTimer();
    if (isDirtyRef.current && latestSceneRef.current) {
      return queueSave(latestSceneRef.current);
    }
    return lastSaveRef.current;
  }, [clearSaveTimer, queueSave]);

  // resolves to false when the latest edit couldn't be saved
  const pauseSave = useCallback(async () => {
    const lastSave = flushSave();
    pausedRef.current = true;
    const isSaved = (await lastSave) ?? true;
    if (isSaved || !latestSceneRef.current) return isSaved;
    // a failed save left the edit only in memory, so try it once more
    return queueSave(latestSceneRef.current);
  }, [flushSave, queueSave]);

  const resumeSave = useCallback(() => {
    pausedRef.current = false;
  }, []);

  const triggerSave = useCallback(
    (elements: ExcalidrawElement[], files: Record<string, BinaryFileData>) => {
      if (pausedRef.current) return;
      const sceneHash = hashScene(elements);
      const isFirstReport = sceneHashRef.current === null;
      const isUnchanged = sceneHashRef.current === sceneHash;
      sceneHashRef.current = sceneHash;
      latestSceneRef.current = { elements, files };
      // the first report is the diagram as it was loaded
      if (isFirstReport || isUnchanged) return;

      isDirtyRef.current = true;
      clearSaveTimer();
      saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    },
    [clearSaveTimer, flushSave],
  );

  const forceSave = useCallback(() => {
    // nothing to save until the canvas has loaded
    if (!latestSceneRef.current) return;
    clearSaveTimer();
    saveCountRef.current = VERSION_SNAPSHOT_EVERY_N - 1;
    const { elements, files } = latestSceneRef.current;
    queueSave({ elements: elements.filter((el) => !el.isDeleted), files });
  }, [clearSaveTimer, queueSave]);

  const saveVersion = useCallback(async () => {
    const elements = canvasRef.current?.getElements() ?? [];
    const diagram = await db.diagrams.get(diagramId);
    if (!diagram) return;
    const now = Date.now();
    await db.versions.add({
      id: nanoid(),
      diagramId,
      version: diagram.version,
      elements,
      graph: diagram.graph,
      transcript: diagram.transcript,
      savedAt: now,
      label: "checkpoint",
    });
    lastVersionTimeRef.current = now;
  }, [diagramId, canvasRef]);

  // layout effect: its cleanup still runs while the canvas is mounted, so the thumbnail can be drawn
  useLayoutEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") flushSave();
    }

    window.addEventListener("beforeunload", flushSave);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("beforeunload", flushSave);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      flushSave();
    };
  }, [flushSave]);

  return {
    triggerSave,
    flushSave,
    forceSave,
    saveVersion,
    saveStatus,
    pauseSave,
    resumeSave,
  };
}
