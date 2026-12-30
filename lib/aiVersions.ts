import { db } from "@/lib/db";
import { nanoid } from "nanoid";
import { encodeAIMeta } from "@/lib/versionMeta";
import { isLabelText, readLabels } from "@/lib/render/labels";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";
import type { Diagram, DiagramVersion } from "@/types/library";

export function diffSummary(
  beforeElements: ExcalidrawElement[],
  afterElements: ExcalidrawElement[],
): string {
  const before = beforeElements.filter((e) => !isLabelText(e));
  const after = afterElements.filter((e) => !isLabelText(e));
  const beforeById = new Map(before.map((e) => [e.id, e]));
  const afterById = new Map(after.map((e) => [e.id, e]));

  const added = after.filter((e) => !beforeById.has(e.id));
  const removed = before.filter((e) => !afterById.has(e.id));
  const kept = after.filter((e) => beforeById.has(e.id));

  const countByType = (els: ExcalidrawElement[]) =>
    els.reduce<Record<string, number>>((acc, e) => {
      const t = e.type ?? "element";
      acc[t] = (acc[t] ?? 0) + 1;
      return acc;
    }, {});

  const describe = (els: ExcalidrawElement[], verb: string): string | null => {
    const counts = countByType(els);
    const strs = Object.entries(counts).map(
      ([type, n]) => `${n} ${type}${n > 1 ? "s" : ""}`,
    );
    return strs.length ? `${verb} ${strs.join(", ")}` : null;
  };

  const parts: string[] = [];
  const addedDesc = describe(added, "Added");
  const removedDesc = describe(removed, "Removed");
  if (addedDesc) parts.push(addedDesc);
  if (removedDesc) parts.push(removedDesc);

  const beforeLabels = readLabels(beforeElements);
  const afterLabels = readLabels(afterElements);
  const labelChanges = kept.filter((e) => {
    const label = afterLabels.get(e.id);
    return label && label !== beforeLabels.get(e.id);
  });
  if (labelChanges.length) {
    parts.push(
      `Updated ${labelChanges.length} label${labelChanges.length > 1 ? "s" : ""}`,
    );
  }

  if (parts.length === 0) {
    if (after.length !== before.length) return "Rearranged diagram";
    return "Refined diagram";
  }

  return parts.join(" · ");
}

export type UnsavedVersion = Omit<DiagramVersion, "label">;

export function captureVersion(
  diagram: Diagram,
  elements: ExcalidrawElement[],
  graph: GraphResponse | null,
): UnsavedVersion {
  return {
    id: nanoid(),
    diagramId: diagram.id,
    version: diagram.version,
    // Excalidraw edits elements in place, so a later edit would change this version too
    elements: structuredClone(elements),
    graph,
    transcript: diagram.transcript,
    savedAt: Date.now(),
  };
}

export async function saveVersionBeforeChange(
  version: UnsavedVersion,
  prompt: string,
  beforeElements: ExcalidrawElement[],
  afterElements: ExcalidrawElement[],
): Promise<void> {
  const summary = diffSummary(beforeElements, afterElements);
  // put, not add: a mic session saves the same version again after each change
  await db.versions.put({
    ...version,
    label: encodeAIMeta({ prompt, summary, source: "ai" }),
  });
}
