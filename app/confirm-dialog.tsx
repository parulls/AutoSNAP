"use client";

import { useId } from "react";
import ModalBackButton from "./modal-back";
import UiIcon from "./ui-icon";

type Props = {
  title: string;
  subject?: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/** Same confirmation layer used before a delete or another privileged change. */
export default function ConfirmDialog({ title, subject, message, confirmLabel = "Konfirmasi", busy = false, onCancel, onConfirm }: Props) {
  const titleId = useId();
  return (
    <div className="modal-backdrop confirm" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <ModalBackButton onClick={onCancel} disabled={busy} />
          <div><h2 id={titleId}>{title}</h2>{subject && <p>{subject}</p>}</div>
          <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={onCancel}><UiIcon name="close" /></button>
        </div>
        <div className="modal-body"><p>{message}</p></div>
        <div className="modal-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
          <button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>{busy ? "Memproses..." : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
