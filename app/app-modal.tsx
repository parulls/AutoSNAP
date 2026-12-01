"use client";

import { type ReactNode, useId } from "react";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";

type Props = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  busy?: boolean;
  size?: "md" | "lg" | "xl";
  footer?: ReactNode;
  children: ReactNode;
  labelledBy?: string;
  className?: string;
  layer?: "base" | "nested";
  /** When true, backdrop/Escape call onClose only if not busy; parent can intercept via onClose. */
  confirmOnClose?: boolean;
};

export default function AppModal({ open, title, description, onClose, busy = false, size = "lg", footer, children, labelledBy, className = "", layer = "base" }: Props) {
  const generatedId = useId();
  const titleId = labelledBy ?? generatedId;
  if (!open) return null;
  return (
    <div
      className={layer === "nested" ? "modal-backdrop nested" : "modal-backdrop"}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className={`card edit-modal modal-${size} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <ModalBackButton onClick={onClose} disabled={busy} />
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={onClose}>
            <UiIcon name="close" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
