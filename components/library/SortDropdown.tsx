"use client";

import { useRef, useState } from "react";
import {
  IconChevronDown,
  IconArrowUp,
  IconArrowDown,
} from "@tabler/icons-react";
import { useDismiss } from "@/hooks/useDismiss";
import type { SortField, SortDirection } from "@/types/library";

interface Props {
  sortField: SortField;
  sortDirection: SortDirection;
  onSort: (field: SortField, dir: SortDirection) => void;
}

const SORT_OPTIONS: { field: SortField; label: string }[] = [
  { field: "updatedAt", label: "Updated" },
  { field: "createdAt", label: "Created" },
  { field: "lastOpenedAt", label: "Opened" },
  { field: "name", label: "Name" },
  { field: "diagramType", label: "Type" },
  { field: "elementCount", label: "Elements" },
];

const FIELD_LABELS: Record<SortField, string> = {
  updatedAt: "Updated",
  createdAt: "Created",
  lastOpenedAt: "Opened",
  name: "Name",
  diagramType: "Type",
  elementCount: "Elements",
};

export default function SortDropdown({
  sortField,
  sortDirection,
  onSort,
}: Props) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  function closeMenu() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  useDismiss(menuRef, open, closeMenu);

  function handleSelect(field: SortField) {
    if (field === sortField) {
      onSort(field, sortDirection === "asc" ? "desc" : "asc");
    } else {
      onSort(field, "desc");
    }
    closeMenu();
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        ref={triggerRef}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-border hover:border-placeholder text-muted hover:text-foreground text-sm transition-colors"
      >
        <span>{FIELD_LABELS[sortField]}</span>
        {sortDirection === "asc" ? (
          <IconArrowUp size={12} className="text-placeholder" />
        ) : (
          <IconArrowDown size={12} className="text-placeholder" />
        )}
        <IconChevronDown size={12} className="text-placeholder" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 z-50 w-44 inset-focus-outline bg-white border border-border-subtle rounded-lg shadow-xl overflow-hidden py-1">
          {SORT_OPTIONS.map(({ field, label }) => {
            const isActive = field === sortField;
            return (
              <button
                key={field}
                onClick={() => handleSelect(field)}
                className={`flex items-center justify-between w-full px-3 py-2 text-sm transition-colors text-left ${
                  isActive
                    ? "bg-surface text-foreground"
                    : "text-muted hover:bg-surface hover:text-foreground"
                }`}
              >
                <span>{label}</span>
                {isActive &&
                  (sortDirection === "asc" ? (
                    <IconArrowUp size={13} className="text-primary" />
                  ) : (
                    <IconArrowDown size={13} className="text-primary" />
                  ))}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
