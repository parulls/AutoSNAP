"use client";

import { useCallback, useEffect, useState } from "react";
import type { Api, HistoryFilters, Run, State } from "./model";
import { can } from "./privileges";
import { operatorLabel, useHistory } from "./use-history";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { HistoryPager, HistoryToolbar } from "./testing-shared";
import AppModal from "./app-modal";
import ApiServiceDocumentation from "./api-service-documentation";
import ApiRequestDiagnostics, { type ApiDiagnosticData, type ApiRequestMetadata, type ApiTransportError } from "./api-request-diagnostics";

type HeaderField = { name: string; value: string; required: boolean; editable: boolean };
type ParamField = { name: string; in: "query" | "path"; dataType: string; required: boolean; editable: boolean; defaultValue: string; description: string };
type Service = {
  id: string; code: string; name: string; description: string; category: string; method: string; endpoint: string;
  active: boolean;
  headers: HeaderField[]; parameters: ParamField[];
  body: { mode: string; template: string; editable: boolean; requiredFields: string[]; readOnlyFields: string[] };
  authType: string; scripts: { fn: string; header: string }[];
  response: { expectedHttpStatus: number | null; expectedResponseCode: string | null; requiredFields?: string[]; schema?: string; responseCodes?: Array<{ httpStatus: number | null; code: string; message: string; description?: string }> };
};
type Check = { name: string; status: string; detail: string };
type Result = { historyId: string; endpoint: string; httpStatus: number | null; durationMs: number; responseBytes: number; statusText: string; headers: unknown; body: string; checks: Check[]; validation: string; responseCode: string | null; transportError: ApiTransportError | null; diagnostics: ApiRequestMetadata | null };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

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

