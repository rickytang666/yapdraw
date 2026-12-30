import dagre from "dagre";
import type {
  GraphGroup,
  GraphNode,
  GraphResponse,
  LayoutDirection,
  NodeColor,
  NodeShape,
  FontStyle,
  ExcalidrawElement,
} from "@/types/diagram";
import { isValidIcon, type IconRequest } from "./icons";
import { COLORS, FONT_FAMILY, GROUP_COLORS, iconFileId } from "./styles";

// ── Sizing ─────────────────────────────────────────────────────────────────

const SHAPE_SIZE: Record<NodeShape, { w: number; h: number }> = {
  rectangle: { w: 160, h: 70 },
  diamond: { w: 160, h: 100 },
  ellipse: { w: 180, h: 70 },
};

const MAX_NODE_WIDTH = 260;
const NODE_FONT_SIZE = 15;
// Excalidraw's own line heights for these fonts
const LINE_HEIGHT: Record<FontStyle, number> = {
  handwritten: 1.25,
  normal: 1.35,
  code: 1.25,
};

// share of each side Excalidraw leaves for the label, before its 5px padding
const LABEL_AREA: Record<NodeShape, number> = {
  rectangle: 1,
  diamond: 0.5,
  ellipse: Math.SQRT1_2,
};

// errs wide: the server has no fonts to measure, and a label that doesn't fit makes Excalidraw grow the shape under its arrows
function estimateTextWidth(text: string): number {
  let em = 0;
  for (const char of text) {
    if (/[^\x20-\x7e]|[mwMW@%]/.test(char)) em += 1.1;
    else if (/[A-Z#&]/.test(char)) em += 0.86;
    else if (/[0-9$_~]/.test(char)) em += 0.73;
    else em += 0.6;
  }
  return em * NODE_FONT_SIZE;
}

function countLines(label: string, maxWidth: number): number {
  const space = estimateTextWidth(" ");
  let lines = 0;
  for (const paragraph of label.split("\n")) {
    lines++;
    let used = 0;
    for (const word of paragraph.split(" ")) {
      const width = estimateTextWidth(word);
      if (used > 0 && used + space + width > maxWidth) {
        lines++;
        used = 0;
      }
      used += (used > 0 ? space : 0) + width;
      if (used > maxWidth) {
        lines += Math.ceil(used / maxWidth) - 1;
        used = maxWidth;
      }
    }
  }
  return lines;
}

// the model can return a shape outside the type
function shapeOf(node: GraphNode): NodeShape {
  return node.shape && node.shape in SHAPE_SIZE ? node.shape : "rectangle";
}

// smallest size whose label fits without splitting a word
function sizeNode(node: GraphNode): { w: number; h: number } {
  const shape = shapeOf(node);
  const base = SHAPE_SIZE[shape];
  const area = LABEL_AREA[shape];
  const label = String(node.label ?? "");
  // the model can return a font outside the type
  const lineHeight =
    NODE_FONT_SIZE * (LINE_HEIGHT[node.font ?? "handwritten"] ?? 1.35);
  const longestWord = Math.max(...label.split(/\s/).map(estimateTextWidth));

  let best: { w: number; h: number } | undefined;
  for (let w = base.w; w <= MAX_NODE_WIDTH; w += 20) {
    const maxWidth = Math.floor(w * area) - 10;
    if (longestWord > maxWidth && w + 20 <= MAX_NODE_WIDTH) continue;
    const textHeight = countLines(label, maxWidth) * lineHeight;
    const h = Math.max(base.h, Math.ceil((Math.ceil(textHeight) + 10) / area));
    if (!best || w * h < best.w * best.h) best = { w, h };
  }
  return best ?? base;
}

const GROUP_PADDING = 40;

interface Pt {
  x: number;
  y: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  shape: NodeShape;
}

// ── Groups ──────────────────────────────────────────────────────────────────

interface GroupTree {
  members: Set<string>[];
  parents: (number | undefined)[]; // index of the group around each group
  smallestFirst: number[];
}

function nestGroups(groups: GraphGroup[], nodeIds: Set<string>): GroupTree {
  const members = groups.map(
    (group) => new Set((group.nodes ?? []).filter((id) => nodeIds.has(id))),
  );
  const smallestFirst = groups
    .map((_, i) => i)
    .filter((i) => members[i].size > 0)
    .sort((a, b) => members[a].size - members[b].size);
  const parents = groups.map((_, i) =>
    smallestFirst
      .slice(smallestFirst.indexOf(i) + 1)
      .find((outer) => [...members[i]].every((id) => members[outer].has(id))),
  );
  return { members, parents, smallestFirst };
}

// ── Arrows ──────────────────────────────────────────────────────────────────

// Dagre aims arrows at a shape's center, which can cross its neighbors; the middle of a side is on every shape's outline
function sideMiddle(box: Box, toward: Pt, direction: LayoutDirection): Pt {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return direction === "TB"
    ? { x: cx, y: toward.y > cy ? box.y + box.h : box.y }
    : { x: toward.x > cx ? box.x + box.w : box.x, y: cy };
}

function isCrossing(start: Pt, end: Pt, box: Box): boolean {
  // how far along the line each side is, 0 to 1; a level or upright line divides by zero, which still compares correctly
  const atLeft = (box.x - start.x) / (end.x - start.x);
  const atRight = (box.x + box.w - start.x) / (end.x - start.x);
  const atTop = (box.y - start.y) / (end.y - start.y);
  const atBottom = (box.y + box.h - start.y) / (end.y - start.y);
  const enter = Math.max(
    0,
    Math.min(atLeft, atRight),
    Math.min(atTop, atBottom),
  );
  const exit = Math.min(
    1,
    Math.max(atLeft, atRight),
    Math.max(atTop, atBottom),
  );
  return enter < exit;
}

// rerouted arrows turn at different levels so they don't cover each other; Dagre leaves 50px or more before the next row
const LANE_OFFSETS = [0, 12, -12, 24, -24];

// moving an arrow's ends slants its first and last stretch, which can cut through a taller shape in the same row
function routeArrow(
  waypoints: Pt[],
  from: Box,
  to: Box,
  otherBoxes: Box[],
  direction: LayoutDirection,
  laneOffset: number,
): Pt[] {
  const afterStart = waypoints[1];
  const beforeEnd = waypoints[waypoints.length - 2];
  const start = sideMiddle(from, afterStart, direction);
  const end = sideMiddle(to, beforeEnd, direction);

  const isBlocked = (tip: Pt, waypoint: Pt): boolean =>
    otherBoxes.some((box) => isCrossing(tip, waypoint, box));
  const isStartBlocked = isBlocked(start, afterStart);
  const isEndBlocked = isBlocked(end, beforeEnd);

  const axis = direction === "TB" ? "y" : "x";
  const middle = waypoints.slice(1, -1).map((point) => {
    const isTurn =
      (isStartBlocked && point === afterStart) ||
      (isEndBlocked && point === beforeEnd);
    return isTurn ? { ...point, [axis]: point[axis] + laneOffset } : point;
  });

  // a waypoint is between two rows, so a corner level with it stays clear of both
  const cornerAt = (tip: Pt, waypoint: Pt): Pt => ({
    ...tip,
    [axis]: waypoint[axis],
  });
  return [
    start,
    ...(isStartBlocked ? [cornerAt(start, middle[0])] : []),
    ...middle,
    ...(isEndBlocked ? [cornerAt(end, middle[middle.length - 1])] : []),
    end,
  ];
}

// ── Main layout ─────────────────────────────────────────────────────────────

export function layoutGraph(graph: GraphResponse): {
  elements: ExcalidrawElement[];
  iconRequests: IconRequest[];
} {
  const { nodes, edges, groups = [], direction = "LR" } = graph;

  const g = new dagre.graphlib.Graph({ compound: true });
  g.setGraph({
    rankdir: direction,
    nodesep: direction === "LR" ? 60 : 80,
    ranksep: direction === "LR" ? 120 : 100,
    marginx: 60,
    marginy: 60,
    acyclicer: "greedy",
    ranker: "network-simplex",
  });
  g.setDefaultEdgeLabel(() => ({}));

  const nodeIds = new Set(nodes.map((n) => n.id));

  const sizes = new Map(nodes.map((node) => [node.id, sizeNode(node)]));
  for (const [id, size] of sizes) {
    g.setNode(id, { width: size.w, height: size.h });
  }

  const { members, parents, smallestFirst } = nestGroups(groups, nodeIds);
  const groupKey = (i: number) => `group:${i}`;
  for (const i of smallestFirst) g.setNode(groupKey(i), {});
  for (const i of smallestFirst) {
    const parent = parents[i];
    if (parent !== undefined) g.setParent(groupKey(i), groupKey(parent));
    for (const id of members[i]) {
      if (!g.parent(id)) g.setParent(id, groupKey(i));
    }
  }

  for (const edge of edges) {
    if (
      nodeIds.has(edge.from) &&
      nodeIds.has(edge.to) &&
      edge.from !== edge.to
    ) {
      g.setEdge(edge.from, edge.to);
    }
  }

  dagre.layout(g);

  // ── Node positions (top-left) ────────────────────────────────────────────

  const boxes = new Map<string, Box>();
  for (const node of nodes) {
    const pos = g.node(node.id);
    const size = sizes.get(node.id);
    if (!pos || !size) continue;
    boxes.set(node.id, {
      x: Math.round(pos.x - size.w / 2),
      y: Math.round(pos.y - size.h / 2),
      w: size.w,
      h: size.h,
      shape: shapeOf(node),
    });
  }

  const elements: ExcalidrawElement[] = [];
  const iconRequests: IconRequest[] = [];

  // ── Group backgrounds ────────────────────────────────────────────────────

  const groupBoxes = new Map<number, Omit<Box, "shape">>();
  for (const i of smallestFirst) {
    const inside = [
      ...[...members[i]].map((id) => boxes.get(id)),
      ...smallestFirst
        .filter((child) => parents[child] === i)
        .map((child) => groupBoxes.get(child)),
    ].filter((b) => b !== undefined);
    const x = Math.min(...inside.map((b) => b.x)) - GROUP_PADDING;
    const y = Math.min(...inside.map((b) => b.y)) - GROUP_PADDING;
    groupBoxes.set(i, {
      x,
      y,
      w: Math.max(...inside.map((b) => b.x + b.w)) + GROUP_PADDING - x,
      h: Math.max(...inside.map((b) => b.y + b.h)) + GROUP_PADDING - y,
    });
  }

  // outer groups first, so the groups inside them are drawn on top
  for (const i of smallestFirst.toReversed()) {
    const group = groups[i];
    const groupBox = groupBoxes.get(i);
    if (!groupBox) continue;
    const { x, y, w, h } = groupBox;

    const safeGroupColor = (
      group.color && group.color in GROUP_COLORS ? group.color : "grey"
    ) as NodeColor;
    const gc = GROUP_COLORS[safeGroupColor];
    elements.push({
      type: "rectangle",
      id: `group-${group.id}`,
      x,
      y,
      width: w,
      height: h,
      backgroundColor: gc.fill,
      fillStyle: "solid",
      strokeColor: gc.stroke,
      strokeWidth: 1,
      roundness: null,
      textAlign: "left",
      verticalAlign: "top",
      label: {
        text: group.label,
        fontSize: 14,
        verticalAlign: "top",
        textAlign: "left",
      },
      customData: { yapdraw: { type: "group", id: group.id } },
    });

    // group icon: bottom-left from slug
    if (group.icon && isValidIcon(group.icon)) {
      const slug = group.icon;
      const colorHex = gc.stroke;
      iconRequests.push({ slug, colorHex });
      elements.push({
        type: "image",
        id: `icon-group-${group.id}`,
        fileId: iconFileId(slug, colorHex),
        x: x + 8,
        y: y + h - 28,
        width: 20,
        height: 20,
        status: "pending",
        scale: [1, 1],
        angle: 0,
        opacity: 100,
        isDeleted: false,
        groupIds: [],
        frameId: null,
        link: null,
        locked: false,
        customData: { yapdraw: { type: "icon" } },
      });
    }
  }

  // ── Nodes ────────────────────────────────────────────────────────────────

  for (const node of nodes) {
    const box = boxes.get(node.id);
    if (!box) continue;

    const safeNodeColor = (
      node.color && node.color in COLORS ? node.color : "grey"
    ) as NodeColor;
    const c = COLORS[safeNodeColor];
    const el: ExcalidrawElement = {
      type: box.shape,
      id: node.id,
      x: box.x,
      y: box.y,
      width: box.w,
      height: box.h,
      backgroundColor: c.fill,
      fillStyle: "solid",
      strokeColor: c.stroke,
      strokeWidth: 2,
      strokeStyle: node.strokeStyle ?? "solid",
      textAlign: "center",
      verticalAlign: "middle",
      label: {
        text: node.label,
        fontSize: NODE_FONT_SIZE,
        textAlign: "center",
        verticalAlign: "middle",
        fontFamily: FONT_FAMILY[node.font ?? "handwritten"],
      },
      customData: { yapdraw: { type: "node", id: node.id } },
    };
    if (box.shape === "rectangle") el.roundness = { type: 3 };
    elements.push(el);

    // node icon badge: top-left from slug
    if (node.icon && isValidIcon(node.icon)) {
      const slug = node.icon;
      const colorHex = c.stroke;
      iconRequests.push({ slug, colorHex });
      elements.push({
        type: "image",
        id: `icon-${node.id}`,
        fileId: iconFileId(slug, colorHex),
        x: box.x + 8,
        y: box.y + 8,
        width: 20,
        height: 20,
        status: "pending",
        scale: [1, 1],
        angle: 0,
        opacity: 100,
        isDeleted: false,
        groupIds: [],
        frameId: null,
        link: null,
        locked: false,
        customData: { yapdraw: { type: "icon" } },
      });
    }
  }

  // ── Edges: unbound arrows (explicit waypoints) ───────────────────────────
  // bound arrows need points + binding metadata in lockstep → easy normalization crash

  const edgeCounts = new Map<string, number>();
  let reroutedCount = 0;

  for (const edge of edges) {
    if (
      !nodeIds.has(edge.from) ||
      !nodeIds.has(edge.to) ||
      edge.from === edge.to
    )
      continue;

    const key = `${edge.from}→${edge.to}`;
    const count = edgeCounts.get(key) ?? 0;
    edgeCounts.set(key, count + 1);

    const dagreEdge = g.edge({ v: edge.from, w: edge.to });
    const waypoints: Pt[] = dagreEdge?.points ?? [];
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    // Dagre always puts a waypoint between an arrow's two ends
    if (waypoints.length < 3 || !from || !to) continue;

    const otherBoxes = [...boxes.values()].filter(
      (box) => box !== from && box !== to,
    );
    const route = routeArrow(
      waypoints,
      from,
      to,
      otherBoxes,
      direction,
      LANE_OFFSETS[reroutedCount % LANE_OFFSETS.length],
    );
    if (route.length > waypoints.length) reroutedCount++;
    const [start, ...rest] = route;

    // points[] are offsets from arrow x,y; first point must be [0,0]
    const points = [
      [0, 0],
      ...rest.map((p) => [
        Math.round(p.x - start.x),
        Math.round(p.y - start.y),
      ]),
    ];

    const end = rest[rest.length - 1];
    const width = Math.abs(end.x - start.x) || 1;
    const height = Math.abs(end.y - start.y) || 1;

    const arrow: ExcalidrawElement = {
      type: "arrow",
      id: `arrow-${key}-${count}`,
      x: Math.round(start.x),
      y: Math.round(start.y),
      width: Math.round(width),
      height: Math.round(height),
      points,
      strokeColor: "#495057",
      strokeWidth: 2,
      strokeStyle: edge.strokeStyle ?? "solid",
      endArrowhead:
        edge.endArrowhead !== undefined ? edge.endArrowhead : "arrow",
      startArrowhead: null,
      customData: { yapdraw: { type: "edge", from: edge.from, to: edge.to } },
    };

    if (edge.label) {
      arrow.label = {
        text: edge.label,
        fontSize: 13,
        textAlign: "center",
        verticalAlign: "middle",
      };
    }

    elements.push(arrow);
  }

  return { elements, iconRequests };
}
