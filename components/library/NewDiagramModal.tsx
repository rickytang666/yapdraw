"use client";

import { useEffect, useId, useRef, useState } from "react";
import { IconX } from "@tabler/icons-react";
import Modal from "@/components/Modal";
import type { DiagramType } from "@/types/library";

const DIAGRAM_TYPES: {
  value: DiagramType;
  label: string;
  description: string;
}[] = [
  {
    value: "freeform",
    label: "Freeform",
    description: "Any diagram — architecture, org charts, mind maps",
  },
  {
    value: "system-architecture",
    label: "System Architecture",
    description: "Microservices, APIs, databases, and infrastructure",
  },
  {
    value: "operations-flowchart",
    label: "Operations Flowchart",
    description: "Business processes, approvals, and decision trees",
  },
];

interface Props {
  onConfirm: (name: string, diagramType: DiagramType) => void;
  onCancel: () => void;
}

export default function NewDiagramModal({ onConfirm, onCancel }: Props) {
  const [name, setName] = useState("");
  const [diagramType, setDiagramType] = useState<DiagramType>("freeform");
  const inputRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const typeId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onConfirm(name.trim() || "Untitled Diagram", diagramType);
  }

  return (
    <Modal
      label="New Diagram"
      onClose={onCancel}
      shouldCloseOnOutsideClick
      className="bg-black/40 backdrop-blur-sm"
    >
      <div className="bg-white border border-border-subtle rounded-xl shadow-2xl w-full max-w-md mx-4">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-subtle">
          <h2 className="text-foreground font-semibold text-base">
            New Diagram
          </h2>
          <button
            onClick={onCancel}
            className="text-subtle hover:text-foreground transition-colors"
            aria-label="Close"
          >
            <IconX size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={nameId} className="text-muted text-sm">
              Name
            </label>
            <input
              id={nameId}
              ref={inputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Untitled Diagram"
              className="bg-background border border-border focus:border-primary outline-none rounded-md px-3 py-2 text-foreground text-sm placeholder-placeholder transition-colors"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span id={typeId} className="text-muted text-sm">
              Type
            </span>
            <div
              role="group"
              aria-labelledby={typeId}
              className="grid grid-cols-1 gap-2"
            >
              {DIAGRAM_TYPES.map((type) => (
                <button
                  key={type.value}
                  type="button"
                  onClick={() => setDiagramType(type.value)}
                  aria-pressed={diagramType === type.value}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-md border text-left transition-colors ${
                    diagramType === type.value
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border-subtle bg-background text-muted hover:border-placeholder"
                  }`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium">{type.label}</span>
                    <span className="text-xs text-placeholder">
                      {type.description}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm text-subtle hover:text-foreground transition-colors rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium bg-primary hover:bg-primary-hover text-white rounded-md transition-colors"
            >
              Create Diagram
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
