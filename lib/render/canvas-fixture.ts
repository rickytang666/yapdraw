import { layoutGraph } from "@/lib/render/layout";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";

// the canvas stores a label as a separate text element
export function drawOnCanvas(graph: GraphResponse): ExcalidrawElement[] {
  return layoutGraph(graph).elements.flatMap(({ label, ...shape }) => {
    if (!label) return [shape];
    const text = {
      id: `${shape.id}-text`,
      type: "text",
      containerId: shape.id,
      text: label.text?.replace(" ", "\n"),
      originalText: label.text,
      fontFamily: label.fontFamily,
    };
    return [shape, text];
  });
}

export const HAND_DRAWN: ExcalidrawElement[] = [
  { id: "desk", type: "rectangle" },
  { id: "desk-text", type: "text", containerId: "desk", text: "Ticket desk" },
  { id: "hall", type: "ellipse" },
  { id: "hall-text", type: "text", containerId: "hall", text: "Cinema hall" },
  handDrawnArrow("desk", "hall"),
];

export function handDrawnArrow(from: string, to?: string): ExcalidrawElement {
  return {
    id: `hand-${from}-${to}`,
    type: "arrow",
    startBinding: { elementId: from },
    endBinding: to ? { elementId: to } : null,
  };
}
