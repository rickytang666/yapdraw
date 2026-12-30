import {
  graphFromElements,
  isHandDrawnBox,
} from "@/lib/render/graph-from-elements";
import { readLabels } from "@/lib/render/labels";
import type { GraphResponse, ExcalidrawElement } from "@/types/diagram";

export interface DebriefResult {
  text: string;
  deletedNodeIds: string[];
  deletedEdgeKeys: Array<{ from: string; to: string }>;
}

// renames go in the graph only: with the old name listed too, the AI sometimes draws the box twice
export function withCanvasLabels(
  graph: GraphResponse,
  elements: ExcalidrawElement[],
): GraphResponse {
  const labels = readLabels(elements);
  const visibleIds = new Set(
    elements.filter((el) => !el.isDeleted).map((el) => el.id),
  );
  const edgeCounts = new Map<string, number>();

  // element ids below must match the ones layoutGraph gives
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      label: labels.get(node.id) ?? node.label,
    })),
    edges: graph.edges.map((edge) => {
      const key = `${edge.from}→${edge.to}`;
      const count = edgeCounts.get(key) ?? 0;
      edgeCounts.set(key, count + 1);
      const arrowId = `arrow-${key}-${count}`;
      if (!visibleIds.has(arrowId)) return edge;
      return { ...edge, label: labels.get(arrowId) };
    }),
    groups: graph.groups?.map((group) => ({
      ...group,
      label: labels.get(`group-${group.id}`) ?? group.label,
    })),
  };
}

// plain-text manual edits since last AI gen; built only right before LLM call
export function buildDebrief(
  elements: ExcalidrawElement[],
  lastGraph: GraphResponse,
): DebriefResult | null {
  const canvasNodeIds = new Set<string>();
  const canvasEdgeKeys = new Set<string>();
  const labels = readLabels(elements);

  for (const el of elements) {
    if (el.isDeleted) continue;
    const yd = el.customData?.yapdraw;
    if (!yd) continue;

    if (yd.type === "node") {
      canvasNodeIds.add(yd.id);
    } else if (yd.type === "edge") {
      canvasEdgeKeys.add(`${yd.from}→${yd.to}`);
    }
  }

  const lines: string[] = [];

  const deletedNodes = lastGraph.nodes.filter((n) => !canvasNodeIds.has(n.id));
  if (deletedNodes.length > 0) {
    lines.push(
      `deleted nodes: ${deletedNodes.map((n) => `"${n.label}"`).join(", ")}`,
    );
  }

  const deletedEdges = lastGraph.edges.filter(
    (e) => !canvasEdgeKeys.has(`${e.from}→${e.to}`),
  );
  if (deletedEdges.length > 0) {
    const nodeLabel = (id: string) =>
      lastGraph.nodes.find((n) => n.id === id)?.label ?? id;
    lines.push(
      `deleted edges: ${deletedEdges.map((e) => `${nodeLabel(e.from)} → ${nodeLabel(e.to)}`).join(", ")}`,
    );
  }

  const manualAdds: string[] = [];
  for (const el of elements) {
    if (el.isDeleted || !isHandDrawnBox(el)) continue;
    const label = labels.get(el.id)?.trim();
    manualAdds.push(
      label ? `a ${el.type} labeled "${label}"` : `an unlabeled ${el.type}`,
    );
  }
  if (manualAdds.length > 0) {
    lines.push(`manually added: ${manualAdds.join(", ")}`);
  }

  if (lines.length === 0) return null;

  return {
    text: `Since last generation, the user manually:\n${lines.map((l) => `- ${l}`).join("\n")}`,
    deletedNodeIds: deletedNodes.map((n) => n.id),
    deletedEdgeKeys: deletedEdges.map((e) => ({ from: e.from, to: e.to })),
  };
}

// false for hand-drawn shapes and for copies, which keep their original's tag
function hasOwnTag(el: ExcalidrawElement): boolean {
  const tag = el.customData?.yapdraw;
  return tag?.type === "node" && tag.id === el.id;
}

function isAttachedHandDrawnArrow(el: ExcalidrawElement): boolean {
  const isAttached = Boolean(el.startBinding && el.endBinding);
  return el.type === "arrow" && !el.customData?.yapdraw && isAttached;
}

function readableIdFor(label: string, usedIds: Set<string>): string {
  const words = label.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? ["box"];
  const base = words.join("-");
  let id = base;
  for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
  return id;
}

// the AI often miscopies Excalidraw's random IDs, and the box is then drawn twice
function withReadableIds(
  graph: GraphResponse,
  elements: ExcalidrawElement[],
): GraphResponse {
  const groups = graph.groups ?? [];
  const randomIds = new Set(
    elements.filter((el) => !hasOwnTag(el)).map((el) => el.id),
  );
  const boxes = [...graph.nodes, ...groups];
  const usedIds = new Set(
    boxes.map(({ id }) => id).filter((id) => !randomIds.has(id)),
  );
  const newIds = new Map<string, string>();
  for (const { id, label } of boxes) {
    if (!randomIds.has(id)) continue;
    const readableId = readableIdFor(label, usedIds);
    usedIds.add(readableId);
    newIds.set(id, readableId);
  }

  const rename = (id: string) => newIds.get(id) ?? id;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({ ...node, id: rename(node.id) })),
    edges: graph.edges.map((edge) => ({
      ...edge,
      from: rename(edge.from),
      to: rename(edge.to),
    })),
    groups: groups.map((group) => ({
      ...group,
      id: rename(group.id),
      nodes: group.nodes.map(rename),
    })),
  };
}

export function readDiagramForPrompt(
  elements: ExcalidrawElement[],
  savedGraph: GraphResponse | null,
): {
  currentGraph: GraphResponse | null;
  manualEditDebrief: DebriefResult | null;
} {
  if (elements.length === 0)
    return { currentGraph: null, manualEditDebrief: null };

  const canvasGraph = graphFromElements(elements);
  const readableGraph = canvasGraph && withReadableIds(canvasGraph, elements);
  if (!savedGraph)
    return { currentGraph: readableGraph, manualEditDebrief: null };

  const savedIds = new Set(
    [...savedGraph.nodes, ...(savedGraph.groups ?? [])].map(({ id }) => id),
  );
  const visible = elements.filter((el) => !el.isDeleted);
  const hasUntaggedBox = visible.some(
    (el) => savedIds.has(el.id) && !hasOwnTag(el),
  );
  const hasHandDrawnArrow = visible.some(isAttachedHandDrawnArrow);
  // the notes go by tags, so they miss hand-drawn arrows and call untagged shapes deleted
  if (readableGraph && (hasUntaggedBox || hasHandDrawnArrow)) {
    // the direction read from the canvas is only a guess
    const { direction } = savedGraph;
    return {
      currentGraph: { ...readableGraph, direction },
      manualEditDebrief: null,
    };
  }

  const currentGraph = withCanvasLabels(savedGraph, elements);
  return {
    currentGraph,
    manualEditDebrief: buildDebrief(elements, currentGraph),
  };
}
