"use client";

import { useEffect, useId, useRef, useState } from "react";
import { IconFolder, IconX } from "@tabler/icons-react";
import Modal from "@/components/Modal";
import { FOLDER_COLORS, type FolderColor } from "@/types/library";

const COLOR_MAP: Record<
  FolderColor,
  { bg: string; ring: string; swatch: string }
> = {
  slate: {
    bg: "bg-slate-500/20",
    ring: "ring-slate-500",
    swatch: "bg-slate-500",
  },
  red: { bg: "bg-red-500/20", ring: "ring-red-500", swatch: "bg-red-500" },
  orange: {
    bg: "bg-orange-500/20",
    ring: "ring-orange-500",
    swatch: "bg-orange-500",
  },
  amber: {
    bg: "bg-amber-500/20",
    ring: "ring-amber-500",
    swatch: "bg-amber-500",
  },
  green: {
    bg: "bg-green-500/20",
    ring: "ring-green-500",
    swatch: "bg-green-500",
  },
  teal: { bg: "bg-teal-500/20", ring: "ring-teal-500", swatch: "bg-teal-500" },
  blue: { bg: "bg-blue-500/20", ring: "ring-blue-500", swatch: "bg-blue-500" },
  purple: {
    bg: "bg-purple-500/20",
    ring: "ring-purple-500",
    swatch: "bg-purple-500",
  },
};

interface Props {
  parentName?: string;
  onConfirm: (name: string, color: FolderColor | null) => void;
  onCancel: () => void;
}

export default function NewFolderModal({
  parentName,
  onConfirm,
  onCancel,
}: Props) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<FolderColor | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const colorId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    onConfirm(name.trim(), color);
  }

  const title = parentName ? `New Subfolder in "${parentName}"` : "New Folder";

  return (
    <Modal
      label={title}
      onClose={onCancel}
      shouldCloseOnOutsideClick
      className="bg-black/40 backdrop-blur-sm"
    >
      <div className="bg-white border border-border rounded-xl shadow-xl w-full max-w-sm mx-4">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-subtle">
          <h2 className="text-foreground font-semibold text-base">{title}</h2>
          <button
            onClick={onCancel}
            className="text-placeholder hover:text-foreground transition-colors"
            aria-label="Close"
          >
            <IconX size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 flex flex-col gap-5">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${color ? COLOR_MAP[color].bg : "bg-surface"}`}
            >
              <IconFolder
                size={20}
                className={color ? `text-${color}-500` : "text-placeholder"}
              />
            </div>
            <input
              ref={inputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Folder name"
              aria-label="Folder name"
              className="flex-1 bg-white border border-border focus:border-primary outline-none rounded-md px-3 py-2 text-foreground text-sm placeholder:text-placeholder transition-colors"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span id={colorId} className="text-muted text-sm">
              Color
            </span>
            <div
              role="group"
              aria-labelledby={colorId}
              className="flex gap-2 flex-wrap"
            >
              <button
                type="button"
                onClick={() => setColor(null)}
                aria-pressed={color === null}
                className={`w-6 h-6 rounded-full border-2 bg-surface transition-all ${
                  color === null
                    ? "border-foreground scale-110"
                    : "border-transparent hover:border-border"
                }`}
                title="No color"
              />
              {FOLDER_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-pressed={color === c}
                  className={`w-6 h-6 rounded-full transition-all ${COLOR_MAP[c].swatch} ${
                    color === c
                      ? "ring-2 ring-offset-2 ring-offset-white scale-110 " +
                        COLOR_MAP[c].ring
                      : "hover:scale-105"
                  }`}
                  title={c.charAt(0).toUpperCase() + c.slice(1)}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm text-muted hover:text-foreground transition-colors rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="px-4 py-2 text-sm font-medium bg-primary hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-md transition-colors"
            >
              Create Folder
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
