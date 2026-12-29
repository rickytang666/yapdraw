"use client";

import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import {
  IconFolder,
  IconFolderOpen,
  IconChevronRight,
  IconChevronDown,
  IconDots,
} from "@tabler/icons-react";
import type { FolderNode } from "@/hooks/library/useFolders";
import type { FolderColor, SidebarSection } from "@/types/library";

const COLOR_CLASS: Record<FolderColor, string> = {
  slate: "text-slate-400",
  red: "text-red-400",
  orange: "text-orange-400",
  amber: "text-amber-400",
  green: "text-green-400",
  teal: "text-teal-400",
  blue: "text-blue-400",
  purple: "text-purple-400",
};

export interface MenuPosition {
  x: number;
  y: number;
}

interface Props {
  folder: FolderNode;
  activeSection: SidebarSection;
  overFolderId: string | null;
  onSection: (s: SidebarSection) => void;
  onOpenMenu: (folder: FolderNode, position: MenuPosition) => void;
}

export default function FolderTreeItem({
  folder,
  activeSection,
  overFolderId,
  onSection,
  onOpenMenu,
}: Props) {
  const [expanded, setExpanded] = useState(false);

  // droppable id must match LibraryView (`folder:` + id)
  const { setNodeRef } = useDroppable({ id: `folder:${folder.id}` });

  const isActive = activeSection === `folder:${folder.id}`;
  const isOver = overFolderId === folder.id;
  const hasChildren = folder.children.length > 0;
  const indentPx = folder.depth * 12;

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    onOpenMenu(folder, { x: e.clientX, y: e.clientY });
  }

  function handleMoreOptionsClick(e: React.MouseEvent<HTMLButtonElement>) {
    const { left, bottom } = e.currentTarget.getBoundingClientRect();
    onOpenMenu(folder, { x: left, y: bottom });
  }

  return (
    <div>
      <div
        ref={setNodeRef}
        onContextMenu={handleContextMenu}
        className={`group relative isolate flex items-center gap-2 py-2 text-[13px] cursor-pointer select-none transition-colors ${
          isOver
            ? "bg-primary/10 border-l-2 border-primary"
            : isActive
              ? "bg-surface text-foreground font-medium"
              : "text-subtle hover:bg-background hover:text-foreground"
        }`}
        style={{ paddingLeft: `${16 + indentPx}px`, paddingRight: "16px" }}
      >
        <span className="relative z-10 shrink-0 w-4 flex items-center justify-center">
          {hasChildren ? (
            <button
              onClick={() => setExpanded((v) => !v)}
              aria-label={`Subfolders of ${folder.name}`}
              aria-expanded={expanded}
              className="text-placeholder hover:text-subtle transition-colors"
            >
              {expanded ? (
                <IconChevronDown size={12} />
              ) : (
                <IconChevronRight size={12} />
              )}
            </button>
          ) : null}
        </span>

        {isActive || isOver ? (
          <IconFolderOpen
            size={16}
            className={`shrink-0 ${folder.color ? COLOR_CLASS[folder.color] : "text-foreground"}`}
          />
        ) : (
          <IconFolder
            size={16}
            className={`shrink-0 ${folder.color ? COLOR_CLASS[folder.color] : "text-placeholder"}`}
          />
        )}

        <button
          type="button"
          onClick={() => onSection(`folder:${folder.id}`)}
          className="flex-1 truncate leading-tight text-left cursor-pointer after:absolute after:inset-0"
        >
          {folder.name}
        </button>

        {folder.diagramCount > 0 && (
          <span className="ml-auto text-xs text-placeholder bg-surface px-1.5 py-0.5 rounded tabular-nums shrink-0">
            {folder.diagramCount}
          </span>
        )}

        <button
          type="button"
          onClick={handleMoreOptionsClick}
          className="sr-only group-has-focus-visible:not-sr-only group-has-focus-visible:relative shrink-0 text-placeholder hover:text-foreground"
          title="More options"
        >
          <IconDots size={14} />
        </button>
      </div>

      {hasChildren && expanded && (
        <div>
          {folder.children.map((child) => (
            <FolderTreeItem
              key={child.id}
              folder={child}
              activeSection={activeSection}
              overFolderId={overFolderId}
              onSection={onSection}
              onOpenMenu={onOpenMenu}
            />
          ))}
        </div>
      )}
    </div>
  );
}
