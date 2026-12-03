import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "text";
  size?: "sm" | "md";
  busy?: boolean;
};

export default function Button({ variant = "primary", size = "md", busy = false, type = "button", disabled, children, className = "", ...rest }: Props) {
  const classes = [
    `${variant}-button`,
    "action-button",
    size === "sm" ? "button-sm" : "",
    className,
  ].filter(Boolean).join(" ");

  return (
    <button {...rest} type={type} disabled={busy || disabled} aria-busy={busy || undefined} className={classes}>
      <span className="action-label">{children}</span>
      {busy && <span className="button-spinner" aria-hidden="true" />}
    </button>
  );
}
