"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Api, HistoryFilters, Run, State } from "./model";
import { can } from "./privileges";
import { operatorLabel, useHistory } from "./use-history";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { HistoryPager, HistoryToolbar } from "./testing-shared";
import AppModal from "./app-modal";
import OptionalFields from "./optional-fields";
import type { Scenario } from "./service-scenarios";
import ApiServiceDocumentation, { type RequestHeaderField } from "./api-service-documentation";
import ApiRequestDiagnostics, { type ApiDiagnosticData, type ApiRequestMetadata, type ApiTransportError } from "./api-request-diagnostics";
import { clearDraft, readDraft, writeDraft } from "./workspace-draft";
import { useFocusedRun, useHistoryFocus, type WorkspaceFocus } from "./workspace-focus";

function needsHeaderInput(header: RequestHeaderField) {
  return header.required && !header.hasDefault;
}
type ParamField = { name: string; in: "query" | "path"; dataType: string; required: boolean; editable: boolean; defaultValue: string; description: string };
type Service = {
  id: string; code: string; name: string; description: string; category: string; method: string; endpoint: string;
  active: boolean;
  headers: RequestHeaderField[]; parameters: ParamField[];
  body: { mode: string; template: string; editable: boolean; requiredFields: string[]; readOnlyFields: string[] };
  authType: string; scripts: { fn: string; header: string }[];
  response: { scenarios?: Scenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; requiredFields?: string[]; schema?: string; responseCodes?: Array<{ httpStatus: number | null; code: string; message: string; description?: string }> };
};
type Result = { durationMs: number; responseBytes: number; headers: unknown; body: string; transportError: ApiTransportError | null; status: string };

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
  const [services, setServices] = useState<Service[]>([]);
  const [query, setQuery] = useState("");
  const [searchReady, setSearchReady] = useState(false);
  const [tokenReady, setTokenReady] = useState(false);
  const [category, setCategory] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [headers, setHeaders] = useState<Record<string, string>>({});
  const [params, setParams] = useState<Record<string, string>>({});
  const [body, setBody] = useState("");
  const [tab, setTab] = useState<"Request" | "History">("Request");
  const [scenarioId, setScenarioId] = useState("");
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
  const userId = state.user?.id ?? "";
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

  const scenarios = selected?.response.scenarios ?? [];
  const scenario = scenarios.find(item => item.id === scenarioId);
  const missingHeader = selected?.headers.some(header => needsHeaderInput(header) && !headers[header.name]?.trim());
  const draftRef = useRef({ serviceId: "", headers, params, body, scenarioId });
  useEffect(() => {
    draftRef.current = { serviceId: selected?.id ?? "", headers, params, body, scenarioId };
  });

  function resetRequest(service: Service | null = selected) {
    setSelectedRun(null);
    setResult(null);
    setScenarioId("");
    if (service) clearDraft(userId, service.id);
    if (!service) {
      setHeaders({});
      setParams({});
      setBody("");
      return;
    }
    setHeaders({});
    setParams(Object.fromEntries(service.parameters.filter(item => item.editable).map(item => [item.name, item.defaultValue])));
    setBody(service.body.template);
  }

  function choose(service: Service) {
    if (selected?.id === service.id) return;
    const current = draftRef.current;
    if (userId && current.serviceId && current.serviceId !== service.id) writeDraft(userId, current.serviceId, current);
    setSelectedId(service.id);
    setTokenReady(false);
    setDocsOpen(false);
    setTab("Request");
    const draft = readDraft(userId, service.id);
    setSelectedRun(null);
    setResult(null);
    if (!draft) {
      resetRequest(service);
      return;
    }
    setHeaders(draft.headers);
    setParams(draft.params);
    setBody(draft.body);
    setScenarioId(draft.scenarioId);
  }

  useEffect(() => {
    if (!selected || !userId) return;
    const timer = window.setTimeout(() => writeDraft(userId, selected.id, { headers, params, body, scenarioId }), 400);
    return () => window.clearTimeout(timer);
  }, [body, headers, params, scenarioId, selected, userId]);
  useEffect(() => () => {
    const current = draftRef.current;
    if (userId && current.serviceId) writeDraft(userId, current.serviceId, current);
  }, [userId]);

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
    if (!selected || sending || missingHeader || (scenarios.length && !scenario)) return;
    setResult(null);
    setSending(true); setError("");
    try {
      const response = await api("workspaceExecute", { serviceId: selected.id, scenarioId, headers, params, body });
      setResult({
        durationMs: Number(response.durationMs ?? 0), responseBytes: Number(response.responseBytes ?? 0),
        headers: response.headers, body: String(response.body ?? ""), status: String(response.status ?? "COMPLETED"),
        transportError: object(response.transportError) ? response.transportError as ApiTransportError : null,
      });
      setSentCount(count => count + 1);
    } catch (error) { setError((error as Error).message); }
    finally { setSending(false); }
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

  const bodyField = selected && selected.body.mode !== "none" && <div className="form-field">
    <label>
      <span>Body</span>
      <textarea className="json-editor" spellCheck={false} value={body} onChange={event => setBody(event.target.value)} />
    </label>
    <div className="workspace-body-notes">
      <p className="helper">Isi kotak ini yang dikirim, termasuk nilai yang diubah untuk skenario negatif.</p>
      {!!selected.body.readOnlyFields.length && <p className="helper">Field dari Master Data: {selected.body.readOnlyFields.join(", ")}. Nilainya boleh diubah pada request ini.</p>}
      {selected.body.template.includes('"trxId"') && <p className="helper">trxId biasanya diisi dari response Create VA, pada virtualAccountData.trxId.</p>}
    </div>
  </div>;

  function renderFields(required: boolean) {
    if (!selected) return null;
    return <>
      {selected.parameters.filter(param => param.required === required).map(param => <label key={`${param.in}-${param.name}`} className="form-field"><span>{param.name}{param.required ? " *" : ""} <small>{param.in}</small></span><input required={param.required} aria-label={param.name} value={param.editable ? params[param.name] ?? "" : param.defaultValue} disabled={!param.editable} onChange={event => setParams({ ...params, [param.name]: event.target.value })} /></label>)}
      {selected.headers.filter(header => needsHeaderInput(header) === required).map(header => {
        const label = header.source === "bearer" ? "Access token (Authorization)" : header.name;
        const placeholder = header.source === "bearer" ? "Tempel accessToken atau response JSON" : header.source === "script" ? "Dibentuk otomatis" : header.value || (header.hasDefault ? "Nilai tersimpan" : "");
        const bearer = header.source === "bearer";
        return <label key={header.name} className="form-field">
          <span>{label}{required ? " *" : ""}</span>
          <input required={required} aria-label={label} name={bearer ? "b2b-access-token" : undefined} type={bearer ? "text" : header.sensitive ? "password" : "text"} autoComplete="off" spellCheck={false} readOnly={bearer && !tokenReady} onFocus={event => { if (!bearer) return; event.currentTarget.readOnly = false; setTokenReady(true); }} placeholder={placeholder} value={headers[header.name] ?? ""} onChange={event => setHeaders({ ...headers, [header.name]: event.target.value })} />
          {bearer && <small>Tempel nilai accessToken dari response Access Token, atau tempel response JSON-nya utuh. Token yang sudah lewat waktunya ditolak.</small>}
        </label>;
      })}
    </>;
  }

  return <div className="workspace-layout service-layout">
    <section className="card workspace-panel workspace-sidebar" aria-label="API Service">
      <div className="section-header"><div><h2>API Service</h2></div><IconButton action="refresh" label="Muat service" onClick={() => void load().catch(error => setError((error as Error).message))} /></div>
      <label className="workspace-search"><UiIcon name="search" /><input aria-label="Cari service" type="search" name="workspace-service-search" autoComplete="off" autoCorrect="off" spellCheck={false} readOnly={!searchReady} onFocus={event => { event.currentTarget.readOnly = false; setSearchReady(true); }} value={query} onChange={event => setQuery(event.target.value)} placeholder="Cari service" /></label>
      <label className="form-field"><span>Kategori</span><select aria-label="Filter kategori service" value={category} onChange={event => setCategory(event.target.value)}><option value="">Semua</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
      <div className="workspace-tree">
        {visible.map(service => <button key={service.id} type="button" className={`service-pick ${service.id === selectedId ? "active" : ""} ${service.active ? "" : "inactive"}`.trim()} disabled={sending} onClick={() => choose(service)}>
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
        {!!scenarios.length && <label className="form-field scenario-picker">
          <span>Skenario pengujian *</span>
          <select aria-label="Skenario pengujian" value={scenarioId} disabled={sending} onChange={event => { setScenarioId(event.target.value); setResult(null); }}>
            <option value="">Pilih skenario</option>
            {scenarios.map(item => <option key={item.id} value={item.id}>{item.name} · {item.kind === "negative" ? "Negatif" : "Positif"}</option>)}
          </select>
          {scenario && <p className="helper">{scenario.description}</p>}
        </label>}
        {!scenarios.length && <p className="helper scenario-picker">Tanpa skenario, response yang sampai dicatat COMPLETED.</p>}
        <div className="workspace-url">
          <input aria-label="Method" value={selected.method} disabled />
          <input aria-label="Endpoint" value={selected.endpoint} disabled />
          <button type="button" className="primary-button" disabled={sending || !selected.active || missingHeader || (!!scenarios.length && !scenario)} onClick={() => void send()}>{sending ? "Mengirim…" : selected.active ? "Kirim" : "Nonaktif"}</button>
        </div>
        {!selected.active && <p className="form-error" role="status">Service sudah ditetapkan ke akun ini, tetapi belum dapat dijalankan sampai Admin mengaktifkannya.</p>}
        {renderFields(true)}
        {selected.body.mode !== "none" && selected.body.requiredFields.length > 0 && bodyField}
        {(selected.parameters.some(p => !p.required) || selected.headers.some(h => !needsHeaderInput(h)) || (selected.body.mode !== "none" && !selected.body.requiredFields.length)) && <OptionalFields title="Input request opsional">
          {selected.headers.some(h => !needsHeaderInput(h)) && <p className="helper wide">Isi header untuk mengganti nilainya pada request ini. Kosongkan untuk memakai nilai bawaan atau hasil script.</p>}
          {renderFields(false)}
          {selected.body.mode !== "none" && !selected.body.requiredFields.length && bodyField}
        </OptionalFields>}
        <div className="workspace-response-head"><h3>Response</h3>{result && <span className={`status-badge ${result.status.toLowerCase()}`}>{result.status}</span>}</div>
        {sending && <div className="api-request-running" role="status"><span className="loading-spinner" /><div><strong>Menghubungi server tujuan</strong><small>Menunggu DNS, koneksi TCP/TLS, dan response HTTP.</small></div></div>}
        {result && <>
          {result.transportError && <p className="form-error" role="alert">{result.transportError.title} · {result.transportError.message}</p>}
          <div className="response-metrics"><span>Waktu <strong>{result.durationMs} ms</strong></span><span>Ukuran <strong>{result.responseBytes} B</strong></span></div>
          <h4>Response header</h4><pre className="snippet-code workspace-response-body">{Object.entries(result.headers ?? {}).map(([key, value]) => `${key}: ${value}`).join("\n") || "Tidak ada header."}</pre>
          <h4>Response body</h4><ResponseBody text={result.body} />
        </>}
        {!result && !sending && <p className="helper">Response muncul setelah Kirim.</p>}
      </>}
      {tab === "History" && <div>
        <div className="section-header"><div><h3>History</h3><p>{historyView.total} hasil</p></div><HistoryToolbar query={historySearch} onQuery={value => { setHistorySearch(value); setHistoryOffset(0); }} placeholder="Cari service atau endpoint" /></div>
        <HistoryFilter value={historyRange} onChange={range => { setHistoryRange(range); setHistoryOffset(0); }} filters={historyFilters} onFiltersChange={filters => { setHistoryFilters(filters); setHistoryOffset(0); }} isAdmin={can(state.user, "history", "view_all")} pageSize={historyPageSize} pageSizeBusy={historyView.loading} onPageSizeChange={size => { setHistoryPageSize(size); setHistoryOffset(0); }} statusOptions={[{ value: "PASSED", label: "PASSED" }, { value: "FAILED", label: "FAILED" }, { value: "COMPLETED", label: "COMPLETED" }, { value: "AUTOMATION_ERROR", label: "AUTOMATION_ERROR" }]} />
        {historyView.error && <p role="alert" className="field-error">{historyView.error}</p>}
        <div className="table-wrap" aria-busy={historyView.loading}><table><thead><tr><th>Waktu</th><th>Service</th><th>HTTP</th><th>Hasil</th><th>Aksi</th></tr></thead><tbody>
          {historyView.runs.map(run => { const context = runContext(run); const transport = runTransportError(run); return <tr key={run.id} className={transport ? "history-error-row" : ""}><td>{new Date(run.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}<span className="cell-caption">{operatorLabel(run).text}</span></td><td>{String(context.method || "")} {String(context.service || "—")}<span className="cell-caption">{String(context.endpoint || "—")}</span>{!!context.scenarioName && <span className="cell-caption">{String(context.scenarioName)}</span>}</td><td>{run.http_status ?? "—"}<span className="cell-caption">{run.duration_ms ?? 0} ms</span></td><td><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status}</span>{transport && <span className="cell-caption history-transport-error">{transport.code ? `${transport.code} · ` : ""}{transport.text}</span>}</td><td><div className="history-row-actions"><IconButton action="download" label={`Unduh bukti ${String(context.service || run.id)}`} onClick={() => void downloadEvidence(run)} /><IconButton action="detail" label={`Detail testing ${String(context.service || run.id)}`} onClick={() => setSelectedRun(run)} /></div></td></tr>; })}
        </tbody></table>{!historyView.runs.length && <p className="empty-note">{historyView.loading ? "Memuat…" : "Belum ada history."}</p>}</div>
        <HistoryPager offset={historyOffset} pageSize={historyPageSize} total={historyView.total} loading={historyView.loading} onOffset={setHistoryOffset} />
      </div>}
    </section>
    <AppModal open={docsOpen && !!selected} title={selected?.name ?? "Dokumentasi service"} description="Spesifikasi request" onClose={() => setDocsOpen(false)} size="xl">
      {selected && <ApiServiceDocumentation service={selected} showSwagger onTryScenario={sending ? undefined : id => { setScenarioId(id); setResult(null); setDocsOpen(false); }} />}
    </AppModal>
    <AppModal open={!!selectedRun} title="Detail diagnosis" description={selectedRun ? `${String(runContext(selectedRun).method || "")} ${String(runContext(selectedRun).service || selectedRun.notes)}` : undefined} onClose={() => setSelectedRun(null)} size="xl" footer={selectedRun ? <div className="history-detail-actions"><button type="button" className="secondary-button" onClick={() => void downloadEvidence(selectedRun)}>Unduh bukti</button><button type="button" className="primary-button" onClick={() => setSelectedRun(null)}>Selesai</button></div> : undefined}>
      {selectedRun && <><HistoryScenario run={selectedRun} /><ApiRequestDiagnostics data={diagnosticFromRun(selectedRun)} /><details className="json-fold"><summary>Response tersimpan</summary><pre className="snippet-code">{JSON.stringify(selectedRun.response, null, 2)}</pre></details></>}
    </AppModal>
  </div>;
}

function ResponseBody({ text }: { text: string }) {
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { pretty = text; }
  return <pre className="snippet-code workspace-response-body">{pretty || "Tidak ada body."}</pre>;
}

function HistoryScenario({ run }: { run: Run }) {
  const scenario = runContext(run).scenario;
  if (!object(scenario)) return null;
  const checks = object(run.request) && Array.isArray(run.request.checks) ? run.request.checks.filter(object) : [];
  return <section className="service-doc-card">
    <h3>{String(scenario.name)} · {scenario.kind === "negative" ? "Negatif" : "Positif"}</h3>
    <p>{String(scenario.description)}</p>
    {checks.map((check, index) => <div className="workspace-check" key={index}><strong>{String(check.name)}</strong> {String(check.detail)}</div>)}
  </section>;
}
