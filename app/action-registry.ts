import type { UiIconName } from "./ui-icon";

export type ActionTone = "default" | "primary" | "danger" | "success";

export type IconAction =
  | "add"
  | "run"
  | "reset"
  | "refresh"
  | "clear"
  | "edit"
  | "delete"
  | "detail"
  | "search"
  | "link"
  | "unlink"
  | "close"
  | "download"
  | "export"
  | "import"
  | "config"
  | "preview"
  | "enable"
  | "disable"
  | "password"
  | "check"
  | "copy"
  | "show"
  | "hide";

export type ActionDefinition = {
  icon: UiIconName;
  label: string;
  tone: ActionTone;
};

/**
 * Single source of truth untuk seluruh semantic icon action di AutoSNAP Studio.
 * Mengubah ikon, warna semantik, atau label bawaan suatu aksi cukup dilakukan di sini.
 */
export const ACTION_REGISTRY: Record<IconAction, ActionDefinition> = {
  add: { icon: "plus", label: "Tambah", tone: "primary" },
  run: { icon: "play", label: "Jalankan", tone: "primary" },
  reset: { icon: "undo", label: "Reset ke nilai bawaan", tone: "default" },
  refresh: { icon: "refresh", label: "Refresh", tone: "default" },
  clear: { icon: "eraser", label: "Kosongkan", tone: "default" },
  edit: { icon: "edit", label: "Edit", tone: "default" },
  delete: { icon: "trash", label: "Hapus", tone: "danger" },
  detail: { icon: "detail", label: "Detail", tone: "default" },
  search: { icon: "search", label: "Cari", tone: "default" },
  link: { icon: "link", label: "Tautkan", tone: "default" },
  unlink: { icon: "unlink", label: "Lepas tautan", tone: "default" },
  close: { icon: "close", label: "Tutup", tone: "danger" },
  download: { icon: "download", label: "Download", tone: "default" },
  export: { icon: "download", label: "Ekspor", tone: "default" },
  import: { icon: "upload", label: "Impor", tone: "default" },
  config: { icon: "settings", label: "Konfigurasi", tone: "default" },
  preview: { icon: "pdf", label: "Preview PDF", tone: "default" },
  enable: { icon: "power", label: "Aktifkan", tone: "success" },
  disable: { icon: "ban", label: "Nonaktifkan", tone: "danger" },
  password: { icon: "key", label: "Ganti password", tone: "default" },
  copy: { icon: "copy", label: "Salin", tone: "default" },
  check: { icon: "check", label: "Tersalin", tone: "success" },
  show: { icon: "eye", label: "Tampil", tone: "default" },
  hide: { icon: "eyeOff", label: "Sembunyi", tone: "default" },
};
