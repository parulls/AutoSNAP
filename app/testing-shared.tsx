"use client";

import type { ReactNode } from "react";
import type { Run } from "./model";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import PaginationBar from "./pagination-bar";

export const object = (entry: unknown): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry);

export type EvidenceChoice = { activityId: string; service: string; fileName: string; pdfReady: boolean; rowKey?: string };

export function reprocessOf(run: Run) {
  const r = object(run.request) && object(run.request.reprocess) ? run.request.reprocess : {};
  return {
    retryEvidence: r.retryEvidence === true,
    resumeTesting: r.resumeTesting === true,
    requireMutatingConfirm: r.requireMutatingConfirm === true,
  };
}

export function pdfCountsOf(run: Run) {
  const counts = object(run.request) && object(run.request.pdfCounts) ? run.request.pdfCounts : {};
  return { ready: Number(counts.ready ?? 0), required: Number(counts.required ?? 0) };
}

export function ResultSummary({
  latest,
  notice,
  actions,
}: {
  latest: Run | null | undefined;
  notice?: ReactNode;
  actions?: ReactNode;
}) {
  if (!latest) return <section className="card response-card">
    <h2>Hasil Testing</h2>
    <div className="workspace-empty"><UiIcon name="workspace" size={26} /><span>Jalankan pengujian untuk melihat respons dan bukti ASPI.</span></div>
  </section>;
  const pdf = pdfCountsOf(latest);
  return (
    <section className="card response-card" aria-live="polite">
      <div className="section-header">
        <div>
          <h2>Hasil Testing</h2>
          <p>{new Date(latest.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</p>
        </div>
        {latest && <span className={`status-badge ${latest.status.toLowerCase()}`}>{latest.status}</span>}
      </div>
      <div className="response-summary">
        <div><span>HTTP Status</span><strong>{latest?.http_status ?? "—"}</strong></div>
        <div><span>SNAP Code</span><strong>{latest?.response_code ?? "—"}</strong></div>
        <div><span>PDF ASPI</span><strong>{`${pdf.ready}/${pdf.required || "—"}`}</strong></div>
      </div>
      {notice}
      <pre className="response-code">{JSON.stringify(latest.response ?? null, null, 2)}</pre>
      {actions}
    </section>
  );
}

export function HistoryToolbar({
  query,
  onQuery,
  placeholder,
}: {
  query: string;
  onQuery: (value: string) => void;
  /** @deprecated page size lives in HistoryFilter row */
  pageSize?: number;
  onPageSize?: (size: number) => void;
  loading?: boolean;
  placeholder: string;
}) {
  return (
    <div className="history-toolbar">
      <label className="search-box">
        <input aria-label="Cari history" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={placeholder} />
      </label>
    </div>
  );
}

export function HistoryPager({
  offset,
  pageSize,
  total,
  loading,
  onOffset,
}: {
  offset: number;
  pageSize: number;
  total: number;
  loading?: boolean;
  onOffset: (offset: number) => void;
}) {
  return (
    <PaginationBar
      page={Math.floor(offset / pageSize) + 1}
      pageSize={pageSize}
      total={total}
      busy={loading}
      onPageChange={(page) => onOffset((page - 1) * pageSize)}
    />
  );
}

export function EvidenceActionButtons({
  onDetail,
  onPreview,
  onDownload,
  previewDisabled,
  downloadDisabled,
}: {
  onDetail?: () => void;
  onPreview?: () => void;
  onDownload?: () => void;
  previewDisabled?: boolean;
  downloadDisabled?: boolean;
}) {
  return (
    <div className="inline-actions">
      {onDetail && <IconButton action="detail" onClick={onDetail} />}
      {onPreview && <IconButton action="preview" disabled={previewDisabled} onClick={onPreview} />}
      {onDownload && <IconButton action="download" disabled={downloadDisabled} onClick={onDownload} />}
    </div>
  );
}
