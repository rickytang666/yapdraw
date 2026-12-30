import { describe, expect, test } from "vitest";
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

// the canvas stores a label as a separate text element
function asStoredByCanvas(elements: ExcalidrawElement[]): ExcalidrawElement[] {
  return elements.flatMap(({ label, ...shape }) => {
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

function byId<T extends { id: string }>(items: T[] = []): T[] {
  return items.toSorted((a, b) => a.id.localeCompare(b.id));
}

function drawShop(): ExcalidrawElement[] {
  return asStoredByCanvas(layoutGraph(SHOP).elements);
}

describe("graphFromElements", () => {
  test("rebuilds the graph a diagram was drawn from", () => {
    const rebuilt = graphFromElements(drawShop());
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
    const elements = drawShop().map((el) =>
      el.id === "paid" ? { ...el, isDeleted: true } : el,
    );
    const rebuilt = graphFromElements(elements);
    expect(rebuilt?.nodes.map((node) => node.id)).toEqual(["web", "api"]);
    expect(rebuilt?.edges).toHaveLength(1);
  });

  test("counts a copied box once", () => {
    const elements = drawShop();
    const api = elements.find((el) => el.id === "api");
    if (!api) throw new Error("no api box");
    const rebuilt = graphFromElements([...elements, { ...api, id: "copy" }]);
    expect(rebuilt?.nodes).toHaveLength(3);
  });

  test("gives null for an empty or hand-drawn canvas", () => {
    expect(graphFromElements([])).toBeNull();
    expect(graphFromElements([{ id: "a", type: "rectangle" }])).toBeNull();
  });
});
