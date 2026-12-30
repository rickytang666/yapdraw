import type { ExcalidrawElement } from "@/types/diagram";

// the canvas moves a shape's label into a separate text element
export function isLabelText(el: ExcalidrawElement): boolean {
  return el.type === "text" && Boolean(el.containerId);
}

export function readLabels(elements: ExcalidrawElement[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    if (el.label?.text) labels.set(el.id, el.label.text);
    if (isLabelText(el)) {
      // originalText has no line breaks added by wrapping
      labels.set(String(el.containerId), String(el.originalText ?? el.text));
    }
  }
  return labels;
}
