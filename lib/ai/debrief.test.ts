import { describe, expect, test } from "vitest";
import { buildDebrief, withCanvasLabels } from "@/lib/ai/debrief";
import { drawOnCanvas } from "@/lib/render/canvas-fixture";
import type { ExcalidrawElement, GraphResponse } from "@/types/diagram";

const HOTEL: GraphResponse = {
  nodes: [
    { id: "hotel", label: "Hotel" },
    { id: "lobby", label: "Front lobby" },
  ],
  edges: [
    { from: "hotel", to: "lobby", label: "opens" },
    { from: "hotel", to: "lobby", label: "closes" },
  ],
  groups: [{ id: "zone", label: "Zone", nodes: ["hotel", "lobby"] }],
};

function rename(
  elements: ExcalidrawElement[],
  shapeId: string,
  text: string,
): ExcalidrawElement[] {
  return elements.map((el) =>
    el.containerId === shapeId ? { ...el, text, originalText: text } : el,
  );
}

function remove(
  elements: ExcalidrawElement[],
  shapeId: string,
): ExcalidrawElement[] {
  return elements.map((el) =>
    el.id === shapeId || el.containerId === shapeId
      ? { ...el, isDeleted: true }
      : el,
  );
}

describe("withCanvasLabels", () => {
  test("changes nothing when nobody edited the canvas", () => {
    expect(withCanvasLabels(HOTEL, drawOnCanvas(HOTEL))).toEqual(HOTEL);
  });

  test("uses the new names of boxes, arrows and groups", () => {
    let elements = rename(drawOnCanvas(HOTEL), "hotel", "Inn");
    elements = rename(elements, "arrow-hotel→lobby-1", "locks");
    elements = rename(elements, "group-zone", "Resort");
    const { nodes, edges, groups } = withCanvasLabels(HOTEL, elements);
    expect(nodes.map((node) => node.label)).toEqual(["Inn", "Front lobby"]);
    expect(edges.map((edge) => edge.label)).toEqual(["opens", "locks"]);
    expect(groups?.map((group) => group.label)).toEqual(["Resort"]);
  });

  test("drops an arrow label deleted by hand", () => {
    const elements = remove(drawOnCanvas(HOTEL), "arrow-hotel→lobby-0-text");
    const { edges } = withCanvasLabels(HOTEL, elements);
    expect(edges.map((edge) => edge.label)).toEqual([undefined, "closes"]);
  });
});

describe("buildDebrief", () => {
  test("reports nothing when nobody edited the canvas", () => {
    expect(buildDebrief(drawOnCanvas(HOTEL), HOTEL)).toBeNull();
  });

  test("leaves out renamed boxes", () => {
    const elements = rename(drawOnCanvas(HOTEL), "hotel", "Inn");
    expect(buildDebrief(elements, HOTEL)).toBeNull();
  });

  test("reports boxes added by hand, with their names", () => {
    const elements = [
      ...drawOnCanvas(HOTEL),
      { id: "new", type: "diamond" },
      { id: "new-text", type: "text", containerId: "new", text: "Pool" },
      { id: "blank", type: "rectangle" },
    ];
    expect(buildDebrief(elements, HOTEL)?.text).toContain(
      'manually added: a diamond labeled "Pool", an unlabeled rectangle',
    );
  });

  test("reports a deleted box and its arrows", () => {
    let elements = remove(drawOnCanvas(HOTEL), "lobby");
    elements = remove(elements, "arrow-hotel→lobby-0");
    elements = remove(elements, "arrow-hotel→lobby-1");
    const debrief = buildDebrief(elements, HOTEL);
    expect(debrief?.deletedNodeIds).toEqual(["lobby"]);
    expect(debrief?.text).toContain('deleted nodes: "Front lobby"');
  });
});
