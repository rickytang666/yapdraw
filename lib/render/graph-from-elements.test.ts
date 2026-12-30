import { describe, expect, test } from "vitest";
import {
  drawOnCanvas,
  HAND_DRAWN,
  handDrawnArrow,
} from "@/lib/render/canvas-fixture";
import { graphFromElements } from "@/lib/render/graph-from-elements";
import { layoutGraph } from "@/lib/render/layout";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";

const SHOP: GraphResponse = {
  direction: "TB",
  nodes: [
    {
      id: "web",
      label: "Web app",
      shape: "ellipse",
      color: "blue",
      icon: "react",
      strokeStyle: "solid",
      font: "normal",
    },
    {
      id: "api",
      label: "API",
      shape: "rectangle",
      color: "green",
      icon: undefined,
      strokeStyle: "dashed",
      font: "handwritten",
    },
    {
      id: "paid",
      label: "Paid?",
      shape: "diamond",
      color: "yellow",
      icon: undefined,
      strokeStyle: "solid",
      font: "code",
    },
  ],
  edges: [
    {
      from: "web",
      to: "api",
      label: "HTTP",
      strokeStyle: "dotted",
      endArrowhead: "dot",
    },
    {
      from: "api",
      to: "paid",
      label: undefined,
      strokeStyle: "solid",
      endArrowhead: null,
    },
  ],
  groups: [
    {
      id: "cloud",
      label: "Cloud",
      color: "purple",
      nodes: ["api", "paid"],
      icon: "docker",
    },
    {
      id: "backend",
      label: "Backend",
      color: "teal",
      nodes: ["api"],
      icon: undefined,
    },
  ],
};

function byId<T extends { id: string }>(items: T[] = []): T[] {
  return items.toSorted((a, b) => a.id.localeCompare(b.id));
}

