"use client";

import { IconFolder, IconFolderOpen } from "@tabler/icons-react";
import type { Folder } from "@/types/library";

interface Props {
  folders: Folder[];
  currentFolderId: string | null;
  onSelect: (folderId: string | null) => void;
}

export default function FolderPicker({
  folders,
  currentFolderId,
  onSelect,
}: Props) {
  const sorted = [...folders].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="w-56 inset-focus-outline bg-white border border-border-subtle rounded-lg shadow-xl overflow-hidden">
      <div className="py-1 max-h-60 overflow-y-auto">
        <button
          className={`flex items-center gap-2 w-full px-3 py-2 text-sm transition-colors text-left ${
            currentFolderId === null
              ? "bg-surface text-foreground"
              : "text-muted hover:bg-surface hover:text-foreground"
          }`}
          onClick={() => onSelect(null)}
        >
          <IconFolderOpen size={15} className="text-placeholder shrink-0" />
          <span>Root (no folder)</span>
        </button>

        {sorted.map((folder) => (
          <button
            key={folder.id}
            className={`flex items-center gap-2 w-full px-3 py-2 text-sm transition-colors text-left ${
              currentFolderId === folder.id
                ? "bg-surface text-foreground"
                : "text-muted hover:bg-surface hover:text-foreground"
            }`}
            onClick={() => onSelect(folder.id)}
          >
            <IconFolder size={15} className="text-placeholder shrink-0" />
            <span className="truncate">{folder.name}</span>
          </button>
        ))}

        {folders.length === 0 && (
          <p className="px-3 py-2 text-xs text-subtle">
            No folders created yet.
          </p>
        )}
      </div>
    </div>
  );
}
