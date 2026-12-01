"use client";

import { useCallback, useState } from "react";
import type { Api, HistoryFilters, Run, State } from "./model";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { operatorLabel, useHistory } from "./use-history";
import { can } from "./privileges";
import { clientSimulatorHistoryLabel } from "./client-simulator-name";
import IconButton from "./icon-button";
import { HistoryPager } from "./testing-shared";
import { moduleForRun, type WorkspaceFocus } from "./workspace-focus";
import ModalBackButton from "./modal-back";
import UiIcon from "./ui-icon";

type Target =
  | "Dev Site Client"
  | "Client Simulator"
  | "API Workspace"
  | "Master Data"
  | "User Management";

type MetricCard = {
  label: string;
  value: number;
  target?: Target;
  status?: string;
  filterStatus?: string;
};

function statusClass(status: string) {
  const key = status.toLowerCase();
  if (key === "passed") return "passed";
  if (key === "failed") return "failed";
  if (key === "completed") return "completed";
  if (key === "automation_error" || key === "validation_error") return "automation_error";
  if (key === "cancelled") return "cancelled";
  if (key === "running") return "running";
  return key;
}

export default function Dashboard({
  state,
  api,
  openModule,
  reload,
}: {
  state: State;
  api: Api;
  openModule: (focus: WorkspaceFocus) => void;
  reload?: () => Promise<void>;
}) {
  const isAdmin = can(state.user, "history", "view_all");
  const [range, setRange] = useState(() => rangeForPeriod("today"));
  const [offset, setOffset] = useState(0);
  const [mode, setMode] = useState("all");
  const [filters, setFilters] = useState<HistoryFilters>({ scope: isAdmin ? "all" : "mine" });
  const [refreshing, setRefreshing] = useState(false);
  const [detail, setDetail] = useState<Run | null>(null);

  const history = useHistory(api, range, mode, "", offset, 15, state.runs, filters);

  const recent = history.runs;
  const { dev, simulator, workspace = 0, passed, failed, errors, completed = 0, cancelled = 0, running = 0 } = history.summary;

  async function refreshDashboard() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await reload?.();
      history.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  const contextOf = (run: (typeof recent)[number]) =>
    run.request &&
    typeof run.request === "object" &&
    !Array.isArray(run.request) &&
    "context" in run.request &&
    run.request.context &&
    typeof run.request.context === "object" &&
    !Array.isArray(run.request.context)
      ? (run.request.context as Record<string, unknown>)
      : {};

  const cards: MetricCard[] = [
    { label: "Dev Site diuji", value: dev, target: "Dev Site Client" },
    { label: "Simulator diuji", value: simulator, target: "Client Simulator" },
    ...(can(state.user, "api_workspace") ? [{ label: "API Workspace", value: workspace, target: "API Workspace" as const }] : []),
    { label: "PASSED", value: passed, status: "passed", filterStatus: "PASSED" },
    { label: "FAILED", value: failed, status: "failed", filterStatus: "FAILED" },
    { label: "COMPLETED", value: completed, status: "completed", filterStatus: "COMPLETED" },
    { label: "AUTOMATION / VALIDATION ERROR", value: errors, status: "automation_error", filterStatus: "ERROR" },
    { label: "CANCELLED", value: cancelled, status: "cancelled", filterStatus: "CANCELLED" },
    { label: "RUNNING", value: running, status: "running", filterStatus: "RUNNING" },
  ];

  const carry = useCallback((page: Target, run?: Run): WorkspaceFocus => ({
    token: Date.now(),
    page: page as WorkspaceFocus["page"],
    range,
    filters: run ? { ...filters, status: run.status } : filters,
    runId: run?.id,
  }), [filters, range]);

  function applyStatusFilter(status: string) {
    setOffset(0);
    setFilters((current) => ({
      ...current,
      status: current.status === status ? undefined : status,
    }));
  }

  const scopeLabel = isAdmin
    ? filters.scope === "mine"
      ? "pengujian Anda"
      : "seluruh pengguna AutoSNAP"
    : "pengujian milik akun Anda";

  return (
    <div className="dashboard-page">
      <div className="dashboard-toolbar">
        <HistoryFilter
          value={range}
          onChange={(value) => {
            setRange(value);
            setOffset(0);
          }}
          filters={filters}
          onFiltersChange={(next) => {
            setFilters(next);
            setOffset(0);
          }}
          isAdmin={isAdmin}
          showMode
          mode={mode}
          onModeChange={(next) => {
            setMode(next);
            setOffset(0);
          }}
        />

        <IconButton
          action="refresh"
          disabled={refreshing || history.loading}
          onClick={() => void refreshDashboard()}
          title={refreshing ? "Memperbarui…" : "Refresh"}
          aria-label={refreshing ? "Memperbarui" : "Refresh"}
        />
      </div>

      {history.error && (
        <p role="alert" className="field-error">
          {history.error}
        </p>
      )}

      <section className="dashboard-grid">
        {cards.map((card) => {
          const active = card.filterStatus != null && filters.status === card.filterStatus;
          const content = (
            <>
              <span className={card.status ? `metric-label ${statusClass(card.status)}` : undefined}>{card.label}</span>
              <strong>{card.value}</strong>
            </>
          );

          return (
            <button
              key={card.label}
              type="button"
              className={`card metric-card${active ? " is-active" : ""}`}
              aria-pressed={card.filterStatus ? active : undefined}
              title={card.target ? `Buka ${card.target} dengan tanggal dan status ini` : `Filter status ${card.filterStatus}`}
              onClick={() => {
                if (card.target && card.target !== "Master Data" && card.target !== "User Management") openModule(carry(card.target));
                else if (card.filterStatus) applyStatusFilter(card.filterStatus);
              }}
            >
              {content}
            </button>
          );
        })}
      </section>

      {isAdmin && filters.scope !== "mine" && history.byOperator.length > 0 && (
        <section className="card dashboard-history">
          <div className="section-header">
            <div>
              <h2>Ringkasan per Pengguna</h2>
              <p>Jumlah pengujian pada filter dan periode terpilih.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="operator-summary">
              <thead>
                <tr>
                  <th>PENGGUNA</th>
                  <th>ROLE</th>
                  <th>TOTAL</th>
                  <th>DEV SITE</th>
                  <th>SIMULATOR</th>
                  <th>WORKSPACE</th>
                  <th>PASSED</th>
                  <th>FAILED</th>
                  <th>COMPLETED</th>
                  <th>ERROR</th>
                  <th>CANCELLED</th>
                  <th>RUNNING</th>
                </tr>
              </thead>
              <tbody>
                {history.byOperator.map((row) => (
                  <tr key={row.operator_id ?? row.username}>
                    <td>{row.name}{row.username && row.username !== "-" ? ` (@${row.username})` : ""}</td>
                    <td>{row.roleName || (row.role === "admin" ? "Admin" : row.role === "petugas" ? "Petugas" : row.role)}</td>
                    <td>{row.total}</td>
                    <td>{row.dev ?? 0}</td>
                    <td>{row.simulator ?? 0}</td>
                    <td>{row.workspace ?? 0}</td>
                    <td>{row.passed}</td>
                    <td>{row.failed}</td>
                    <td>{row.completed}</td>
                    <td>{row.errors ?? 0}</td>
                    <td>{row.cancelled ?? 0}</td>
                    <td>{row.running ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card dashboard-history">
        <div className="section-header">
          <div>
            <h2>History Testing</h2>
            <p>
              {history.total} {scopeLabel} pada periode terpilih.
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>WAKTU</th>
                {isAdmin && <th>PELAKSANA</th>}
                <th>SERVICE</th>
                <th>DEV SITE / PENYEDIA</th>
                <th>JENIS</th>
                <th>STATUS</th>
                <th>AKSI</th>
              </tr>
            </thead>

            <tbody>
              {recent.map((run) => {
                const context = contextOf(run);
                const request = run.request && typeof run.request === "object" && !Array.isArray(run.request) ? run.request as Record<string, unknown> : {};
                const named = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) && "name" in value ? String((value as { name?: unknown }).name ?? "") : "";
                const actor = operatorLabel(run);
                const kindLabel = run.mode === "api_workspace" ? "API Workspace" : run.mode === "client_sim" ? clientSimulatorHistoryLabel({ scenarioName: request.scenarioName, testType: request.testType ?? context.testType }) : run.mode === "mock" ? "Mock" : "Dev Site";
                return (
                  <tr key={run.id}>
                    <td>
                      {new Date(run.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}
                    </td>
                    {isAdmin && <td>{actor.text}</td>}
                    <td>{String(context.service || named(request.service) || "—")}{run.mode === "api_workspace" && typeof context.scenarioName === "string" && <span className="cell-caption">{context.scenarioName}</span>}</td>
                    <td>{String(context.environment || named(request.provider) || "—")}</td>
                    <td>{kindLabel}</td>
                    <td>
                      <span className={`status-badge ${statusClass(run.status)}`}>
                        {run.status}
                      </span>
                    </td>
                    <td>
                      <div className="inline-actions">
                        <IconButton action="detail" label={`Detail ${String(context.service || run.notes || "pengujian")}`} onClick={() => setDetail(run)} />
                        <IconButton action="link" label="Buka di modul" onClick={() => openModule(carry(moduleForRun(run.mode), run))} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {!recent.length && (
            <p className="empty-note">
              {history.loading ? "Memuat history…" : "Belum ada pengujian pada periode ini."}
            </p>
          )}
        </div>

        <HistoryPager offset={offset} pageSize={15} total={history.total} loading={history.loading || refreshing} onOffset={setOffset} />
      </section>
      {running > 0 && <p className="helper">Ada pengujian yang masih berjalan. Angka di halaman ini diperbarui sendiri setiap beberapa detik.</p>}
      {detail && <RunDetail run={detail} onClose={() => setDetail(null)} onOpen={() => { const next = carry(moduleForRun(detail.mode), detail); setDetail(null); openModule(next); }} />}
    </div>
  );
}

function pretty(value: unknown) {
  if (value == null || value === "") return "Tidak ada data.";
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function RunDetail({ run, onClose, onOpen }: { run: Run; onClose: () => void; onOpen: () => void }) {
  const request = run.request && typeof run.request === "object" && !Array.isArray(run.request) ? run.request as Record<string, unknown> : {};
  const context = request.context && typeof request.context === "object" && !Array.isArray(request.context) ? request.context as Record<string, unknown> : {};
  const evidence = run.mode === "api_workspace"
    ? "Bukti API Workspace adalah request dan response di bawah. PDF portal ASPI tidak dibuat untuk modul ini."
    : "PDF resmi ASPI dibuka dari modul asal pengujian ini.";
  return <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="card edit-modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="dashboard-run-title" onClick={event => event.stopPropagation()}>
      <div className="modal-header">
        <ModalBackButton onClick={onClose} />
        <div><h2 id="dashboard-run-title">Detail pengujian</h2><p>{String(context.service || run.notes || run.id)}</p></div>
        <button type="button" className="close-button" aria-label="Tutup" onClick={onClose}><UiIcon name="close" /></button>
      </div>
      <div className="modal-body account-insight">
        <dl className="detail-summary">
          <dt>Waktu</dt><dd>{new Date(run.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</dd>
          <dt>Status</dt><dd>{run.status}</dd>
          <dt>HTTP</dt><dd>{run.http_status ?? "—"}</dd>
          <dt>Modul</dt><dd>{moduleForRun(run.mode)}</dd>
        </dl>
        <p className="helper">{evidence}</p>
        <h3>Request</h3>
        <pre className="snippet-code">{pretty(run.request)}</pre>
        <h3>Response</h3>
        <pre className="snippet-code">{pretty(run.response)}</pre>
      </div>
      <div className="modal-footer">
        <button type="button" className="secondary-button" onClick={onOpen}>Buka di modul</button>
        <button type="button" className="primary-button" onClick={onClose}>Tutup</button>
      </div>
    </div>
  </div>;
}
