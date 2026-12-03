"use client";

import type { ButtonHTMLAttributes } from "react";
import { ACTION_REGISTRY, type ActionTone, type IconAction } from "./action-registry";
import UiIcon from "./ui-icon";

export type { ActionTone, IconAction };

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  action: IconAction;
  label?: string;
  tone?: ActionTone;
  size?: "sm" | "md";
  busy?: boolean;
  showLabel?: boolean;
};

export default function IconButton({
  action,
  label,
  tone,
  size = "md",
  busy = false,
  showLabel = false,
  type = "button",
  disabled,
  className = "",
  title,
  "aria-label": ariaLabel,
  ...rest
}: Props) {
  const spec = ACTION_REGISTRY[action];
  const resolvedTone = tone ?? spec.tone;
  const text = label ?? spec.label;
  const iconSize = size === "sm" ? 15 : 16;
  const classes = [
    "icon-button",
    `icon-action-${action}`,
    resolvedTone !== "default" ? resolvedTone : "",
    size === "sm" ? "icon-button-sm" : "",
    showLabel ? "with-label" : "",
    className,
  ].filter(Boolean).join(" ");

  return (
    <button
      {...rest}
      type={type}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      className={classes}
      title={title ?? text}
      aria-label={ariaLabel ?? text}
    >
      <span className="icon-button-glyph">
        <UiIcon name={spec.icon} size={iconSize} />
        {showLabel && <span>{text}</span>}
      </span>
      {busy && <span className="button-spinner" aria-hidden="true" />}
    </button>
  );
}
