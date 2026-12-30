import { expect, test, vi } from "vitest";
import { db } from "@/lib/db";
import { importExcalidrawFile } from "@/lib/io/import";

vi.mock("@/lib/db", () => ({ db: { diagrams: { add: vi.fn() } } }));

test("saves every box of a file whose shapes have no IDs", async () => {
  const elements = ["Desk", "Hall"].map((text) => ({
    type: "rectangle",
    label: { text },
  }));
  await importExcalidrawFile(
    new File([JSON.stringify({ elements })], "cinema.excalidraw"),
  );

  const [diagram] = vi.mocked(db.diagrams.add).mock.calls[0];
  expect(diagram.graph?.nodes.map((node) => node.label)).toEqual([
    "Desk",
    "Hall",
  ]);
  expect(diagram.graph?.nodes.map((node) => node.id)).toEqual(
    diagram.elements?.map((el) => el.id),
  );
});
