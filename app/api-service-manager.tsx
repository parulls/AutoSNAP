"use client";

import { navigateTabs } from "./tabs";
import Button from "./button";
import { useCallback, useEffect, useRef, useState } from "react";
import AppModal from "./app-modal";
import IconButton from "./icon-button";
import ApiServiceImportModal from "./api-service-import-modal";
import ApiServiceDocumentation, { type RequestHeaderField } from "./api-service-documentation";
import ScenarioForm, { ScenarioTable, emptyScenarioDraft, scenarioDraftFrom, type Scenario, type ScenarioDraft } from "./service-scenarios";
import PaginationBar from "./pagination-bar";
import DataTable from "./data-table";
import ConfirmDialog from "./confirm-dialog";
import type { Api } from "./model";

type HeaderDraft = { id: string; name: string; description: string; value: string; required: boolean; editable: boolean; sensitive: boolean; configured?: boolean };
type SignatureDraft = { fn: string; mode: string; encoding: string; header: string; signerPath: string };
type ParamDraft = { name: string; in: "query" | "path"; dataType: string; required: boolean; defaultValue: string; description: string; editable: boolean };
type AuthHeader = { name: string; value: string; configured?: boolean };
type ScriptDraft = { fn: string; header: string; payload: string; secret: string; variable?: string; basePath?: string; secretConfigured?: boolean };
type ResponseCodeDraft = { httpStatus: string; code: string; message: string; description: string };
type ServiceConfig = {
  headers: HeaderDraft[];
  parameters: ParamDraft[];
  body: { mode: string; template: string; editable: boolean };
  auth: { type: string; username: string; password: string; token: string; header: string; in: "header" | "query"; passwordConfigured?: boolean; tokenConfigured?: boolean; headers: AuthHeader[] };
  scripts: ScriptDraft[];
  preRequest: string;
  testScript: string;
  response: { scenarios: Scenario[]; expectedHttpStatus: string; expectedResponseCode: string; schema: string; requiredFields: string; responseCodes: ResponseCodeDraft[] };
  signature: SignatureDraft;
};
type ServiceRow = {
  id: string; code: string; name: string; method: string; endpoint: string; active: boolean;
  updatedAt?: string;
  config?: Omit<ServiceConfig, "body" | "response"> & {
    authType?: string;
    requestHeaders?: RequestHeaderField[];
    body: ServiceConfig["body"];
    response: { scenarios?: Scenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; schema: string; requiredFields: string[] | string; responseCodes?: Array<Omit<ResponseCodeDraft, "httpStatus"> & { httpStatus: number | null }> };
    credential?: Record<string, unknown>;
  };
};

const emptyConfig = (): ServiceConfig => ({
  headers: [],
  parameters: [],
  body: { mode: "none", template: "", editable: true },
  auth: { type: "none", username: "", password: "", token: "", header: "X-API-KEY", in: "header", headers: [] },
  scripts: [],
  preRequest: "",
  testScript: "",
  response: { scenarios: [], expectedHttpStatus: "", expectedResponseCode: "", schema: "", requiredFields: "", responseCodes: [] },
  signature: { fn: "none", mode: "function", encoding: "base64", header: "X-SIGNATURE", signerPath: "" },
});

