"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

type Props = {
  page: number;
  pageSize: number;
  total: number;
  busy?: boolean;
  onPageChange: (page: number) => void;
};

function pageWindow(current: number, pages: number) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = new Set<number>([1, pages, current, current - 1, current + 1, current - 2, current + 2]);
  const list = [...set].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out: Array<number | "gap"> = [];
  for (let i = 0; i < list.length; i++) {
    if (i > 0 && list[i] - list[i - 1] > 1) out.push("gap");
    out.push(list[i]);
  }
  return out;
}

/** Bottom navigation only - page size belongs in the table toolbar / filter row. */
export default function PaginationBar({ page, pageSize, total, busy = false, onPageChange }: Props) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const current = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  const window = pageWindow(current, pages);
  return (
    <div className="pagination-bar" role="navigation" aria-label="Navigasi halaman">
      <span className="pagination-meta">{total ? `${from}-${to} dari ${total}` : "0 data"}</span>
      <div className="pagination-controls">
        <button
          type="button"
          className="secondary-button pagination-nav"
          disabled={busy || current <= 1}
          onClick={() => onPageChange(current - 1)}
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft size={16} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
        </button>
        {window.map((item, index) =>
          item === "gap"
            ? <span key={`gap-${index}`} className="pagination-gap" aria-hidden="true">…</span>
            : <button
              key={item}
              type="button"
              className={`pagination-num${item === current ? " active" : ""}`}
              disabled={busy || item === current}
              aria-label={`Halaman ${item}`}
              aria-current={item === current ? "page" : undefined}
              onClick={() => onPageChange(item)}
            >{item}</button>,
        )}
        <button
          type="button"
          className="secondary-button pagination-nav"
          disabled={busy || current >= pages}
          onClick={() => onPageChange(current + 1)}
          aria-label="Halaman berikutnya"
        >
          <ChevronRight size={16} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function PageSizeSelect({ pageSize, busy = false, onPageSizeChange }: { pageSize: number; busy?: boolean; onPageSizeChange: (size: number) => void }) {
  return (
    <label className="pagination-size form-field">
      <span>Per halaman</span>
      <select aria-label="Jumlah per halaman" disabled={busy} value={pageSize} onChange={(e) => onPageSizeChange(Number(e.target.value))}>
        {[10, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  );
}