export default function ApiWorkspacePanel({ state, api, setError, setNotice }: { state: State; api: Api; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const [services, setServices] = useState<Service[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [headers, setHeaders] = useState<Record<string, string>>({});
  const [params, setParams] = useState<Record<string, string>>({});
  const [body, setBody] = useState("");
  const [tab, setTab] = useState<"Request" | "History">("Request");
  const [responseTab, setResponseTab] = useState<"Pretty" | "Raw" | "Headers" | "Validasi">("Pretty");
  const [sending, setSending] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [historyRange, setHistoryRange] = useState(() => rangeForPeriod("today"));
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({ scope: can(state.user, "history", "view_all") ? "all" : "mine" });
  const [historySearch, setHistorySearch] = useState("");
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyPageSize, setHistoryPageSize] = useState(20);
  const historyView = useHistory(api, historyRange, "api_workspace", historySearch, historyOffset, historyPageSize, sentCount, historyFilters);

  const load = useCallback(async () => {
    const data = await api("workspaceCatalog");
    setServices((data.services as Service[]) ?? []);
  }, [api]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(error => setError((error as Error).message)); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, setError]);

  const categories = [...new Set(services.map(item => item.category).filter(Boolean))];
  const visible = services.filter(item => (!category || item.category === category) && (!query || `${item.name} ${item.code} ${item.method} ${item.endpoint} ${item.category}`.toLowerCase().includes(query.toLowerCase())));
  const selected = services.find(item => item.id === selectedId) ?? null;

  function resetRequest(service: Service | null = selected) {
    setSelectedRun(null);
    setResult(null);
    setResponseTab("Pretty");
    if (!service) {
      setHeaders({});
      setParams({});
      setBody("");
      return;
    }
    setHeaders(Object.fromEntries(service.headers.filter(item => item.editable).map(item => [item.name, item.value])));
    setParams(Object.fromEntries(service.parameters.filter(item => item.editable).map(item => [item.name, item.defaultValue])));
    setBody(service.body.template);
  }

  function choose(service: Service) {
    setSelectedId(service.id);
    setDocsOpen(false);
    setTab("Request");
    resetRequest(service);
  }

  function refreshActiveTab() {
    if (tab === "Request") {
      resetRequest();
      setNotice("Form request dikembalikan ke template awal.");
      return;
    }
    setSelectedRun(null);
    historyView.refresh();
    setNotice("History dimuat ulang.");
  }

  async function send() {
    if (!selected) return;
    setSending(true); setError("");
    try {
      const response = await api("workspaceExecute", { serviceId: selected.id, headers, params, body });
      setResult({
        historyId: String(response.historyId ?? ""), endpoint: String(response.endpoint ?? selected.endpoint),
        httpStatus: typeof response.httpStatus === "number" ? response.httpStatus : null,
        durationMs: Number(response.durationMs ?? 0), responseBytes: Number(response.responseBytes ?? 0),
        statusText: String(response.statusText ?? ""), headers: response.headers, body: String(response.body ?? ""),
        checks: Array.isArray(response.checks) ? response.checks as Check[] : [], validation: String(response.validation ?? ""),
        responseCode: typeof response.responseCode === "string" ? response.responseCode : null,
        transportError: object(response.transportError) ? response.transportError as ApiTransportError : null,
        diagnostics: object(response.diagnostics) ? response.diagnostics as ApiRequestMetadata : null,
      });
      setSentCount(count => count + 1);
      setNotice("Response diterima.");
    } catch (error) { setError((error as Error).message); }
    finally { setSending(false); }
  }

  return <div className="workspace-layout service-layout">
    <section className="card workspace-panel workspace-sidebar" aria-label="API Service">
      <div className="section-header"><div><h2>API Service</h2></div><IconButton action="refresh" label="Muat service" onClick={() => void load().catch(error => setError((error as Error).message))} /></div>
      <label className="workspace-search"><UiIcon name="search" /><input aria-label="Cari service" value={query} onChange={event => setQuery(event.target.value)} placeholder="Cari service" /></label>
      <label className="form-field"><span>Kategori</span><select aria-label="Filter kategori service" value={category} onChange={event => setCategory(event.target.value)}><option value="">Semua</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
      <div className="workspace-tree">
        {visible.map(service => <button key={service.id} type="button" className={`service-pick ${service.id === selectedId ? "active" : ""} ${service.active ? "" : "inactive"}`.trim()} onClick={() => choose(service)}>
          <span className={`method-label method-${service.method.toLowerCase()}`}>{service.method}</span>
          <span><strong>{service.name}</strong><small>{service.category || service.code}{service.active ? "" : " · Nonaktif"}</small></span>
        </button>)}
        {!visible.length && <p className="empty-note">Belum ada service.</p>}
      </div>
    </section>

    <section className="card workspace-panel" aria-label="Request dan response">
      <div className="workspace-tab-bar">
        <div className="tabs" role="tablist" aria-label="API Workspace">
          {(["Request", "History"] as const).map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => { setSelectedRun(null); setTab(item); }}>{item}</button>)}
        </div>
        <IconButton action="refresh" label={tab === "Request" ? "Reset form request" : "Refresh history"} disabled={sending || (tab === "Request" ? !selected : historyView.loading)} onClick={refreshActiveTab} />
      </div>
      {tab === "Request" && !selected && <p className="helper">Pilih API Service.</p>}
      {tab === "Request" && selected && <>
        <div className="workspace-request-heading"><div><h2>{selected.name}</h2><p>{selected.description || selected.code}</p></div><div className="inline-actions"><span className={`status-badge ${selected.active ? "passed" : "skipped"}`}>{selected.active ? "Aktif" : "Nonaktif"}</span><span className="status-badge">{selected.authType === "none" ? "No Auth" : selected.authType}</span><button type="button" className="secondary-button" onClick={() => setDocsOpen(true)}>Dokumentasi</button></div></div>
        <div className="workspace-url">
          <input aria-label="Method" value={selected.method} disabled />
          <input aria-label="Endpoint" value={selected.endpoint} disabled />
          <button type="button" className="primary-button" disabled={sending || !selected.active} onClick={() => void send()}>{sending ? "Mengirim…" : selected.active ? "Kirim" : "Nonaktif"}</button>
        </div>
        {!selected.active && <p className="form-error" role="status">Service sudah ditetapkan ke akun ini, tetapi belum dapat dijalankan sampai Admin mengaktifkannya.</p>}
        {!!selected.parameters.length && <div className="service-fields">{selected.parameters.map(param => <label key={`${param.in}-${param.name}`} className="form-field"><span>{param.name}{param.required ? " *" : ""} <small>{param.in}</small></span><input aria-label={param.name} value={param.editable ? params[param.name] ?? "" : param.defaultValue} disabled={!param.editable} onChange={event => setParams({ ...params, [param.name]: event.target.value })} /></label>)}</div>}
        {!!selected.headers.length && <div className="service-fields">{selected.headers.map(header => <label key={header.name} className="form-field"><span>{header.name}{header.required ? " *" : ""}</span><input aria-label={header.name} value={header.editable ? headers[header.name] ?? "" : header.value} disabled={!header.editable} onChange={event => setHeaders({ ...headers, [header.name]: event.target.value })} /></label>)}</div>}
        {selected.body.mode !== "none" && <label className="form-field"><span>Body{selected.body.editable && selected.body.requiredFields.length ? " *" : ""}</span><textarea className="json-editor" spellCheck={false} value={selected.body.editable ? body : selected.body.template} disabled={!selected.body.editable} onChange={event => setBody(event.target.value)} /></label>}
        {!!selected.scripts.length && <p className="helper">{selected.scripts.map(script => `${script.fn} → ${script.header}`).join(" · ")}</p>}
        <h3>Response</h3>
        {sending && <div className="api-request-running" role="status"><span className="loading-spinner" /><div><strong>Menghubungi server tujuan</strong><small>Menunggu DNS, koneksi TCP/TLS, dan response HTTP.</small></div></div>}
        {result && <>
          <div className={`response-summary ${result.transportError ? "has-error" : result.validation === "passed" ? "has-success" : ""}`}><div><span>HTTP</span><strong>{result.httpStatus ?? "—"}</strong></div><div><span>Response code</span><strong>{result.responseCode ?? "—"}</strong></div><div><span>Waktu</span><strong>{result.durationMs} ms</strong></div><div><span>Ukuran</span><strong>{result.responseBytes} B</strong></div></div>
          <ApiRequestDiagnostics data={{ historyId: result.historyId, endpoint: result.endpoint, durationMs: result.durationMs, httpStatus: result.httpStatus, validation: result.validation, transportError: result.transportError, diagnostics: result.diagnostics }} />
          <div className="tabs">{(["Pretty", "Raw", "Headers", "Validasi"] as const).map(item => <button key={item} type="button" className={responseTab === item ? "active" : ""} onClick={() => setResponseTab(item)}>{item}</button>)}</div>
          {responseTab === "Pretty" && <ResponseBody text={result.body} />}
          {responseTab === "Raw" && <pre className="snippet-code workspace-response-body">{result.body || "Tidak ada body."}</pre>}
          {responseTab === "Headers" && <pre className="snippet-code workspace-response-body">{JSON.stringify(result.headers, null, 2)}</pre>}
          {responseTab === "Validasi" && result.checks.map(check => <div key={check.name} className={`workspace-check ${check.status}`}><strong>{check.status}</strong><span>{check.name}: {check.detail}</span></div>)}
        </>}
        {!result && !sending && <p className="helper">Response muncul setelah Kirim.</p>}
      </>}
      {tab === "History" && <div>
        <div className="section-header"><div><h3>History</h3><p>{historyView.total} hasil</p></div><HistoryToolbar query={historySearch} onQuery={value => { setHistorySearch(value); setHistoryOffset(0); }} placeholder="Cari service atau endpoint" /></div>
        <HistoryFilter value={historyRange} onChange={range => { setHistoryRange(range); setHistoryOffset(0); }} filters={historyFilters} onFiltersChange={filters => { setHistoryFilters(filters); setHistoryOffset(0); }} isAdmin={can(state.user, "history", "view_all")} pageSize={historyPageSize} pageSizeBusy={historyView.loading} onPageSizeChange={size => { setHistoryPageSize(size); setHistoryOffset(0); }} statusOptions={[{ value: "PASSED", label: "PASSED" }, { value: "FAILED", label: "FAILED" }, { value: "COMPLETED", label: "COMPLETED" }, { value: "AUTOMATION_ERROR", label: "AUTOMATION_ERROR" }]} />
        {historyView.error && <p role="alert" className="field-error">{historyView.error}</p>}
        <div className="table-wrap" aria-busy={historyView.loading}><table><thead><tr><th>Waktu</th><th>Service</th><th>HTTP</th><th>Hasil</th><th>Aksi</th></tr></thead><tbody>
          {historyView.runs.map(run => { const context = runContext(run); const transport = runTransportError(run); return <tr key={run.id} className={transport ? "history-error-row" : ""}><td>{new Date(run.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}<span className="cell-caption">{operatorLabel(run).text}</span></td><td>{String(context.method || "")} {String(context.service || "—")}<span className="cell-caption">{String(context.endpoint || "—")}</span></td><td>{run.http_status ?? "—"}<span className="cell-caption">{run.duration_ms ?? 0} ms</span></td><td><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status}</span>{transport && <span className="cell-caption history-transport-error">{transport.code ? `${transport.code} · ` : ""}{transport.text}</span>}</td><td><IconButton action="detail" label={`Detail testing ${String(context.service || run.id)}`} onClick={() => setSelectedRun(run)} /></td></tr>; })}
        </tbody></table>{!historyView.runs.length && <p className="empty-note">{historyView.loading ? "Memuat…" : "Belum ada history."}</p>}</div>
        <HistoryPager offset={historyOffset} pageSize={historyPageSize} total={historyView.total} loading={historyView.loading} onOffset={setHistoryOffset} />
      </div>}
    </section>
    <AppModal open={docsOpen && !!selected} title={selected?.name ?? "Dokumentasi service"} description="Spesifikasi request" onClose={() => setDocsOpen(false)} size="xl">
      {selected && <ApiServiceDocumentation service={selected} />}
    </AppModal>
    <AppModal open={!!selectedRun} title="Detail diagnosis" description={selectedRun ? `${String(runContext(selectedRun).method || "")} ${String(runContext(selectedRun).service || selectedRun.notes)}` : undefined} onClose={() => setSelectedRun(null)} size="xl" footer={<button type="button" className="primary-button" onClick={() => setSelectedRun(null)}>Selesai</button>}>
      {selectedRun && <><ApiRequestDiagnostics data={diagnosticFromRun(selectedRun)} /><details className="json-fold"><summary>Response tersimpan</summary><pre className="snippet-code">{JSON.stringify(selectedRun.response, null, 2)}</pre></details></>}
    </AppModal>
  </div>;
}

function ResponseBody({ text }: { text: string }) {
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { pretty = text; }
  return <pre className="snippet-code workspace-response-body">{pretty || "Tidak ada body."}</pre>;
}
