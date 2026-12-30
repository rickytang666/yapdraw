import { describe, expect, test } from "vitest";
import { layoutGraph } from "@/lib/render/layout";
import type {
  ExcalidrawElement,
  GraphEdge,
  GraphGroup,
  GraphNode,
  GraphResponse,
  NodeShape,
} from "@/types/diagram";

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
type Point = [x: number, y: number];

const SHAPES: NodeShape[] = ["rectangle", "diamond", "ellipse"];
const RANDOM_GRAPH_COUNT = 300;
const ROUNDING_PX = 2;
const SAMPLES_PER_SEGMENT = 60;

function boundsOf(elements: ExcalidrawElement[], id: string): Bounds {
  const el = elements.find((candidate) => candidate.id === id);
  if (!el) throw new Error(`no element ${id}`);
  const { x = 0, y = 0, width = 0, height = 0 } = el;
  return { left: x, top: y, right: x + width, bottom: y + height };
}

function isOverlapping(a: Bounds, b: Bounds): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

function hasSpaceAround(inner: Bounds, outer: Bounds): boolean {
  return (
    inner.left > outer.left &&
    inner.right < outer.right &&
    inner.top > outer.top &&
    inner.bottom < outer.bottom
  );
}

function arrowsOf(elements: ExcalidrawElement[]) {
  return elements.flatMap((el) => {
    const tag = el.customData?.yapdraw;
    if (tag?.type !== "edge") return [];
    const points = (el.points as Point[]).map(
      ([dx, dy]): Point => [(el.x ?? 0) + dx, (el.y ?? 0) + dy],
    );
    return [{ from: tag.from, to: tag.to, points }];
  });
}

// the middle of a side is on the outline of every shape, including diamonds and ellipses
function isAtSideMiddle([x, y]: Point, box: Bounds): boolean {
  const middleX = (box.left + box.right) / 2;
  const middleY = (box.top + box.bottom) / 2;
  const sideMiddles: Point[] = [
    [middleX, box.top],
    [middleX, box.bottom],
    [box.left, middleY],
    [box.right, middleY],
  ];
  return sideMiddles.some(
    ([sideX, sideY]) => Math.hypot(sideX - x, sideY - y) <= ROUNDING_PX,
  );
}

function isInsideShape([x, y]: Point, box: Bounds): boolean {
  return (
    x > box.left + ROUNDING_PX &&
    x < box.right - ROUNDING_PX &&
    y > box.top + ROUNDING_PX &&
    y < box.bottom - ROUNDING_PX
  );
}

function samplePoints([startX, startY]: Point, [endX, endY]: Point): Point[] {
  return Array.from({ length: SAMPLES_PER_SEGMENT + 1 }, (_, i) => {
    const progress = i / SAMPLES_PER_SEGMENT;
    return [
      startX + (endX - startX) * progress,
      startY + (endY - startY) * progress,
    ];
  });
}

function isCrossing(points: Point[], box: Bounds): boolean {
  return points
    .slice(1)
    .flatMap((end, i) => samplePoints(points[i], end))
    .some((point) => isInsideShape(point, box));
}

function crossedShapes(graph: GraphResponse): string[] {
  const { elements } = layoutGraph(graph);
  return arrowsOf(elements).flatMap(({ from, to, points }) =>
    graph.nodes
      .filter(({ id }) => id !== from && id !== to)
      .filter(({ id }) => isCrossing(points, boundsOf(elements, id)))
      .map(({ id }) => `${from}>${to} crosses ${id}`),
  );
}

// the parts of an arrow that run along a row, or along a column in a left-to-right diagram
function levelStretches(
  points: Point[],
  direction: GraphResponse["direction"],
) {
  const [along, across] = direction === "TB" ? [0, 1] : [1, 0];
  return points.slice(1).flatMap((end, i) => {
    const start = points[i];
    if (start[across] !== end[across]) return [];
    return [
      {
        level: start[across],
        min: Math.min(start[along], end[along]),
        max: Math.max(start[along], end[along]),
      },
    ];
  });
}

function arrowsOnTopOfEachOther(graph: GraphResponse): string[] {
  const arrows = arrowsOf(layoutGraph(graph).elements).map((arrow) => ({
    name: `${arrow.from}>${arrow.to}`,
    stretches: levelStretches(arrow.points, graph.direction),
  }));
  return arrows.flatMap((a, i) =>
    arrows
      .slice(i + 1)
      // the same edge listed twice is drawn on top of itself
      .filter((b) => b.name !== a.name)
      .filter((b) =>
        a.stretches.some((stretch) =>
          b.stretches.some(
            (other) =>
              stretch.level === other.level &&
              stretch.min < other.max &&
              other.min < stretch.max,
          ),
        ),
      )
      .map((b) => `${a.name} covers ${b.name}`),
  );
}

// mulberry32, seeded so a failing graph fails again on the next run
function seededRandom(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * limit);
  };
}

// "left" and "right" share no nodes; "inner" is part of "left"
function randomGraph(seed: number, groupCount = 3): GraphResponse {
  const random = seededRandom(seed);
  const nodes: GraphNode[] = Array.from({ length: 4 + random(8) }, (_, i) => ({
    id: `n${i}`,
    label: `Step ${"word ".repeat(1 + random(4))}`,
    shape: SHAPES[random(SHAPES.length)],
  }));
  const ids = nodes.map(({ id }) => id);

  const edges: GraphEdge[] = ids
    .slice(1)
    .map((to, i) => ({ from: ids[random(i + 1)], to }));
  for (let extra = random(3); extra > 0; extra--) {
    edges.push({ from: ids[random(ids.length)], to: ids[random(ids.length)] });
  }

  const split = 2 + random(ids.length - 2);
  const groups: GraphGroup[] = [
    { id: "left", label: "Left", nodes: ids.slice(0, split) },
    { id: "right", label: "Right", nodes: ids.slice(split) },
    { id: "inner", label: "Inner", nodes: ids.slice(0, split - 1) },
  ].slice(0, groupCount);
  return { direction: random(2) ? "TB" : "LR", nodes, edges, groups };
}

