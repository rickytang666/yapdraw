import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

export interface Scene {
  elements: ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>;
  files: ReturnType<ExcalidrawImperativeAPI["getFiles"]>;
}

const EXPORT_APP_STATE = { exportBackground: true, exportWithDarkMode: false };
const THUMBNAIL_WIDTH = 400;
const THUMBNAIL_HEIGHT = 300;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function downloadPng(scene: Scene, name: string): Promise<void> {
  if (scene.elements.length === 0) return;
  const { exportToBlob } = await import("@excalidraw/excalidraw");
  const blob = await exportToBlob({ ...scene, appState: EXPORT_APP_STATE });
  downloadBlob(blob, `${name}.png`);
}

export async function downloadSvg(scene: Scene, name: string): Promise<void> {
  if (scene.elements.length === 0) return;
  const { exportToSvg } = await import("@excalidraw/excalidraw");
  const svg = await exportToSvg({ ...scene, appState: EXPORT_APP_STATE });
  const markup = new XMLSerializer().serializeToString(svg);
  downloadBlob(new Blob([markup], { type: "image/svg+xml" }), `${name}.svg`);
}

export async function renderThumbnail(scene: Scene): Promise<string> {
  if (scene.elements.length === 0) return "";
  try {
    const { exportToBlob } = await import("@excalidraw/excalidraw");
    const blob = await exportToBlob({
      ...scene,
      appState: EXPORT_APP_STATE,
      getDimensions: (width: number, height: number) => {
        const scale = Math.min(
          THUMBNAIL_WIDTH / width,
          THUMBNAIL_HEIGHT / height,
          1,
        );
        return {
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          scale,
        };
      },
    });
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}
