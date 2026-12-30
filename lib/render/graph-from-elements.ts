import type {
  EdgeArrowhead,
  ExcalidrawElement,
  FontStyle,
  GraphEdge,
  GraphGroup,
  GraphNode,
  GraphResponse,
  LayoutDirection,
  NodeColor,
  NodeShape,
  StrokeStyle,
} from "@/types/diagram";
import {
  COLORS,
  FONT_FAMILY,
  GROUP_COLORS,
  iconSlugFromFileId,
} from "./styles";

function colorOf(
  el: ExcalidrawElement,
  palette: typeof COLORS,
): NodeColor | undefined {
  const names = Object.keys(palette) as NodeColor[];
  return names.find((name) => palette[name].fill === el.backgroundColor);
}

function fontOf(fontFamily: unknown): FontStyle | undefined {
  const fonts = Object.keys(FONT_FAMILY) as FontStyle[];
  return fonts.find((font) => FONT_FAMILY[font] === fontFamily);
}

function isCenterInside(inner: ExcalidrawElement, outer: ExcalidrawElement) {
  const x = (inner.x ?? 0) + (inner.width ?? 0) / 2;
  const y = (inner.y ?? 0) + (inner.height ?? 0) / 2;
  const { x: left = 0, y: top = 0, width = 0, height = 0 } = outer;
  return x > left && x < left + width && y > top && y < top + height;
}

function directionOf(arrows: ExcalidrawElement[]): LayoutDirection {
  let across = 0;
  let down = 0;
  for (const { width = 0, height = 0 } of arrows) {
    across += width;
    down += height;
  }
  return down > across ? "TB" : "LR";
}

// undoes layoutGraph; null when none of the shapes came from it
export function graphFromElements(
  elements: ExcalidrawElement[],
): GraphResponse | null {
  const visible = elements.filter((el) => !el.isDeleted);
  const byId = new Map(visible.map((el) => [el.id, el]));
  const boundTexts = new Map(
    visible
      .filter((el) => el.type === "text" && el.containerId)
      .map((el) => [el.containerId, el]),
  );

  // originalText has no line breaks added by wrapping
  const labelOf = (el: ExcalidrawElement) => {
    const bound = boundTexts.get(el.id);
    return String(bound?.originalText ?? bound?.text ?? el.label?.text ?? "");
  };
  const iconOf = (elementId: string) =>
    iconSlugFromFileId(String(byId.get(elementId)?.fileId ?? ""));

  const nodeShapes = new Map<string, ExcalidrawElement>();
  const groupShapes = new Map<string, ExcalidrawElement>();
  const arrows: ExcalidrawElement[] = [];
  for (const el of visible) {
    const tag = el.customData?.yapdraw;
    if (tag?.type === "edge") arrows.push(el);
    if (tag?.type !== "node" && tag?.type !== "group") continue;
    const shapes = tag.type === "node" ? nodeShapes : groupShapes;
    // a copied shape keeps the ID of the one it was copied from, so the first one wins
    if (!shapes.has(tag.id)) shapes.set(tag.id, el);
  }
  if (nodeShapes.size === 0) return null;

  const nodes = [...nodeShapes].map(
    ([id, shape]): GraphNode => ({
      id,
      label: labelOf(shape),
      shape: shape.type as NodeShape,
      color: colorOf(shape, COLORS),
      icon: iconOf(`icon-${id}`),
      strokeStyle: shape.strokeStyle as StrokeStyle | undefined,
      font: fontOf(
        boundTexts.get(shape.id)?.fontFamily ?? shape.label?.fontFamily,
      ),
    }),
  );

  const edges = arrows.flatMap((arrow): GraphEdge[] => {
    const tag = arrow.customData?.yapdraw;
    if (tag?.type !== "edge") return [];
    if (!nodeShapes.has(tag.from) || !nodeShapes.has(tag.to)) return [];
    return [
      {
        from: tag.from,
        to: tag.to,
        label: labelOf(arrow) || undefined,
        strokeStyle: arrow.strokeStyle as StrokeStyle | undefined,
        endArrowhead: arrow.endArrowhead as EdgeArrowhead | undefined,
      },
    ];
  });

  const groups = [...groupShapes].map(
    ([id, box]): GraphGroup => ({
      id,
      label: labelOf(box),
      color: colorOf(box, GROUP_COLORS),
      nodes: [...nodeShapes]
        .filter(([, shape]) => isCenterInside(shape, box))
        .map(([nodeId]) => nodeId),
      icon: iconOf(`icon-group-${id}`),
    }),
  );

  return { direction: directionOf(arrows), nodes, edges, groups };
}
