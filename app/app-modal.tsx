"use client";

import { type ReactNode, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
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
  /** When true, backdrop/Escape call onClose only if not busy; parent can intercept via onClose. */
  confirmOnClose?: boolean;
};

export default function AppModal({ open, title, description, onClose, busy = false, size = "lg", footer, children, labelledBy = "app-modal-title", className = "" }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-backdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) onClose();
          }}
        >
          <motion.div
            className={`card edit-modal modal-${size} ${className}`.trim()}
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <ModalBackButton onClick={onClose} disabled={busy} />
              <div>
                <h2 id={labelledBy}>{title}</h2>
                {description && <p>{description}</p>}
              </div>
              <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={onClose}>
                <UiIcon name="close" size={18} />
              </button>
            </div>
            <div className="modal-body">{children}</div>
            {footer && <div className="modal-footer">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
