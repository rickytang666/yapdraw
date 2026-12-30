import { describe, expect, test } from "vitest";
import {
  buildDebrief,
  readDiagramForPrompt,
  withCanvasLabels,
} from "@/lib/ai/debrief";
import {
  drawOnCanvas,
  HAND_DRAWN,
  handDrawnArrow,
} from "@/lib/render/canvas-fixture";
import { graphFromElements } from "@/lib/render/graph-from-elements";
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

function describeGraph(graph: GraphResponse | null) {
  const names = new Map(graph?.nodes.map(({ id, label }) => [id, label]));
  return {
    boxes: [...names.values()],
    arrows: graph?.edges.map(
      ({ from, to, label }) =>
        `${names.get(from)} > ${names.get(to)}: ${label ?? ""}`,
    ),
  };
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

describe("readDiagramForPrompt", () => {
  test("sends nothing for an empty canvas", () => {
    const nothing = { currentGraph: null, manualEditDebrief: null };
    expect(readDiagramForPrompt([], null)).toEqual(nothing);
    expect(readDiagramForPrompt([], HOTEL)).toEqual(nothing);
  });

  test("sends the saved graph and notes for boxes YapDraw drew", () => {
    let elements = remove(drawOnCanvas(HOTEL), "lobby");
    elements = rename(elements, "hotel", "Inn");
    elements = [...elements, { id: "new", type: "diamond" }];
    const labeled = withCanvasLabels(HOTEL, elements);
    const debrief = buildDebrief(elements, labeled);
    expect(debrief?.deletedNodeIds).toEqual(["lobby"]);
    expect(readDiagramForPrompt(elements, HOTEL)).toEqual({
      currentGraph: labeled,
      manualEditDebrief: debrief,
    });
  });

  test("reads hand-drawn boxes when no graph is saved", () => {
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      HAND_DRAWN,
      null,
    );
    expect(describeGraph(currentGraph)).toEqual({
      boxes: ["Ticket desk", "Cinema hall"],
      arrows: ["Ticket desk > Cinema hall: "],
    });
    expect(manualEditDebrief).toBeNull();
  });

  test("sends arrows drawn by hand, with their labels", () => {
    const arrow = handDrawnArrow("lobby", "desk");
    const elements = [
      ...drawOnCanvas(HOTEL),
      ...HAND_DRAWN,
      arrow,
      { id: "text", type: "text", containerId: arrow.id, text: "sells" },
    ];
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      elements,
      HOTEL,
    );
    expect(describeGraph(currentGraph)).toEqual({
      boxes: ["Hotel", "Front lobby", "Ticket desk", "Cinema hall"],
      arrows: [
        "Hotel > Front lobby: opens",
        "Hotel > Front lobby: closes",
        "Ticket desk > Cinema hall: ",
        "Front lobby > Ticket desk: sells",
      ],
    });
    expect(manualEditDebrief).toBeNull();
  });

  test("ignores a hand-drawn arrow attached at one end", () => {
    const elements = [...drawOnCanvas(HOTEL), handDrawnArrow("hotel")];
    expect(readDiagramForPrompt(elements, HOTEL)).toEqual({
      currentGraph: HOTEL,
      manualEditDebrief: null,
    });
  });

  test("names hand-drawn boxes after their labels", () => {
    const box = (id: string, text: string): ExcalidrawElement[] => [
      { id, type: "rectangle" },
      { id: `${id}-text`, type: "text", containerId: id, text },
    ];
    const elements = [
      ...drawOnCanvas(HOTEL),
      ...box("k3Jd", "Hotel"),
      ...box("Zx9q", "Café & Bar"),
      { id: "aB4w", type: "ellipse" },
      { id: "Qr7t", type: "ellipse" },
      handDrawnArrow("k3Jd", "Zx9q"),
    ];
    const { currentGraph } = readDiagramForPrompt(elements, HOTEL);
    expect(currentGraph?.nodes.map((node) => node.id)).toEqual([
      "hotel",
      "lobby",
      "hotel-2",
      "café-bar",
      "box",
      "box-2",
    ]);
    expect(currentGraph?.edges.at(-1)).toMatchObject({
      from: "hotel-2",
      to: "café-bar",
    });
  });

  const handDrawnHotel = [
    ...remove(drawOnCanvas(HOTEL), "arrow-hotel→lobby-0"),
    handDrawnArrow("lobby", "hotel"),
  ];

  test.each([
    ["hand-drawn boxes", HAND_DRAWN],
    [
      "hand-drawn boxes beside tagged ones",
      [...drawOnCanvas(HOTEL), ...HAND_DRAWN],
    ],
    ["a hand-drawn arrow between tagged boxes", handDrawnHotel],
  ])("reports no edits for an import with %s", (_, elements) => {
    const saved = graphFromElements(elements);
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      elements,
      saved,
    );
    expect(describeGraph(currentGraph)).toEqual(describeGraph(saved));
    expect(manualEditDebrief).toBeNull();
  });

  test("keeps the direction and other edits when an arrow is redrawn by hand", () => {
    const saved: GraphResponse = {
      direction: "TB",
      nodes: ["hotel", "lobby", "pool", "spa", "gym"].map((id) => ({
        id,
        label: id,
      })),
      edges: ["lobby", "pool", "spa", "gym"].map((to) => ({
        from: "hotel",
        to,
      })),
    };
    let elements = remove(drawOnCanvas(saved), "arrow-hotel→lobby-0");
    elements = rename(remove(elements, "gym"), "spa", "Sauna");
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      [...elements, handDrawnArrow("hotel", "lobby")],
      saved,
    );
    expect(currentGraph?.direction).toBe("TB");
    expect(currentGraph?.nodes.map((node) => node.label)).toEqual([
      "hotel",
      "lobby",
      "pool",
      "Sauna",
    ]);
    expect(currentGraph?.edges.map((edge) => edge.to)).toEqual([
      "pool",
      "spa",
      "lobby",
    ]);
    expect(manualEditDebrief).toBeNull();
  });

  test("reports no edits for an import with a copied box", () => {
    const elements = drawOnCanvas(HOTEL);
    const hotel = elements.find((el) => el.id === "hotel");
    if (!hotel) throw new Error("no hotel box");
    const withCopy = [...elements, { ...hotel, id: "copy" }];
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      withCopy,
      graphFromElements(withCopy),
    );
    expect(currentGraph?.nodes.map((node) => node.id)).toEqual([
      "hotel",
      "lobby",
      "box",
    ]);
    expect(manualEditDebrief).toBeNull();
  });

  const framedHotel = [
    {
      id: "frame",
      type: "rectangle",
      x: -500,
      y: -500,
      width: 2000,
      height: 2000,
    },
    ...drawOnCanvas(HOTEL),
  ];

  test("reports no edits for an import with a box around tagged ones", () => {
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      framedHotel,
      graphFromElements(framedHotel),
    );
    expect(currentGraph?.nodes).toHaveLength(2);
    expect(currentGraph?.groups).toContainEqual(
      expect.objectContaining({ id: "box", nodes: ["hotel", "lobby"] }),
    );
    expect(manualEditDebrief).toBeNull();
  });

  test("reports no edits when an imported box turns into a group", () => {
    const saved = graphFromElements([
      ...framedHotel,
      handDrawnArrow("frame", "hotel"),
    ]);
    expect(saved?.nodes).toHaveLength(3);
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      framedHotel,
      saved,
    );
    expect(currentGraph?.nodes).toHaveLength(2);
    expect(manualEditDebrief).toBeNull();
  });

  test("keeps the deleted arrow note when the opposite arrow is made two-way", () => {
    const saved: GraphResponse = {
      ...HOTEL,
      edges: [
        { from: "hotel", to: "lobby" },
        { from: "lobby", to: "hotel" },
      ],
    };
    const isDeleted = (el: ExcalidrawElement) => {
      const tag = el.customData?.yapdraw;
      return tag?.type === "edge" && tag.from === "hotel";
    };
    const elements = drawOnCanvas(saved)
      .filter((el) => !isDeleted(el))
      .map((el) =>
        el.type === "arrow" ? { ...el, startArrowhead: "arrow" } : el,
      );
    const { manualEditDebrief } = readDiagramForPrompt(elements, saved);
    expect(manualEditDebrief?.deletedEdgeKeys).toEqual([
      { from: "hotel", to: "lobby" },
    ]);
  });

  test("leaves out an imported box deleted before the first prompt", () => {
    const elements = remove(HAND_DRAWN, "hall");
    const { currentGraph, manualEditDebrief } = readDiagramForPrompt(
      elements,
      graphFromElements(HAND_DRAWN),
    );
    expect(currentGraph?.nodes.map((node) => node.id)).toEqual(["ticket-desk"]);
    expect(manualEditDebrief).toBeNull();
  });

  test("reports edits again once a reply has redrawn the import", () => {
    const reply = graphFromElements(HAND_DRAWN);
    if (!reply) throw new Error("no graph");
    const elements = remove(drawOnCanvas(reply), "hall");
    const { manualEditDebrief } = readDiagramForPrompt(elements, reply);
    expect(manualEditDebrief?.deletedNodeIds).toEqual(["hall"]);
  });
});
