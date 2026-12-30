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
  if (!savedGraph)
    return { currentGraph: canvasGraph, manualEditDebrief: null };

  const currentGraph = withCanvasLabels(savedGraph, elements);
  const manualEditDebrief = buildDebrief(elements, currentGraph);

  const savedIds = new Set(
    [...savedGraph.nodes, ...(savedGraph.groups ?? [])].map(({ id }) => id),
  );
  const hasUntaggedBox = elements.some((el) => {
    const tag = el.customData?.yapdraw;
    const isOwnTag = tag?.type === "node" && tag.id === el.id;
    return !el.isDeleted && savedIds.has(el.id) && !isOwnTag;
  });
  const isDeletedArrowDrawn = manualEditDebrief?.deletedEdgeKeys.some(
    ({ from, to }) =>
      canvasGraph?.edges.some((edge) => edge.from === from && edge.to === to),
  );
  // the notes go by tags, so they call an import's untagged and copied shapes deleted
  const areNotesWrong = hasUntaggedBox || isDeletedArrowDrawn;
  if (!canvasGraph || !areNotesWrong)
    return { currentGraph, manualEditDebrief };
  // the direction read from the canvas is only a guess
  const { direction } = savedGraph;
  return {
    currentGraph: { ...canvasGraph, direction },
    manualEditDebrief: null,
  };
}
