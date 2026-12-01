"use client";

import UiIcon from "./ui-icon";

/** Returns to the modal, form, or module underneath. Closes only this layer. */
export default function ModalBackButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="modal-back" onClick={onClick} disabled={disabled}>
      <UiIcon name="back" size={16} />
    </button>
  );
}
