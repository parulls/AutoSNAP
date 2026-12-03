"use client";

import { ApiError } from "./api-client";
import { navigateTabs } from "./tabs";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Api, HistoryFilters, Run, State } from "./model";
import { can } from "./privileges";
import { operatorLabel, useHistory } from "./use-history";
import Button from "./button";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { HistoryPager, HistoryToolbar } from "./testing-shared";
import AppModal from "./app-modal";
import type { Scenario } from "./service-scenarios";
import { FunctionRunner, FunctionResult, functionResultText, type FunctionEntry, type FunctionOutput } from "./workspace-function";
import WorkspaceScenarios, { type WorkspaceHeader } from "./workspace-scenarios";
import ApiServiceDocumentation, { type RequestHeaderField } from "./api-service-documentation";
import ApiRequestDiagnostics, { type ApiDiagnosticData, type ApiRequestMetadata, type ApiTransportError } from "./api-request-diagnostics";
import { useFocusedRun, useHistoryFocus, type WorkspaceFocus } from "./workspace-focus";
export type ParamField = { name: string; in: "query" | "path"; dataType: string; required: boolean; editable: boolean; defaultValue: string; description: string };
type Service = {
  id: string; name: string; method: string; endpoint: string;
  headers: RequestHeaderField[]; parameters: ParamField[]; headerDefinitions?: WorkspaceHeader[];
  body: { mode: string; template: string; editable: boolean };
  authType: string; scripts: { fn: string; header: string }[];
  response: { scenarios?: Scenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; requiredFields?: string[]; schema?: string; responseCodes?: Array<{ httpStatus: number | null; code: string; message: string; description?: string }> };
};
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function attachmentFilename(header: string | null) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? "");
  if (encoded?.[1]) {
    try { return decodeURIComponent(encoded[1]); } catch { /* quoted filename below */ }
  }
  return /filename="([^"]+)"/.exec(header ?? "")?.[1] ?? "";
}

function runContext(run: Run) {
  const request = object(run.request) ? run.request : {};
  return object(request.context) ? request.context : {};
}

function runTransportError(run: Run) {
  const response = object(run.response) ? run.response : {};
  const transport = object(response.transport) ? response.transport : null;
  if (transport) return {
    code: String(transport.code ?? "NETWORK_ERROR"),
    text: String(transport.message ?? response.error ?? "Koneksi ke server gagal."),
  };
  return typeof response.error === "string" && response.error ? { code: "", text: response.error } : null;
}

function diagnosticFromRun(run: Run): ApiDiagnosticData {
  const root = object(run.request) ? run.request : {};
  const request = object(root.request) ? root.request : {};
  const diagnostics = object(request.diagnostics) ? request.diagnostics as ApiRequestMetadata : null;
  const context = object(root.context) ? root.context : {};
  const response = object(run.response) ? run.response : {};
  const legacyError = typeof response.error === "string" ? response.error.trim() : "";
  const transport = object(response.transport) ? response.transport as ApiTransportError : legacyError ? {
    kind: "network", code: "LEGACY_NETWORK_ERROR", title: "Koneksi ke server gagal",
    message: legacyError, action: "Ulangi pengujian untuk memperoleh kode transport dan diagnosis yang lebih rinci.",
  } : null;
  return {
    historyId: run.id,
    endpoint: String(context.endpoint ?? request.url ?? ""),
    durationMs: run.duration_ms ?? 0,
    httpStatus: run.http_status,
    validation: String(context.validation ?? ""),
    transportError: transport,
    diagnostics,
  };
}