describe("graphFromElements", () => {
  test("rebuilds the graph a diagram was drawn from", () => {
    const rebuilt = graphFromElements(drawOnCanvas(SHOP));
    expect({ ...rebuilt, groups: byId(rebuilt?.groups) }).toEqual({
      ...SHOP,
      groups: byId(SHOP.groups),
    });
  });

  test("reads labels stored on the shape itself", () => {
    const rebuilt = graphFromElements(layoutGraph(SHOP).elements);
    expect(rebuilt?.nodes).toEqual(SHOP.nodes);
  });

  test("leaves out a deleted box and its arrows", () => {
    const elements = drawOnCanvas(SHOP).map((el) =>
      el.id === "paid" ? { ...el, isDeleted: true } : el,
    );
    const rebuilt = graphFromElements(elements);
    expect(rebuilt?.nodes.map((node) => node.id)).toEqual(["web", "api"]);
    expect(rebuilt?.edges).toHaveLength(1);
  });

  describe("with a copied part", () => {
    const originals = drawOnCanvas(SHOP);
    const copies = originals.map((el) => ({
      ...el,
      id: `${el.id}-copy`,
      containerId: el.containerId && `${el.containerId}-copy`,
      x: (el.x ?? 0) + 10,
      y: (el.y ?? 0) + 10,
    }));

    // dragging with Alt puts the copies first
    test.each([
      ["after", [...originals, ...copies]],
      ["before", [...copies, ...originals]],
    ])("keeps copies that come %s the originals", (_, elements) => {
      const rebuilt = graphFromElements(elements);
      expect(rebuilt?.nodes.map((node) => node.id).toSorted()).toEqual([
        "api",
        "api-copy",
        "paid",
        "paid-copy",
        "web",
        "web-copy",
      ]);
      const ends = rebuilt?.edges.map(({ from, to }) => `${from}>${to}`);
      expect(ends?.toSorted()).toEqual([
        "api-copy>paid-copy",
        "api>paid",
        "web-copy>api-copy",
        "web>api",
      ]);
    });

    test("keeps the tags when only copies are left", () => {
      expect(graphFromElements(copies)?.nodes.map((node) => node.id)).toEqual([
        "web",
        "api",
        "paid",
      ]);
    });
  });

  test("reads hand-drawn boxes and the arrow attached to both", () => {
    const rebuilt = graphFromElements([
      ...HAND_DRAWN,
      {
        id: "arrow-text",
        type: "text",
        containerId: "hand-desk-hall",
        text: "go",
      },
    ]);
    expect(rebuilt?.nodes).toMatchObject([
      { id: "desk", label: "Ticket desk", shape: "rectangle" },
      { id: "hall", label: "Cinema hall", shape: "ellipse" },
    ]);
    expect(rebuilt?.edges).toMatchObject([
      { from: "desk", to: "hall", label: "go" },
    ]);
  });

  test("leaves out an arrow with a loose end", () => {
    const rebuilt = graphFromElements([...HAND_DRAWN, handDrawnArrow("hall")]);
    expect(rebuilt?.edges).toHaveLength(1);
  });

  test("turns an arrow with only a start head around", () => {
    const arrow = {
      ...handDrawnArrow("hall", "desk"),
      startArrowhead: "bar",
      endArrowhead: null,
    };
    expect(graphFromElements([...HAND_DRAWN, arrow])?.edges[1]).toMatchObject({
      from: "desk",
      to: "hall",
      endArrowhead: "bar",
    });
  });

  test("reads a two-way arrow as one arrow each way", () => {
    const elements = HAND_DRAWN.map((el) =>
      el.type === "arrow"
        ? { ...el, startArrowhead: "dot", endArrowhead: "arrow" }
        : el,
    );
    const label = {
      id: "arrow-text",
      type: "text",
      containerId: "hand-desk-hall",
      text: "go",
    };
    const edges = graphFromElements([...elements, label])?.edges;
    expect(edges).toMatchObject([
      { from: "desk", to: "hall", endArrowhead: "arrow", label: "go" },
      { from: "hall", to: "desk", endArrowhead: "dot" },
    ]);
  });

  test("joins hand-drawn arrows to tagged boxes", () => {
    // a copy keeps the tag of its original but gets a new element ID
    const elements = drawOnCanvas(SHOP).map((el) =>
      el.id === "web" ? { ...el, id: "web-shape" } : el,
    );
    const rebuilt = graphFromElements([
      ...elements,
      ...HAND_DRAWN,
      handDrawnArrow("web-shape", "desk"),
      handDrawnArrow("paid", "web-shape"),
    ]);
    expect(rebuilt?.nodes).toHaveLength(5);
    expect(rebuilt?.edges.slice(SHOP.edges.length)).toMatchObject([
      { from: "desk", to: "hall" },
      { from: "web", to: "desk" },
      { from: "paid", to: "web" },
    ]);
  });

  describe("with a box drawn around others", () => {
    const place = (id: string, x: number, size: number): ExcalidrawElement => ({
      id,
      type: "rectangle",
      x,
      y: -size / 2,
      width: size,
      height: size,
    });
    const boxes = [
      place("frame", 0, 500),
      place("a", 50, 80),
      place("b", 250, 80),
    ];

    test("reads it as a group", () => {
      const label = {
        id: "t",
        type: "text",
        containerId: "frame",
        text: "Team",
      };
      const rebuilt = graphFromElements([...boxes, label]);
      expect(rebuilt?.nodes.map((node) => node.id)).toEqual(["a", "b"]);
      expect(rebuilt?.groups).toMatchObject([
        { id: "frame", label: "Team", nodes: ["a", "b"] },
      ]);
    });

    test("keeps it as a box when an arrow is attached", () => {
      const rebuilt = graphFromElements([
        ...boxes,
        place("outside", 900, 80),
        handDrawnArrow("outside", "frame"),
      ]);
      expect(rebuilt?.nodes).toHaveLength(4);
      expect(rebuilt?.groups).toEqual([]);
    });

    test("keeps boxes that only overlap", () => {
      const overlapping = [place("a", 0, 80), place("b", 40, 80)];
      expect(graphFromElements(overlapping)?.nodes).toHaveLength(2);
    });
  });

  test("reads a wide top-down chart as top-down", () => {
    const children = ["a", "b", "c", "d", "e", "f", "g"];
    const chart: GraphResponse = {
      direction: "TB",
      nodes: ["root", ...children].map((id) => ({ id, label: id })),
      edges: children.map((to) => ({ from: "root", to })),
    };
    expect(graphFromElements(drawOnCanvas(chart))?.direction).toBe("TB");
    const sideways = drawOnCanvas({ ...chart, direction: "LR" });
    expect(graphFromElements(sideways)?.direction).toBe("LR");
  });

  test("gives null for a canvas without boxes", () => {
    expect(graphFromElements([])).toBeNull();
    expect(graphFromElements([{ id: "a", type: "text" }])).toBeNull();
  });
});
