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
import { isLabelText, readLabels } from "./labels";
import {
  COLORS,
  FONT_FAMILY,
  GROUP_COLORS,
  iconSlugFromFileId,
} from "./styles";

const BOX_TYPES = new Set(["rectangle", "diamond", "ellipse"]);

export function isHandDrawnBox(el: ExcalidrawElement): boolean {
  return BOX_TYPES.has(el.type) && !el.customData?.yapdraw;
}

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

function isFullyInside(inner: ExcalidrawElement, outer: ExcalidrawElement) {
  const { x = 0, y = 0, width = 0, height = 0 } = inner;
  const { x: left = 0, y: top = 0 } = outer;
  const right = left + (outer.width ?? 0);
  const bottom = top + (outer.height ?? 0);
  return x > left && x + width < right && y > top && y + height < bottom;
}

type Point = [x: number, y: number];

// YapDraw's arrows meet a box in the middle of a side
function distanceToSide([px, py]: Point, box: ExcalidrawElement): number {
  const { x = 0, y = 0, width = 0, height = 0 } = box;
  const sideMiddles: Point[] = [
    [x, y + height / 2],
    [x + width, y + height / 2],
    [x + width / 2, y],
    [x + width / 2, y + height],
  ];
  return Math.min(
    ...sideMiddles.map(([sx, sy]) => Math.hypot(sx - px, sy - py)),
  );
}

function endsOf(arrow: ExcalidrawElement): { start: Point; end: Point } {
  const { x = 0, y = 0 } = arrow;
  const points = (arrow.points ?? []) as Point[];
  const [dx, dy] = points.at(-1) ?? [0, 0];
  return { start: [x, y], end: [x + dx, y + dy] };
}

function overlaps(startA = 0, sizeA = 0, startB = 0, sizeB = 0): boolean {
  return startA < startB + sizeB && startB < startA + sizeA;
}

// goes by where joined boxes sit, since long sideways arrows are common in a wide top-down chart
function directionOf(
  edges: GraphEdge[],
  shapes: Map<string, ExcalidrawElement>,
  arrows: ExcalidrawElement[],
): LayoutDirection {
  let stacked = 0;
  let sideBySide = 0;
  for (const edge of edges) {
    const from = shapes.get(edge.from);
    const to = shapes.get(edge.to);
    if (!from || !to) continue;
    const sharesColumn = overlaps(from.x, from.width, to.x, to.width);
    const sharesRow = overlaps(from.y, from.height, to.y, to.height);
    if (sharesColumn && !sharesRow) stacked++;
    if (sharesRow && !sharesColumn) sideBySide++;
  }
  if (stacked !== sideBySide) return stacked > sideBySide ? "TB" : "LR";

  let across = 0;
  let down = 0;
  for (const { width = 0, height = 0 } of arrows) {
    across += width;
    down += height;
  }
  return down > across ? "TB" : "LR";
}