export default function ApiWorkspacePanel({ state, api, setError, setNotice, focus = null }: { state: State; api: Api; setError: (value: string) => void; setNotice: (value: string) => void; focus?: WorkspaceFocus | null }) {
  const [lastResult, setLastResult] = useState<{ id: string; version: string; output: FunctionOutput } | null>(null);
  const [functions, setFunctions] = useState<FunctionEntry[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState("");
  const [catalogBusy, setCatalogBusy] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [openGroups, setOpenGroups] = useState<{ function: boolean; service: boolean }>({ function: false, service: false });
  const catalogVersion = useRef(0);
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState<"Request" | "History">("Request");
  const [focusScenario, setFocusScenario] = useState("");
  const [resetToken, setResetToken] = useState(0);
  const [uncertainId,setUncertainId]=useState("");
  const [sending, setSending] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [historyRange, setHistoryRange] = useState(() => rangeForPeriod("today"));
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({ scope: can(state.user, "history", "view_all") ? "all" : "mine" });
  const [historySearch, setHistorySearch] = useState("");
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyPageSize, setHistoryPageSize] = useState(20);
  const historyView = useHistory(api, historyRange, "api_workspace", historySearch, historyOffset, historyPageSize, sentCount, historyFilters);
  const applyFocus = useCallback((next: WorkspaceFocus) => {
    setHistoryRange(next.range);
    setHistoryFilters(current => ({ ...current, ...next.filters }));
    setHistoryOffset(0);
    setTab("History");
  }, []);
  const opened = useHistoryFocus(focus, "API Workspace", applyFocus);
  const showRun = useCallback((run: Run) => { setSelectedRun(run); setTab("History"); }, []);
  useFocusedRun(opened.pendingRunId, opened.stamp, historyView.runs, historyView.loading, api, showRun);

  const load = useCallback(async () => {
    const version = ++catalogVersion.current;
    setCatalogBusy(true);
    setCatalogError("");
    try {
      const data = await api("workspaceCatalog");
      if (version === catalogVersion.current) {
        setServices((data.services as Service[]) ?? []);
        setFunctions((data.functions as FunctionEntry[]) ?? []);
      }
    } catch (error) {
      if (version === catalogVersion.current) setCatalogError((error as Error).message);
    } finally {
      if (version === catalogVersion.current) setCatalogBusy(false);
    }
  }, [api]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visible = services.filter(item => (!query || `${item.name} ${item.method} ${item.endpoint}`.toLowerCase().includes(query.toLowerCase())));
  const visibleFunctions = functions.filter(item => item.name.toLowerCase().includes(query.toLowerCase()));
  const selectedFunction = functions.find(item => item.id === selectedId);
  const resultSource = lastResult && functions.find(f => f.id === lastResult.id && f.updatedAt === lastResult.version);
  const selected = services.find(item => item.id === selectedId) ?? null;

  function choose(service: { id: string }) {
    if (selectedId === service.id) return;
    setUncertainId("");
    setLastResult(null);
    setSelectedId(service.id);
    setDocsOpen(false);
    setFocusScenario("");
    setTab("Request");
    setSelectedRun(null);
  }

  function refreshActiveTab() {
    if (tab === "Request") {
      if (selectedFunction) setLastResult(null);
      setResetToken(value => value + 1);
      setNotice(selectedFunction ? "Input Function dikosongkan." : "Nilai pengujian dikembalikan ke bawaan skenario.");
      return;
    }
    setSelectedRun(null);
    historyView.refresh();
    setNotice("History dimuat ulang.");
  }

  async function runScenario(scenarioId: string, headerOverrides: Record<string, string>, params: Record<string, string>, body: string | undefined) {
    if (!selected) throw Error("Pilih service.");
    const executionId = crypto.randomUUID();
    setUncertainId("");
    setSending(true);
    setError("");
    try {
      const response = await api("workspaceExecute", { executionId, serviceId: selected.id, scenarioId, headerOverrides, ...(Object.keys(params).length ? { params } : {}), ...(body !== undefined ? { body } : {}) });
      return response;
    } catch (error) {
      if(error instanceof ApiError && error.status<500 && error.status!==409)throw error;
      setUncertainId(executionId);
      throw Error((error as Error).message + " · ID eksekusi " + executionId);
    } finally { setSentCount(count => count + 1); setSending(false); }
  }

  async function downloadEvidence(run: Run) {
    if (run.operator_id && run.operator_id !== state.user?.id && !window.confirm(`Unduh bukti milik ${operatorLabel(run).text}? Tindakan ini dicatat.`)) return;
    setError("");
    try {
      const response = await fetch("/api/autosnap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "downloadWorkspaceEvidence", id: run.id, confirmCrossUser: run.operator_id !== state.user?.id }) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw Error(String(payload.error ?? "Bukti tidak dapat diunduh."));
      }
      const bytes = await response.arrayBuffer();
      const blob = new Blob([bytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = attachmentFilename(response.headers.get("content-disposition")) || "Bukti API Workspace.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { setError((error as Error).message); }
  }

  return <div className="workspace-layout service-layout">
    <section className="card workspace-panel workspace-sidebar" aria-label="API Service">
      <div className="section-header"><div><h2>Katalog Workspace</h2></div><IconButton action="refresh" label="Muat service" disabled={catalogBusy || sending} onClick={() => void load()} /></div>
      <form className="workspace-search" role="search" aria-label="Pencarian service" autoComplete="off" onSubmit={event => event.preventDefault()}><UiIcon name="search" /><input aria-label="Cari service" type="search" name="workspace-service-search" autoComplete="off" autoCorrect="off" spellCheck={false}
        readOnly={!searchFocused} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
        value={query} onChange={event => { if (event.currentTarget === document.activeElement) setQuery(event.currentTarget.value); }} placeholder="Cari service" /></form>
      <div className="workspace-tree" aria-busy={catalogBusy}>
        {functions.length > 0 && <div className="catalog-group">
          <button type="button" className={`catalog-group-toggle${openGroups.function || (!!query.trim() && visibleFunctions.length > 0) ? " open" : ""}`}
            aria-expanded={openGroups.function || (!!query.trim() && visibleFunctions.length > 0)}
            onClick={() => setOpenGroups(current => ({ ...current, function: !current.function }))}>
            <span className="catalog-group-title">Function</span>
            <span className="catalog-group-meta"><span className="catalog-group-count">{visibleFunctions.length}</span><UiIcon name="chevronDown" size={15} className="catalog-group-chevron" /></span>
          </button>
          {(openGroups.function || (!!query.trim() && visibleFunctions.length > 0)) && <div className="catalog-group-items">
            {visibleFunctions.length > 0 ? visibleFunctions.map(entry => <button key={entry.id} type="button" className={`service-pick ${entry.id === selectedId ? "active" : ""}`.trim()} aria-pressed={entry.id === selectedId} disabled={sending} onClick={() => choose(entry)}>
              <span className="method-label method-function">Function</span>
              <span className="service-pick-name"><strong>{entry.name}</strong></span>
            </button>) : <p className="empty-note">Tidak ada Function yang cocok.</p>}
          </div>}
        </div>}
        {services.length > 0 && <div className="catalog-group">
          <button type="button" className={`catalog-group-toggle${openGroups.service || (!!query.trim() && visible.length > 0) ? " open" : ""}`}
            aria-expanded={openGroups.service || (!!query.trim() && visible.length > 0)}
            onClick={() => setOpenGroups(current => ({ ...current, service: !current.service }))}>
            <span className="catalog-group-title">Service</span>
            <span className="catalog-group-meta"><span className="catalog-group-count">{visible.length}</span><UiIcon name="chevronDown" size={15} className="catalog-group-chevron" /></span>
          </button>
          {(openGroups.service || (!!query.trim() && visible.length > 0)) && <div className="catalog-group-items">
            {visible.length > 0 ? visible.map(service => <button key={service.id} type="button" className={`service-pick ${service.id === selectedId ? "active" : ""}`.trim()} aria-pressed={service.id === selectedId} disabled={sending} onClick={() => choose(service)}>
              <span className={`method-label method-${service.method.toLowerCase()}`}>{service.method}</span>
              <span className="service-pick-name"><strong>{service.name}</strong></span>
            </button>) : <p className="empty-note">Tidak ada service yang cocok.</p>}
          </div>}
        </div>}
        {catalogError && <p className="field-error" role="alert">{catalogError}</p>}
        {!visible.length && !visibleFunctions.length && !catalogError && <p className="empty-note" role="status">{catalogBusy ? "Memuat service…" : query ? "Tidak ada service yang cocok dengan filter." : "Belum ada service untuk akun ini."}</p>}
      </div>
    </section>

    <section className="card workspace-panel" aria-label="Request dan response">
      <div className="workspace-tab-bar">
        <div className="tabs" role="tablist" onKeyDown={navigateTabs} aria-label="API Workspace">
          {(["Request", "History"] as const).map(item => <button key={item} type="button" role="tab" tabIndex={tab === item ? 0 : -1} aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => { setSelectedRun(null); setTab(item); }}>{item}</button>)}
        </div>
        <IconButton action={tab === "Request" ? "reset" : "refresh"} label={tab === "Request" ? "Reset form request" : "Refresh history"} disabled={sending || (tab === "Request" ? (!selected && !selectedFunction) : historyView.loading)} onClick={refreshActiveTab} />
      </div>
      {tab === "Request" && !selected && !selectedFunction && <div className="workspace-empty"><UiIcon name="workspace" size={28} /><strong>Pilih service atau Function</strong><span>Pilih entri dari katalog untuk mulai menguji.</span></div>}
      {tab === "Request" && selectedFunction && <FunctionRunner key={[selectedFunction.id, selectedFunction.updatedAt, resetToken].join("-")} entry={selectedFunction} api={api} onResult={output => setLastResult(output ? { id: selectedFunction.id, version: selectedFunction.updatedAt, output } : null)} />}
      {tab === "Request" && selectedFunction && resultSource && lastResult && selectedFunction.id === resultSource.id && <FunctionResult key={resultSource.id + functionResultText(lastResult.output)} name={resultSource.name} output={lastResult.output} onClear={() => setLastResult(null)} />}
      {selected && <div className="workspace-request" hidden={tab !== "Request"}>
        <div className="workspace-request-heading"><div><h2>{selected.name}</h2></div><div className="inline-actions"><Button variant="secondary" onClick={() => setDocsOpen(true)}>Dokumentasi</Button></div></div>
        <div className="workspace-url">
          <span className={`method-label method-${selected.method.toLowerCase()}`}>{selected.method}</span>
          <code className="endpoint-value">{selected.endpoint}</code>
        </div>
        {uncertainId && <div role="status"><p>Periksa History untuk ID eksekusi {uncertainId} sebelum mencoba lagi.</p><Button variant="secondary" onClick={async()=>{
          try { const result=await api("getRun",{id:uncertainId}); setSelectedRun(result.run as Run); }
          catch(error){setError((error as Error).message);}
        }}>Periksa hasil tersimpan</Button></div>}
        <WorkspaceScenarios key={selected.id} parameters={selected.parameters} headers={selected.headerDefinitions ?? []} scenarios={selected.response.scenarios ?? []} bodyMode={selected.body.mode} bodyTemplate={selected.body.template} sending={sending} focusId={focusScenario} resetToken={resetToken} profile={null} onRun={runScenario} onError={setError} />
      </div>}
      {tab === "History" && <div>
        <div className="section-header"><div><h3>History</h3><p>{historyView.total} hasil</p></div><HistoryToolbar query={historySearch} onQuery={value => { setHistorySearch(value); setHistoryOffset(0); }} placeholder="Cari service atau endpoint" /></div>
        <HistoryFilter value={historyRange} onChange={range => { setHistoryRange(range); setHistoryOffset(0); }} filters={historyFilters} onFiltersChange={filters => { setHistoryFilters(filters); setHistoryOffset(0); }} isAdmin={can(state.user, "history", "view_all")} pageSize={historyPageSize} pageSizeBusy={historyView.loading} onPageSizeChange={size => { setHistoryPageSize(size); setHistoryOffset(0); }} statusOptions={[{ value: "PASSED", label: "PASSED" }, { value: "FAILED", label: "FAILED" }, { value: "COMPLETED", label: "COMPLETED" }, { value: "AUTOMATION_ERROR", label: "AUTOMATION_ERROR" }]} />
        {historyView.error && <p role="alert" className="field-error">{historyView.error}</p>}
        <div className="table-wrap" tabIndex={0} role="region" aria-label="History API Workspace" aria-busy={historyView.loading}><table><thead><tr><th>Waktu</th><th>Service</th><th>HTTP</th><th>Hasil</th><th>Aksi</th></tr></thead><tbody>
          {historyView.runs.map(run => { const context = runContext(run); const transport = runTransportError(run); return <tr key={run.id} className={transport ? "history-error-row" : ""}><td>{new Date(run.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}<span className="cell-caption">{operatorLabel(run).text}</span></td><td>{String(context.method || "")} {String(context.service || "-")}<span className="cell-caption">{String(context.endpoint || "-")}</span>{!!context.scenarioName && <span className="cell-caption">{String(context.scenarioName)}</span>}</td><td>{run.http_status ?? "-"}<span className="cell-caption">{run.duration_ms ?? 0} ms</span></td><td><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status === "UNCONFIRMED" ? "Hasil belum terkonfirmasi" : run.status}</span>{run.status === "UNCONFIRMED" && <small>{run.notes} ID {run.id}</small>}{transport && <span className="cell-caption history-transport-error">{transport.code ? `${transport.code} · ` : ""}{transport.text}</span>}</td><td><div className="history-row-actions"><IconButton action="download" size="sm" disabled={run.status === "UNCONFIRMED"} label={`Unduh bukti ${String(context.service || run.id)}`} onClick={() => void downloadEvidence(run)} /><IconButton action="detail" size="sm" label={`Detail testing ${String(context.service || run.id)}`} onClick={() => setSelectedRun(run)} /></div></td></tr>; })}
        </tbody></table>{!historyView.runs.length && <p className="empty-note">{historyView.loading ? "Memuat…" : "Belum ada history."}</p>}</div>
        <HistoryPager offset={historyOffset} pageSize={historyPageSize} total={historyView.total} loading={historyView.loading} onOffset={setHistoryOffset} />
      </div>}
    </section>
    <AppModal open={docsOpen && !!selected} title={selected?.name ?? "Dokumentasi service"} description="Spesifikasi request" onClose={() => setDocsOpen(false)} size="xl">
      {selected && <ApiServiceDocumentation service={selected} showSwagger onTryScenario={sending ? undefined : id => { setFocusScenario(id); setDocsOpen(false); }} />}
    </AppModal>
    <AppModal open={!!selectedRun} title="Detail diagnosis" description={selectedRun ? `${String(runContext(selectedRun).method || "")} ${String(runContext(selectedRun).service || selectedRun.notes)}` : undefined} onClose={() => setSelectedRun(null)} size="xl" footer={selectedRun ? <div className="history-detail-actions"><Button variant="secondary" disabled={selectedRun.status==="UNCONFIRMED"} onClick={() => void downloadEvidence(selectedRun)}>Unduh bukti</Button><Button onClick={() => setSelectedRun(null)}>Selesai</Button></div> : undefined}>
      {selectedRun?.status === "UNCONFIRMED" && <div><strong>Hasil belum terkonfirmasi</strong><p>{selectedRun.notes}</p><p>ID eksekusi <code>{selectedRun.id}</code></p></div>}
      {selectedRun && selectedRun.status !== "UNCONFIRMED" && <><HistoryScenario run={selectedRun} /><ApiRequestDiagnostics data={diagnosticFromRun(selectedRun)} /><details className="json-fold"><summary>Response tersimpan</summary><pre className="snippet-code">{JSON.stringify(selectedRun.response, null, 2)}</pre></details></>}
    </AppModal>
  </div>;
}

function HistoryScenario({ run }: { run: Run }) {
  const scenario = runContext(run).scenario;
  if (!object(scenario)) return null;
  const checks = object(run.request) && Array.isArray(run.request.checks) ? run.request.checks.filter(object) : [];
  return <section className="service-doc-card">
    <h3>{String(scenario.name)}{scenario.httpStatus != null && scenario.httpStatus !== "" ? ` · Expected HTTP ${String(scenario.httpStatus)}` : ""}</h3>
    {scenario.description ? <p>{String(scenario.description)}</p> : null}
    {checks.map((check, index) => <div className="workspace-check" key={index}><strong>{String(check.name)}</strong> {String(check.detail)}</div>)}
  </section>;
}
