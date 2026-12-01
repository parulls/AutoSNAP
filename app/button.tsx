import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "text";
  busy?: boolean;
};

export default function Button({ variant = "primary", busy = false, type = "button", disabled, children, className = "", ...rest }: Props) {
  return <button {...rest} type={type} disabled={busy || disabled} aria-busy={busy || undefined}
    className={`${variant}-button action-button ${className}`.trim()}>
    <span className="action-label">{children}</span>
    {busy && <span className="button-spinner" aria-hidden="true" />}
  </button>;
}
