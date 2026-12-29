"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  IconStar,
  IconStarFilled,
  IconTrash,
  IconCopy,
  IconDots,
} from "@tabler/icons-react";
import type { Diagram, Folder } from "@/types/library";
import DiagramCardContextMenu from "./DiagramCardContextMenu";
import { formatDate } from "@/lib/utils";

interface Props {
  diagram: Diagram;
  folders: Folder[];
  selected?: boolean;
  onStar: (starred: boolean) => void;
  onTrash: () => void;
  onDuplicate: () => void;
  onRename: (name: string) => void;
  onMove: (folderId: string | null) => void;
  onToggleSelect?: () => void;
}

export default function DiagramCard({
  diagram,
  folders,
  selected,
  onStar,
  onTrash,
  onDuplicate,
  onRename,
  onMove,
  onToggleSelect,
}: Props) {
  const router = useRouter();
  const hasMounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(diagram.name);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const { listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: diagram.id,
    data: { type: "diagram", diagramId: diagram.id },
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 50 : undefined,
  };

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }

  function handleMoreOptionsClick(e: React.MouseEvent<HTMLButtonElement>) {
    const { left, bottom } = e.currentTarget.getBoundingClientRect();
    setContextMenu({ x: left, y: bottom });
  }

  function handleOpen() {
    router.push(`/d/${diagram.id}`);
  }

  function handleNameClick(e: React.MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      onToggleSelect?.();
    } else {
      handleOpen();
    }
  }

  function handleRenameStart() {
    setIsRenaming(true);
    setRenameValue(diagram.name);
    setTimeout(() => renameInputRef.current?.focus(), 0);
  }

  function handleRenameCommit() {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== diagram.name) {
      onRename(trimmed);
    }
    setIsRenaming(false);
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") handleRenameCommit();
    if (e.key === "Escape") setIsRenaming(false);
  }

  const visibleTags = diagram.tags.slice(0, 2);

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        {...listeners}
        onContextMenu={handleContextMenu}
        className={`group relative bg-white rounded-lg border transition-colors cursor-pointer overflow-hidden flex flex-col ${
          selected
            ? "border-primary ring-1 ring-primary"
            : "border-border-subtle hover:border-placeholder"
        } ${isDragging ? "shadow-2xl" : ""}`}
      >
        <div className="h-36 bg-background flex items-center justify-center overflow-hidden shrink-0">
          {diagram.thumbnail ? (
            // biome-ignore lint/performance/noImgElement: thumbnails are data URLs, which next/image cannot optimize
            <img
              src={diagram.thumbnail}
              alt={diagram.name}
              className="w-full h-full object-contain p-2"
            />
          ) : (
            <span className="text-placeholder text-xs">No preview</span>
          )}
        </div>

        <div className="p-3 flex flex-col gap-1 flex-1">
          {isRenaming ? (
            <input
              ref={renameInputRef}
              aria-label="Diagram name"
              className="text-sm font-medium text-foreground bg-surface border border-border rounded px-1.5 py-0.5 outline-none w-full"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={handleRenameCommit}
              onKeyDown={handleRenameKeyDown}
            />
          ) : (
            <button
              type="button"
              onClick={handleNameClick}
              className="text-sm font-medium text-foreground truncate text-left cursor-pointer after:absolute after:inset-0"
            >
              {diagram.name}
            </button>
          )}
          <p className="text-xs text-subtle">
            {hasMounted ? formatDate(diagram.updatedAt) : ""}
          </p>
          <p className="text-xs text-placeholder capitalize">
            {diagram.diagramType}
          </p>

          {visibleTags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-0.5">
              {visibleTags.map((tag) => (
                <span
                  key={tag}
                  className="px-1.5 py-0.5 rounded-full bg-surface text-muted text-[10px] leading-tight"
                >
                  {tag}
                </span>
              ))}
              {diagram.tags.length > 2 && (
                <span className="px-1.5 py-0.5 rounded-full bg-surface text-placeholder text-[10px] leading-tight">
                  +{diagram.tags.length - 2}
                </span>
              )}
            </div>
          )}
        </div>

        <div
          className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 transition-opacity"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            className="p-1 rounded bg-white/90 shadow-sm text-subtle hover:text-[#F59E0B] transition-colors"
            onClick={() => onStar(!diagram.starred)}
            title={diagram.starred ? "Unstar" : "Star"}
          >
            {diagram.starred ? (
              <IconStarFilled size={14} className="text-[#F59E0B]" />
            ) : (
              <IconStar size={14} />
            )}
          </button>
          <button
            className="p-1 rounded bg-white/90 shadow-sm text-subtle hover:text-primary transition-colors"
            onClick={onDuplicate}
            title="Duplicate"
          >
            <IconCopy size={14} />
          </button>
          <button
            className="p-1 rounded bg-white/90 shadow-sm text-subtle hover:text-[#DC2626] transition-colors"
            onClick={onTrash}
            title="Move to trash"
          >
            <IconTrash size={14} />
          </button>
          <button
            className="sr-only group-has-focus-visible:not-sr-only group-has-focus-visible:p-1 rounded bg-white/90 shadow-sm text-subtle hover:text-foreground transition-colors"
            onClick={handleMoreOptionsClick}
            title="More options"
          >
            <IconDots size={14} />
          </button>
        </div>

        {onToggleSelect && (
          <div
            className={`absolute top-2 left-2 transition-opacity ${
              selected
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100"
            }`}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={!!selected}
              onChange={onToggleSelect}
              aria-label={`Select ${diagram.name}`}
              className="w-4 h-4 rounded accent-primary cursor-pointer"
            />
          </div>
        )}
      </div>

      {contextMenu && (
        <DiagramCardContextMenu
          diagram={diagram}
          folders={folders}
          position={contextMenu}
          onClose={() => setContextMenu(null)}
          onOpen={handleOpen}
          onRename={handleRenameStart}
          onDuplicate={onDuplicate}
          onStar={() => onStar(!diagram.starred)}
          onMove={onMove}
          onTrash={onTrash}
        />
      )}
    </>
  );
}
