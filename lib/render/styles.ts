// separate from layout.ts and icons.ts, which would pull every icon into the browser bundle
import type { FontStyle, NodeColor } from "@/types/diagram";

// fontFamily ids from Excalidraw bundle (types lie; bundle is source of truth)
export const FONT_FAMILY: Record<FontStyle, number> = {
  handwritten: 5, // Excalifont
  normal: 6, // Nunito
  code: 8, // Comic Shanns
};

export const COLORS: Record<NodeColor, { fill: string; stroke: string }> = {
  blue: { fill: "#a5d8ff", stroke: "#1971c2" },
  green: { fill: "#b2f2bb", stroke: "#2f9e44" },
  purple: { fill: "#d0bfff", stroke: "#6741d9" },
  orange: { fill: "#ffd8a8", stroke: "#e67700" },
  red: { fill: "#ffc9c9", stroke: "#c92a2a" },
  teal: { fill: "#c3fae8", stroke: "#0c8599" },
  yellow: { fill: "#fff3bf", stroke: "#e67700" },
  grey: { fill: "#f1f3f5", stroke: "#495057" },
};

export const GROUP_COLORS: Record<NodeColor, { fill: string; stroke: string }> =
  {
    blue: { fill: "#dbe4ff", stroke: "#4dabf7" },
    green: { fill: "#d3f9d8", stroke: "#69db7c" },
    purple: { fill: "#e5dbff", stroke: "#b197fc" },
    orange: { fill: "#fff4e6", stroke: "#ffa94d" },
    red: { fill: "#fff5f5", stroke: "#ff8787" },
    teal: { fill: "#e6fcf5", stroke: "#63e6be" },
    yellow: { fill: "#fff9db", stroke: "#ffe066" },
    grey: { fill: "#f8f9fa", stroke: "#ced4da" },
  };

export function iconFileId(slug: string, colorHex: string): string {
  return `simpleicon-${slug}-${colorHex.replace("#", "")}`;
}

export function iconSlugFromFileId(fileId: string): string | undefined {
  return /^simpleicon-(.+)-[0-9a-f]{6}$/i.exec(fileId)?.[1];
}