const listText = (value: string[] | string | undefined) => Array.isArray(value) ? value.join(", ") : String(value ?? "");
const headerIdPattern = /^(?:legacy:[a-z0-9-]{1,80}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const headerNamePattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function headerId(item: { id?: string; name?: string }) {
  const id = String(item.id ?? "").trim();
  if (headerIdPattern.test(id)) return id;
  const name = String(item.name ?? "").trim().toLowerCase();
  return name ? `legacy:${name}` : crypto.randomUUID();
}

function fromRow(row: ServiceRow): ServiceConfig {
  const config = row.config ?? emptyConfig();
  return {
    headers: (config.headers ?? []).map(item => ({ id: headerId(item), name: item.name ?? "", description: item.description ?? "", value: item.value ?? "", required: !!item.required, editable: item.editable !== false, sensitive: !!item.sensitive, configured: item.configured })),
    parameters: (config.parameters ?? []).map(item => ({ ...item, in: item.in === "path" ? "path" : "query" })),
    body: { mode: config.body?.mode ?? "none", template: config.body?.template ?? "", editable: config.body?.editable !== false },
    auth: { type: config.auth?.type ?? "none", username: config.auth?.username ?? "", password: "", token: "", header: config.auth?.header || "X-API-KEY", in: config.auth?.in === "query" ? "query" : "header", passwordConfigured: config.auth?.passwordConfigured, tokenConfigured: config.auth?.tokenConfigured, headers: config.auth?.headers ?? [] },
    scripts: config.scripts ?? [],
    preRequest: config.preRequest ?? "",
    testScript: config.testScript ?? "",
    response: {
      scenarios: config.response?.scenarios ?? [],
      expectedHttpStatus: config.response?.expectedHttpStatus == null ? "" : String(config.response.expectedHttpStatus),
      expectedResponseCode: config.response?.expectedResponseCode ?? "",
      schema: config.response?.schema ?? "",
      requiredFields: listText(config.response?.requiredFields),
      responseCodes: (config.response?.responseCodes ?? []).map(item => ({ ...item, httpStatus: item.httpStatus == null ? "" : String(item.httpStatus) })),
    },
    signature: config.signature ?? emptyConfig().signature,
  };
}

export default function ApiServiceManager({ api, setError, setNotice }: { api: Api; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const requestNumber = useRef(0);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [detail, setDetail] = useState<ServiceRow | null>(null);
  const [editorError, setEditorError] = useState("");
  const [editor, setEditor] = useState<ServiceRow | "new" | null>(null);
  const [tab, setTab] = useState<"Request Header" | "Request Body" | "Skenario">("Request Header");
  const [editingHeader, setEditingHeader] = useState<string | null>(null);
  const [scenarioError, setScenarioError] = useState("");
  const [scenarioEditor, setScenarioEditor] = useState<{ id: string | null; draft: ScenarioDraft } | null>(null);
  const [pendingService, setPendingService] = useState<ServiceRow | null>(null);
  const [pendingHeader, setPendingHeader] = useState<HeaderDraft | null>(null);
  const [pendingScenario, setPendingScenario] = useState<Scenario | null>(null);
  const [info, setInfo] = useState({ code: "", name: "", method: "POST", endpoint: "", active: true });
  const [config, setConfig] = useState<ServiceConfig>(emptyConfig());
  const editorRef = useRef<ServiceRow | "new" | null>(null);

  const invalidateLoad = useCallback(() => { requestNumber.current++; }, []);
  const load = useCallback(async () => {
    const request = ++requestNumber.current;
    setLoading(true);
    try {
      const data = await api("workspaceAdminList", { page, pageSize: 20, status, search });
      if (request !== requestNumber.current) return;
      setTotal(Number(data.total ?? (data.services as ServiceRow[])?.length ?? 0));
      if (data.page) setPage(Number(data.page));
      setServices((data.services as ServiceRow[]) ?? []);
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }, [api,page,search,status]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(error => setError((error as Error).message)); }, 200);
    return () => { window.clearTimeout(timer); invalidateLoad(); };
  }, [load, setError, invalidateLoad]);

  function open(row: ServiceRow | "new") {
    editorRef.current = row;
    setEditorError("");
    setEditor(row);
    setTab("Request Header");
    setEditingHeader(null);
    setScenarioEditor(null);
    setScenarioError("");
    setInfo(row === "new" ? { code: "", name: "", method: "POST", endpoint: "", active: true } : { code: row.code, name: row.name, method: row.method, endpoint: row.endpoint, active: row.active });
    setConfig(row === "new" ? emptyConfig() : fromRow(row));
  }

  async function save() {
    setEditorError("");
    const code = info.code.trim();
    if (!info.name.trim()) { setEditorError("Nama service wajib diisi."); return; }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(code)) { setEditorError("Kode service harus 2–64 karakter: huruf, angka, titik, garis bawah, atau tanda hubung."); return; }
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(info.method)) { setEditorError("Method harus GET, POST, PUT, PATCH, atau DELETE."); return; }
    if (!info.endpoint.trim()) { setEditorError("Endpoint wajib diisi."); return; }
    const headerNames = config.headers.map(row => row.name.trim());
    if (headerNames.some(name => !name)) { setEditorError("Nama parameter header wajib diisi."); return; }
    if (headerNames.some(name => !headerNamePattern.test(name))) { setEditorError("Nama parameter header mengandung karakter yang tidak valid."); return; }
    if (new Set(headerNames.map(name => name.toLowerCase())).size !== headerNames.length) { setEditorError("Nama parameter header dobel."); return; }
    const invalidScenario = config.response.scenarios.find(row => !row.name.trim() || !/^\d{3}$/.test(String(row.httpStatus)) || Number(row.httpStatus) < 100 || Number(row.httpStatus) > 599);
    if (invalidScenario) { setEditorError("Setiap skenario wajib memiliki nama dan Expected HTTP 100–599."); return; }
    if (config.body.mode === "json" && config.body.template.trim()) {
      try { JSON.parse(config.body.template); } catch { setEditorError("Template body harus berupa JSON yang valid."); return; }
    }
    setBusy(true);
    try {
      await api("workspaceAdminSave", {
        id: editor && editor !== "new" ? editor.id : undefined,
        expectedVersion: editor && editor !== "new" ? editor.updatedAt : undefined,
        ...info,
        config: {
          headers: config.headers.filter(row => row.name.trim()).map(row => ({ id: row.id, name: row.name.trim(), description: row.description.trim(), source: "" })),
          body: config.body,
          response: {
            scenarios: config.response.scenarios.map(row => ({
              id: row.id,
              name: row.name.trim(),
              httpStatus: Number(row.httpStatus),
              configuredValueIds: row.configuredValueIds,
              values: row.values,
            })),
          },
        },
      });
      editorRef.current = null;
      setEditor(null);
      await load();
      setNotice("Service disimpan.");
    } catch (error) { setEditorError((error as Error).message); }
    finally { setBusy(false); }
  }

  async function removeService(row: ServiceRow) {
    setBusy(true);
    try {
      await api("workspaceAdminDelete", { id: row.id });
      await load();
      setNotice("Service dihapus.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  function namedHeaders() {
    return config.headers.filter(row => row.name.trim()).map(row => ({ id: row.id, name: row.name.trim(), description: row.description.trim(), sensitive: row.sensitive }));
  }
  function addHeader() {
    const id = crypto.randomUUID();
    setEditingHeader(id);
    setConfig({ ...config, headers: [...config.headers, { id, name: "", description: "", value: "", required: false, editable: true, sensitive: false }] });
  }
  function updateHeader(id: string, patch: Partial<HeaderDraft>) {
    setConfig({ ...config, headers: config.headers.map(row => row.id === id ? { ...row, ...patch } : row) });
  }
  function removeHeader(row: HeaderDraft) {
    setPendingHeader(null);
    setConfig({
      ...config,
      headers: config.headers.filter(item => item.id !== row.id),
      response: {
        ...config.response,
        scenarios: config.response.scenarios.map(scenario => {
          const values = { ...(scenario.values ?? {}) };
          delete values[row.id];
          return { ...scenario, values };
        }),
      },
    });
  }
  function commitScenario() {
    if (!scenarioEditor) return;
    const name = scenarioEditor.draft.name.trim();
    const statusText = scenarioEditor.draft.httpStatus.trim();
    const status = Number(statusText);
    if (!name) { setScenarioError("Nama skenario wajib diisi."); return; }
    if (!/^\d{3}$/.test(statusText) || status < 100 || status > 599) { setScenarioError("Expected HTTP harus 100–599."); return; }
    const values = Object.fromEntries(Object.entries(scenarioEditor.draft.values).filter(([, value]) => value.trim()));
    const next = { id: scenarioEditor.id ?? crypto.randomUUID(), name, httpStatus: status, values, configuredValueIds: scenarioEditor.draft.configuredValueIds };
    setConfig({
      ...config,
      response: {
        ...config.response,
        scenarios: scenarioEditor.id
          ? config.response.scenarios.map(row => row.id === scenarioEditor.id ? { ...row, ...next } : row)
          : [...config.response.scenarios, next],
      },
    });
    setEditorError("");
    setScenarioError("");
    setScenarioEditor(null);
  }


  const detailConfig = detail ? fromRow(detail) : null;
  return <div className="service-admin">
    <DataTable
      columns={["SERVICE", "DETAIL", "STATUS", "AKSI"]}
      busy={loading}
      empty={search || status ? "Tidak ada service yang cocok." : "Belum ada service."}
      hasRows={services.length > 0}
      footer={<PaginationBar page={page} pageSize={20} total={total} busy={loading} onPageChange={setPage} />}
      search={<div className="toolbar-row">
        <label className="form-field grow"><span>Cari</span><input aria-label="Cari service" value={search} onChange={event => { setPage(1); setSearch(event.target.value); }} placeholder="Nama atau detail" /></label>
        <label className="form-field"><span>Status</span><select aria-label="Filter status service" value={status} onChange={event => { setPage(1); setStatus(event.target.value); }}><option value="">Semua</option><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select></label>
        <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => setImportOpen(true)}>Impor Postman</button>
        <IconButton action="refresh" disabled={loading || busy} label="Refresh Service API Workspace" onClick={() => void load().catch(error => setError((error as Error).message))} />
        <IconButton action="add" tone="primary" disabled={loading || busy} label="Tambah service" onClick={() => open("new")} />
      </div>}
    >
      {services.map(row => <tr key={row.id}><td><strong>{row.name}</strong><span className="cell-caption">{row.code}</span></td><td><span className={`method-label method-${row.method.toLowerCase()}`}>{row.method}</span> <span className="cell-caption service-endpoint-cell">{row.endpoint}</span></td><td><span className={`status-badge ${row.active ? "passed" : ""}`}>{row.active ? "Aktif" : "Nonaktif"}</span></td><td><div className="inline-actions"><IconButton action="detail" label={`Detail ${row.name}`} onClick={() => setDetail(row)} /><IconButton action="edit" label={`Edit ${row.name}`} onClick={() => open(row)} /><IconButton action="delete" tone="danger" label={`Hapus ${row.name}`} onClick={() => setPendingService(row)} /></div></td></tr>)}
    </DataTable>

    <AppModal open={!!detail} title={detail?.name ?? "Detail service"} description={detail?.code} onClose={() => setDetail(null)} size="xl" className="service-detail-modal" footer={<button type="button" className="primary-button" onClick={() => setDetail(null)}>Selesai</button>}>
      {detail && detailConfig && <ApiServiceDocumentation service={{ ...detail, headers: detail.config?.requestHeaders ?? detailConfig.headers.map(header => ({ name: header.name, value: header.value, required: header.required, editable: header.editable, sensitive: header.sensitive, description: header.description })), parameters: detailConfig.parameters, body: detailConfig.body, authType: detail.config?.authType ?? detailConfig.auth.type, authHeader: detailConfig.auth.header, authIn: detailConfig.auth.in, scripts: detailConfig.scripts, response: detailConfig.response }} />}
    </AppModal>

    <AppModal open={!!editor} title={editor && editor !== "new" ? "Edit service" : "Service baru"} onClose={() => { if (!busy && !scenarioEditor) { editorRef.current = null; setEditor(null); } }} busy={busy} size="xl" className="service-editor-modal" footer={<><button type="button" className="secondary-button" disabled={busy} onClick={() => { editorRef.current = null; setEditor(null); }}>Batal</button><Button busy={busy} onClick={() => void save()}>Simpan</Button></>}>
      {editorError && <p className="form-error" role="alert">{editorError}</p>}
      <div className="form-grid">
        <label className="form-field"><span>Nama *</span><input required value={info.name} maxLength={120} onChange={event => setInfo({ ...info, name: event.target.value })} /></label>
        <label className="form-field"><span>Kode *</span><input required value={info.code} maxLength={64} onChange={event => setInfo({ ...info, code: event.target.value })} placeholder="balance-inquiry" /></label>
        <label className="form-field"><span>Method *</span><select required aria-label="Method service" value={info.method} onChange={event => setInfo({ ...info, method: event.target.value })}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => <option key={method}>{method}</option>)}</select></label>
        <label className="form-field wide"><span>Endpoint *</span><input required value={info.endpoint} onChange={event => setInfo({ ...info, endpoint: event.target.value })} placeholder="https://host/path/{id}" /></label>
        <label className="check-row compact"><input type="checkbox" checked={info.active} onChange={event => setInfo({ ...info, active: event.target.checked })} /><span>Aktif</span></label>
      </div>
      <p className="helper form-footnote">* wajib diisi</p>
      <div className="tabs service-editor-tabs" role="tablist" onKeyDown={navigateTabs} aria-label="Konfigurasi service">{(["Request Header", "Request Body", "Skenario"] as const).map(item => <button key={item} type="button" role="tab" tabIndex={tab === item ? 0 : -1} aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div>
      {tab === "Request Header" && <div className="service-header-editor">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Nama parameter</th><th>Deskripsi</th><th>Aksi</th></tr></thead>
            <tbody>
              {config.headers.map(row => <tr key={row.id}>
                {editingHeader === row.id ? <>
                  <td><input aria-label="Nama parameter" required autoFocus value={row.name} placeholder="X-TIMESTAMP" onChange={event => updateHeader(row.id, { name: event.target.value })} /></td>
                  <td><input aria-label={`Deskripsi ${row.name || "parameter"}`} value={row.description} placeholder="Opsional" onChange={event => updateHeader(row.id, { description: event.target.value })} /></td>
                </> : <>
                  <td>{row.name || "-"}</td>
                  <td>{row.description || "-"}</td>
                </>}
                <td><div className="inline-actions">
                  <IconButton action="edit" label={`Edit parameter ${row.name || ""}`} onClick={() => setEditingHeader(row.id)} />
                  <IconButton action="delete" tone="danger" label={`Hapus parameter ${row.name || ""}`} onClick={() => setPendingHeader(row)} />
                </div></td>
              </tr>)}
            </tbody>
          </table>
          {!config.headers.length && <p className="empty-note">Belum ada request header.</p>}
        </div>
        <Button variant="secondary" onClick={addHeader}>Tambah parameter</Button>
      </div>}
      {tab === "Request Body" && <div className="form-grid">
        <label className="form-field"><span>Jenis</span><select aria-label="Jenis body" value={config.body.mode} onChange={event => setConfig({ ...config, body: { ...config.body, mode: event.target.value } })}><option value="none">Tidak ada</option><option value="json">JSON</option><option value="raw">Raw</option></select></label>
        {config.body.mode !== "none" &&
        <label className="form-field wide"><span>Template</span><textarea aria-label="Template" className="json-editor" spellCheck={false} value={config.body.template} onChange={event => setConfig({ ...config, body: { ...config.body, template: event.target.value } })} /></label>}
      </div>}
      {tab === "Skenario" && <div className="service-scenario-editor">
        <ScenarioTable rows={config.response.scenarios} onEdit={row => { setScenarioError(""); setScenarioEditor({ id: row.id, draft: scenarioDraftFrom(row, namedHeaders()) }); }} onDelete={setPendingScenario} />
        <Button onClick={() => { if (config.headers.some(row => !row.name.trim())) { setEditorError("Isi nama parameter header sebelum menambah skenario."); return; } setEditorError(""); setScenarioError(""); setScenarioEditor({ id: null, draft: emptyScenarioDraft(namedHeaders()) }); }}>Tambah skenario</Button>
      </div>}
    </AppModal>
    <AppModal open={!!scenarioEditor} layer="nested" labelledBy="scenario-form-title" title={scenarioEditor?.id ? "Edit skenario" : "Tambah skenario"} onClose={() => setScenarioEditor(null)} size="lg" className="scenario-editor-modal" footer={<><button type="button" className="secondary-button" onClick={() => setScenarioEditor(null)}>Batal</button><button type="button" className="primary-button" onClick={commitScenario}>Simpan</button></>}>
      {scenarioError && <p className="form-error" role="alert">{scenarioError}</p>}
      {scenarioEditor && <ScenarioForm headers={namedHeaders()} value={scenarioEditor.draft} onChange={draft => { setScenarioError(""); setScenarioEditor({ ...scenarioEditor, draft }); }} />}
    </AppModal>
    <ApiServiceImportModal open={importOpen} api={api} onClose={() => setImportOpen(false)} onImported={load} />
    {pendingService && <ConfirmDialog title="Konfirmasi Hapus" subject={pendingService.name} message={`Hapus ${pendingService.name}? History testing tetap tersimpan.`} busy={busy} onCancel={() => { if (!busy) setPendingService(null); }} onConfirm={() => void removeService(pendingService).then(() => setPendingService(null))} />}
    {pendingHeader && <ConfirmDialog title="Konfirmasi Hapus" subject={pendingHeader.name || "Parameter"} message={config.response.scenarios.some(scenario => (scenario.values?.[pendingHeader.id] ?? "").trim()) ? `Hapus ${pendingHeader.name || "parameter"}? Nilai bawaan pada skenario ikut terhapus.` : `Hapus parameter ${pendingHeader.name || "ini"}?`} onCancel={() => setPendingHeader(null)} onConfirm={() => removeHeader(pendingHeader)} />}
    {pendingScenario && <ConfirmDialog title="Konfirmasi Hapus" subject={pendingScenario.name} message={`Hapus skenario ${pendingScenario.name || "ini"}?`} onCancel={() => setPendingScenario(null)} onConfirm={() => { setConfig(current => ({ ...current, response: { ...current.response, scenarios: current.response.scenarios.filter(item => item.id !== pendingScenario.id) } })); setPendingScenario(null); }} />}
  </div>;
}
