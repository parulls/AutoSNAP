"use client";

import UiIcon from "./ui-icon";
import { useEffect, useRef } from "react";

const modalSelector = '[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]';
const focusable = 'button:enabled,input:enabled:not([type="hidden"]),textarea:enabled,select:enabled,a[href],summary,[tabindex]:not([tabindex="-1"])';

function frontDialog() {
  const layers = Array.from(document.querySelectorAll<HTMLElement>(modalSelector))
    .filter(node => node.getClientRects().length);
  const elevation = (node: HTMLElement) => Number(getComputedStyle(node.closest(".modal-backdrop") ?? node).zIndex) || 0;
  return layers.sort((a, b) => elevation(a) - elevation(b)).at(-1);
}

/** Returns to the modal, form, or module underneath. Closes only this layer. */
export default function ModalBackButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = back.current;
    const dialog = button?.closest<HTMLElement>(modalSelector);
    if (!button || !dialog || dialog instanceof HTMLDialogElement) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusable))
      .filter(node => node.tabIndex >= 0 && node.getClientRects().length && !node.closest("[inert]"));
    const isFront = () => !document.querySelector("dialog:modal") && frontDialog() === dialog;
    const frame = requestAnimationFrame(() => {
      if (isFront() && !dialog.contains(document.activeElement)) (controls()[0] ?? dialog).focus();
    });
    function handleKey(event: KeyboardEvent) {
      if ((event.key !== "Escape" && event.key !== "Tab") || !isFront()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        button?.click();
        return;
      }
      const items = controls();
      const first = items[0], last = items.at(-1);
      const outside = !dialog?.contains(document.activeElement);
      if (outside || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    window.addEventListener("keydown", handleKey, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKey, true);
      if (trigger?.isConnected && !dialog.contains(trigger) && (!frontDialog() || frontDialog()?.contains(trigger))) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <button ref={back} type="button" className="modal-back" aria-label="Kembali" title="Kembali" onClick={onClick} disabled={disabled}>
      <UiIcon name="back" size={16} />
    </button>
  );
}
