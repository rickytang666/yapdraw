"use client";

import { useLayoutEffect, useRef } from "react";

interface Props {
  label: string;
  onClose: () => void;
  shouldCloseOnOutsideClick?: boolean;
  className?: string;
  children: React.ReactNode;
}

export default function Modal({
  label,
  onClose,
  shouldCloseOnOutsideClick = false,
  className = "bg-transparent",
  children,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // Escape closes the dialog natively, so page shortcuts must not act on it too
    function stopEscape(e: KeyboardEvent) {
      if (e.key === "Escape") e.stopPropagation();
    }

    dialog?.showModal();
    window.addEventListener("keydown", stopEscape, true);
    return () => {
      window.removeEventListener("keydown", stopEscape, true);
      // removing an open dialog without close() loses the focus it should give back
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={`fixed inset-0 m-0 w-full h-full max-w-none max-h-none flex items-center justify-center backdrop:bg-transparent ${className}`}
    >
      {shouldCloseOnOutsideClick && (
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10"
          onClick={onClose}
        />
      )}
      {children}
    </dialog>
  );
}