function flowchart(
  shapes: NodeShape[],
  arrows: string,
  groups: GraphGroup[] = [],
): GraphResponse {
  return {
    direction: "TB",
    nodes: shapes.map((shape, i) => ({
      id: `n${i}`,
      label: `Step ${i}`,
      shape,
    })),
    edges: arrows.split(" ").map((arrow) => {
      const [from, to] = arrow.split(">");
      return { from, to };
    }),
    groups,
  };
}

describe("on random graphs", () => {
  const layouts = Array.from({ length: RANDOM_GRAPH_COUNT }, (_, seed) => ({
    seed,
    elements: layoutGraph(randomGraph(seed)).elements,
  }));
  const seedsWhere = (
    isBroken: (elements: ExcalidrawElement[]) => boolean,
  ): number[] =>
    layouts
      .filter(({ elements }) => isBroken(elements))
      .map(({ seed }) => seed);

  test("groups that share no nodes don't overlap", () => {
    const broken = seedsWhere((elements) =>
      isOverlapping(
        boundsOf(elements, "group-left"),
        boundsOf(elements, "group-right"),
      ),
    );
    expect(broken).toEqual([]);
  });

  test("a group inside another stays inside it, with space around it", () => {
    const broken = seedsWhere(
      (elements) =>
        !hasSpaceAround(
          boundsOf(elements, "group-inner"),
          boundsOf(elements, "group-left"),
        ),
    );
    expect(broken).toEqual([]);
  });

  test("arrows start and end on a shape's edge", () => {
    const withoutArrows = seedsWhere(
      (elements) => arrowsOf(elements).length === 0,
    );
    expect(withoutArrows).toEqual([]);

    const broken = seedsWhere((elements) =>
      arrowsOf(elements).some(
        ({ from, to, points }) =>
          !isAtSideMiddle(points[0], boundsOf(elements, from)) ||
          !isAtSideMiddle(points[points.length - 1], boundsOf(elements, to)),
      ),
    );
    expect(broken).toEqual([]);
  });

  test("arrows don't cross other shapes, with zero to three groups", () => {
    const crossings = Array.from({ length: RANDOM_GRAPH_COUNT }, (_, seed) =>
      crossedShapes(randomGraph(seed, seed % 4)).map(
        (crossing) => `seed ${seed}: ${crossing}`,
      ),
    ).flat();
    expect(crossings).toEqual([]);
  });

  test("arrows don't run on top of each other, with zero to three groups", () => {
    const covered = Array.from({ length: RANDOM_GRAPH_COUNT }, (_, seed) =>
      arrowsOnTopOfEachOther(randomGraph(seed, seed % 4)).map(
        (pair) => `seed ${seed}: ${pair}`,
      ),
    ).flat();
    expect(covered).toEqual([]);
  });
});

test.each([
  {
    shapes: "rectangle diamond rectangle rectangle diamond diamond",
    arrows: "n0>n1 n0>n2 n2>n3 n0>n4 n1>n5 n3>n2 n4>n0",
  },
  {
    shapes: "diamond diamond rectangle diamond rectangle rectangle rectangle",
    arrows: "n0>n1 n0>n2 n0>n3 n2>n4 n1>n5 n2>n6 n6>n2",
  },
  {
    shapes: "rectangle diamond rectangle diamond diamond rectangle rectangle",
    arrows: "n0>n1 n0>n2 n0>n3 n1>n4 n4>n5 n1>n6 n0>n5 n4>n3",
  },
])(
  "flowchart arrows don't cross other shapes: $arrows",
  ({ shapes, arrows }) => {
    const graph = flowchart(shapes.split(" ") as NodeShape[], arrows);
    expect(crossedShapes(graph)).toEqual([]);
  },
);

test("an arrow leaving a group doesn't cross a taller shape beside its target", () => {
  const graph = flowchart(
    [
      "ellipse",
      "rectangle",
      "rectangle",
      "diamond",
      "ellipse",
      "rectangle",
      "rectangle",
      "ellipse",
      "ellipse",
    ],
    "n0>n1 n1>n2 n0>n3 n0>n4 n3>n5 n3>n6 n3>n7 n1>n8",
    [{ id: "left", label: "Left", nodes: ["n0", "n1", "n2"] }],
  );
  expect(crossedShapes(graph)).toEqual([]);
});

test("two arrows routed around shapes in the same gap stay apart", () => {
  const graph = flowchart(
    ["ellipse", "rectangle", "diamond", "rectangle", "diamond"],
    "n0>n1 n1>n2 n0>n3 n0>n4 n4>n4 n0>n3 n0>n2 n2>n1",
    [{ id: "left", label: "Left", nodes: ["n0", "n2"] }],
  );
  expect(arrowsOnTopOfEachOther(graph)).toEqual([]);
});

test("an unknown shape name becomes a rectangle", () => {
  const { elements } = layoutGraph({
    nodes: [{ id: "a", label: "A", shape: "hexagon" as NodeShape }],
    edges: [],
  });
  expect(elements[0].type).toBe("rectangle");
});
