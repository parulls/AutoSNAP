"use client";

import type { LucideIcon, LucideProps } from "lucide-react";
import {
  Ban,
  Braces,
  Database,
  Eye,
  EyeOff,
  FileType2,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MessageSquareCode,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Download,
  Save,
  Users,
  X,
  ChevronDown,
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock3,
  Copy,
  KeyRound,
  Network,
} from "lucide-react";

const icons = {
  data: Database,
  testing: Play,
  users: Users,
  logout: LogOut,
  shield: ShieldCheck,
  arrow: ArrowRight,
  back: ArrowLeft,
  close: X,
  eye: Eye,
  eyeOff: EyeOff,
  dashboard: LayoutDashboard,
  simulator: MessageSquareCode,
  menu: Menu,
  refresh: RefreshCw,
  chevronDown: ChevronDown,
  plus: Plus,
  edit: Pencil,
  trash: Trash2,
  detail: Eye,
  search: Search,
  link: Link2,
  download: Download,
  save: Save,
  pdf: FileType2,
  power: Power,
  ban: Ban,
  workspace: Braces,
  alert: CircleAlert,
  check: CircleCheck,
  pending: CircleDashed,
  clock: Clock3,
  copy: Copy,
  network: Network,
  key: KeyRound,
} as const satisfies Record<string, LucideIcon>;

export type UiIconName = keyof typeof icons;

/** Lucide Line (Streamline) — satu keluarga ikon untuk seluruh AutoSNAP. */
export default function UiIcon({ name, size = 16, strokeWidth = 1.75, ...props }: LucideProps & { name: UiIconName }) {
  const Icon = icons[name];
  return <Icon size={size} strokeWidth={strokeWidth} absoluteStrokeWidth aria-hidden="true" focusable="false" className="shrink-0" {...props} />;
}