// undoes layoutGraph and reads hand-drawn boxes; null when there are no boxes
export function graphFromElements(
  elements: ExcalidrawElement[],
): GraphResponse | null {
  const visible = elements.filter((el) => !el.isDeleted);
  const byId = new Map(visible.map((el) => [el.id, el]));
  const labels = readLabels(visible);
  const labelTexts = new Map(
    visible.filter(isLabelText).map((el) => [el.containerId, el]),
  );

  const iconOf = (elementId: string) =>
    iconSlugFromFileId(String(byId.get(elementId)?.fileId ?? ""));

  const nodeShapes = new Map<string, ExcalidrawElement>();
  const groupShapes = new Map<string, ExcalidrawElement>();
  const arrows: ExcalidrawElement[] = [];
  for (const el of visible) {
    const tag = el.customData?.yapdraw;
    if (tag?.type === "edge" || (el.type === "arrow" && !tag)) arrows.push(el);
    if (isHandDrawnBox(el)) nodeShapes.set(el.id, el);
    if (tag?.type !== "node" && tag?.type !== "group") continue;
    const shapes = tag.type === "node" ? nodeShapes : groupShapes;
    const originalId = tag.type === "node" ? tag.id : `group-${tag.id}`;
    const isTagTaken = byId.has(originalId) || shapes.has(tag.id);
    // a copy keeps its original's tag, so it goes by its own element ID
    const isCopy = el.id !== originalId && isTagTaken;
    shapes.set(isCopy ? el.id : tag.id, el);
  }
  if (nodeShapes.size === 0) return null;

  // edges can't join groups, so a box with an arrow stays a box
  const attachedIds = new Set(
    arrows.flatMap((arrow) => [
      arrow.startBinding?.elementId,
      arrow.endBinding?.elementId,
    ]),
  );
  for (const [id, box] of nodeShapes) {
    const isAroundOthers = [...nodeShapes.values()].some((other) =>
      isFullyInside(other, box),
    );
    if (!isHandDrawnBox(box) || attachedIds.has(id) || !isAroundOthers)
      continue;
    nodeShapes.delete(id);
    groupShapes.set(id, box);
  }

  const nodeIds = new Map([...nodeShapes].map(([id, shape]) => [shape.id, id]));
  const attachedNodeId = (binding: ExcalidrawElement["startBinding"]) =>
    binding ? nodeIds.get(binding.elementId) : undefined;
  // a copied arrow has its original's tag too, so only its position tells which boxes it joins
  const closestTaggedNodeId = (tagId: string, point: Point) =>
    [...nodeShapes]
      .filter(([, { customData }]) => {
        const tag = customData?.yapdraw;
        return tag?.type === "node" && tag.id === tagId;
      })
      .map(([id, shape]) => ({ id, distance: distanceToSide(point, shape) }))
      .sort((a, b) => a.distance - b.distance)
      .at(0)?.id;

  const nodes = [...nodeShapes].map(
    ([id, shape]): GraphNode => ({
      id,
      label: labels.get(shape.id) ?? "",
      shape: shape.type as NodeShape,
      color: colorOf(shape, COLORS),
      icon: iconOf(`icon-${id}`),
      strokeStyle: shape.strokeStyle as StrokeStyle | undefined,
      font: fontOf(
        labelTexts.get(shape.id)?.fontFamily ?? shape.label?.fontFamily,
      ),
    }),
  );

  const edges = arrows.flatMap((arrow): GraphEdge[] => {
    const tag = arrow.customData?.yapdraw;
    const { start, end } = endsOf(arrow);
    const isTagged = tag?.type === "edge";
    const from = isTagged
      ? closestTaggedNodeId(tag.from, start)
      : attachedNodeId(arrow.startBinding);
    const to = isTagged
      ? closestTaggedNodeId(tag.to, end)
      : attachedNodeId(arrow.endBinding);
    if (!from || !to) return [];

    const label = labels.get(arrow.id) || undefined;
    const strokeStyle = arrow.strokeStyle as StrokeStyle | undefined;
    const startArrowhead = arrow.startArrowhead as EdgeArrowhead | undefined;
    const endArrowhead = arrow.endArrowhead as EdgeArrowhead | undefined;
    const forward = { from, to, label, strokeStyle, endArrowhead };
    // a YapDraw arrow's notes go by its tag, which has no start head
    if (isTagged || !startArrowhead) return [forward];
    // an edge only has an end head, so a start head becomes an edge the other way
    const backward = {
      from: to,
      to: from,
      strokeStyle,
      endArrowhead: startArrowhead,
    };
    return endArrowhead === null
      ? [{ ...backward, label }]
      : [forward, backward];
  });

  const groups = [...groupShapes].map(
    ([id, box]): GraphGroup => ({
      id,
      label: labels.get(box.id) ?? "",
      color: colorOf(box, GROUP_COLORS),
      nodes: [...nodeShapes]
        .filter(([, shape]) => isCenterInside(shape, box))
        .map(([nodeId]) => nodeId),
      icon: iconOf(`icon-group-${id}`),
    }),
  );

  return {
    direction: directionOf(edges, nodeShapes, arrows),
    nodes,
    edges,
    groups,
  };
}
