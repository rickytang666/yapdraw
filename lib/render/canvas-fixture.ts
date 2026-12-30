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
