import { expect, test } from "vitest";
import { graphToMermaid } from "@/lib/mermaid";

test("gives a box without text a blank label", () => {
  const mermaid = graphToMermaid({
    direction: "LR",
    nodes: [{ id: "desk", label: "" }],
    edges: [],
  });
  expect(mermaid).toBe('flowchart LR\n  desk[" "]');
});
