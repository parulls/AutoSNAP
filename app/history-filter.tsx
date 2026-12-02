"use client";

import { rangeForPeriod, type HistoryRange, type Period } from "./history-period";
import type { ReactNode } from "react";
import type { HistoryFilters } from "./model";
import { PageSizeSelect } from "./pagination-bar";

type Props = {
  value: HistoryRange;
  onChange: (range: HistoryRange) => void;
  filters?: HistoryFilters;
  onFiltersChange?: (filters: HistoryFilters) => void;
  isAdmin?: boolean;
  showMode?: boolean;
  mode?: string;
  onModeChange?: (mode: string) => void;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  pageSizeBusy?: boolean;
  statusOptions?: Array<{ value: string; label: string }>;
  children?: ReactNode;
};

const statuses = [
  { value: "PASSED", label: "PASSED" },
  { value: "COMPLETED", label: "COMPLETED" },
  { value: "FAILED", label: "FAILED" },
  { value: "RUNNING", label: "RUNNING" },
  { value: "ERROR", label: "AUTOMATION / VALIDATION ERROR" },
  { value: "AUTOMATION_ERROR", label: "AUTOMATION_ERROR" },
  { value: "VALIDATION_ERROR", label: "VALIDATION_ERROR" },
  { value: "UNCONFIRMED", label: "Hasil belum terkonfirmasi" },
  { value: "CANCELLED", label: "CANCELLED" },
];

export default function HistoryFilter({
  value,
  onChange,
  filters = {},
  onFiltersChange,
  isAdmin = false,
  showMode = false,
  mode = "all",
  onModeChange,
  pageSize,
  onPageSizeChange,
  pageSizeBusy = false,
  statusOptions = statuses,
  children,
}: Props) {
  const setFilter = (patch: Partial<HistoryFilters>) => onFiltersChange?.({ ...filters, ...patch });
  return (
    <div className="history-filter" role="group" aria-label="Filter history">
      <label className="hf-period">
        <span>Periode</span>
        <select
          aria-label="Periode"
          value={value.period}
          onChange={(event) => {
            const period = event.target.value as Period;
            onChange(period === "custom" ? { ...value, period } : rangeForPeriod(period));
          }}
        >
          <option value="today">Hari ini</option>
          <option value="week">Minggu ini</option>
          <option value="month">Bulan ini</option>
          <option value="custom">Rentang khusus</option>
        </select>
      </label>
      {value.period === "custom" && (
        <>
          <label className="hf-date">
            <span>Dari tanggal</span>
            <input type="date" aria-label="Dari tanggal" value={value.from} max={value.to || undefined} onChange={(event) => onChange({ ...value, from: event.target.value })} />
          </label>
          <label className="hf-date">
            <span>Sampai tanggal</span>
            <input type="date" aria-label="Sampai tanggal" value={value.to} min={value.from || undefined} onChange={(event) => onChange({ ...value, to: event.target.value })} />
          </label>
        </>
      )}
      {showMode && onModeChange && (
        <label className="hf-mode">
          <span>Sumber</span>
          <select aria-label="Sumber pengujian" value={mode} onChange={(event) => onModeChange(event.target.value)}>
            <option value="all">Semua</option>
            <option value="dev_site">Dev Site Client</option>
            <option value="simulator">Client Simulator</option>
            <option value="api_workspace">API Workspace</option>
          </select>
        </label>
      )}
      <label className="hf-status">
        <span>Status</span>
        <select aria-label="Status history" value={filters.status ?? ""} onChange={(event) => setFilter({ status: event.target.value || undefined })}>
          <option value="">Semua status</option>
          {statusOptions.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
        </select>
      </label>
      {isAdmin && (
        <label className="hf-scope">
          <span>Cakupan</span>
          <select aria-label="Cakupan history" value={filters.scope ?? "all"} onChange={(event) => setFilter({ scope: event.target.value as "all" | "mine" })}>
            <option value="all">Semua pengguna</option>
            <option value="mine">Pengujian saya</option>
          </select>
        </label>
      )}
      {children}
      {typeof pageSize === "number" && onPageSizeChange && (
        <PageSizeSelect pageSize={pageSize} busy={pageSizeBusy} onPageSizeChange={onPageSizeChange} />
      )}
    </div>
  );
}
