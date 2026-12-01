"use client";

import type { ButtonHTMLAttributes } from "react";
import UiIcon from "./ui-icon";

export type IconAction =
  | "add"
  | "edit"
  | "delete"
  | "refresh"
  | "detail"
  | "search"
  | "link"
  | "close"
  | "download"
  | "preview"
  | "enable"
  | "disable"
  | "password"
  | "check"
  | "copy";

const labels: Record<IconAction, string> = {
  add: "Tambah",
  edit: "Edit",
  delete: "Hapus",
  refresh: "Refresh",
  detail: "Detail",
  search: "Cari",
  link: "Tautkan",
  close: "Tutup",
  download: "Download",
  preview: "Preview PDF",
  enable: "Aktifkan",
  disable: "Nonaktifkan",
  password: "Ganti password",
  copy: "Salin",
  check: "Tersalin",
};

const icons: Record<IconAction, Parameters<typeof UiIcon>[0]["name"]> = {
  add: "plus",
  edit: "edit",
  delete: "trash",
  refresh: "refresh",
  detail: "detail",
  search: "search",
  link: "link",
  close: "close",
  download: "download",
  preview: "pdf",
  enable: "power",
  disable: "ban",
  password: "key",
  copy: "copy",
  check: "check",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  action: IconAction;
  label?: string;
  tone?: "default" | "primary" | "danger" | "success";
  showLabel?: boolean;
};

export default function IconButton({ action, label, tone = "default", showLabel = false, className = "", title, "aria-label": ariaLabel, ...rest }: Props) {
  const text = label ?? labels[action];
  const toneClass =
    tone === "primary" ? "icon-button primary" :
    tone === "danger" ? "icon-button danger" :
    tone === "success" ? "icon-button success" :
    "icon-button";
  return (
    <button
      type="button"
      className={`${toneClass}${showLabel ? " with-label" : ""} inline-flex items-center justify-center ${className}`.trim()}
      title={title ?? text}
      aria-label={ariaLabel ?? text}
      {...rest}
    >
      <UiIcon name={icons[action]} size={16} />
      {showLabel && <span>{text}</span>}
    </button>
  );
}
