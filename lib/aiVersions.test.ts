import { describe, expect, test } from "vitest";
import { diffSummary } from "@/lib/aiVersions";
import { drawOnCanvas } from "@/lib/render/canvas-fixture";
import { layoutGraph } from "@/lib/render/layout";
import type { GraphResponse } from "@/types/diagram";

const HOTEL: GraphResponse = {
  nodes: [
    { id: "hotel", label: "Hotel" },
    { id: "lobby", label: "Front lobby" },
  ],
  edges: [{ from: "hotel", to: "lobby", label: "opens" }],
};

describe("diffSummary", () => {
  test("counts no label changes when the reply keeps every name", () => {
    const reply = layoutGraph(HOTEL).elements;
    expect(diffSummary(drawOnCanvas(HOTEL), reply)).toBe("Refined diagram");
  });

  test("counts only the names the reply changed", () => {
    const nodes = [{ id: "hotel", label: "Inn" }, HOTEL.nodes[1]];
    const reply = layoutGraph({ ...HOTEL, nodes }).elements;
    expect(diffSummary(drawOnCanvas(HOTEL), reply)).toBe("Updated 1 label");
  });
});
