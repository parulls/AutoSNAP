"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import AppModal from "./app-modal";
import IconButton from "./icon-button";
import ApiServiceImportModal from "./api-service-import-modal";
import ApiServiceDocumentation, { type RequestHeaderField } from "./api-service-documentation";
import ScenarioEditor, { type Scenario } from "./service-scenarios";
import ServiceScriptEditor from "./service-script-editor";
import { assertionsFromTestScript, bodyPathsFromScript, deriveBeforeScripts } from "./service-script";
import OptionalFields from "./optional-fields";
import DataTable from "./data-table";
import type { Api } from "./model";

type HeaderDraft = { name: string; value: string; required: boolean; editable: boolean; sensitive: boolean; configured?: boolean };
type ParamDraft = { name: string; in: "query" | "path"; dataType: string; required: boolean; defaultValue: string; description: string; editable: boolean };
type AuthHeader = { name: string; value: string; configured?: boolean };
type ScriptDraft = { fn: string; header: string; payload: string; secret: string; variable?: string; basePath?: string; secretConfigured?: boolean };
type ResponseCodeDraft = { httpStatus: string; code: string; message: string; description: string };
type ServiceConfig = {
  headers: HeaderDraft[];
  parameters: ParamDraft[];
  body: { mode: string; template: string; editable: boolean; requiredFields: string; readOnlyFields: string };
  auth: { type: string; username: string; password: string; token: string; header: string; in: "header" | "query"; passwordConfigured?: boolean; tokenConfigured?: boolean; headers: AuthHeader[] };
  scripts: ScriptDraft[];
  preRequest: string;
  testScript: string;
  response: { scenarios: Scenario[]; expectedHttpStatus: string; expectedResponseCode: string; schema: string; requiredFields: string; responseCodes: ResponseCodeDraft[] };
};
type ServiceRow = {
  id: string; code: string; name: string; description: string; category: string; method: string; endpoint: string; active: boolean;
  config?: Omit<ServiceConfig, "body" | "response"> & {
    requestHeaders?: RequestHeaderField[];
    body: Omit<ServiceConfig["body"], "requiredFields" | "readOnlyFields"> & { requiredFields: string[] | string; readOnlyFields: string[] | string };
    response: { scenarios?: Scenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; schema: string; requiredFields: string[] | string; responseCodes?: Array<Omit<ResponseCodeDraft, "httpStatus"> & { httpStatus: number | null }> };
  };
};

const emptyConfig = (): ServiceConfig => ({
  headers: [],
  parameters: [],
  body: { mode: "none", template: "", editable: true, requiredFields: "", readOnlyFields: "" },
  auth: { type: "none", username: "", password: "", token: "", header: "X-API-KEY", in: "header", headers: [] },
  scripts: [],
  preRequest: "",
  testScript: "",
  response: { scenarios: [], expectedHttpStatus: "", expectedResponseCode: "", schema: "", requiredFields: "", responseCodes: [] },
});

const listText = (value: string[] | string | undefined) => Array.isArray(value) ? value.join(", ") : String(value ?? "");

function fromRow(row: ServiceRow): ServiceConfig {
  const config = row.config ?? emptyConfig();
  return {
    headers: config.headers ?? [],
    parameters: (config.parameters ?? []).map(item => ({ ...item, in: item.in === "path" ? "path" : "query" })),
    body: { mode: config.body?.mode ?? "none", template: config.body?.template ?? "", editable: config.body?.editable !== false, requiredFields: listText(config.body?.requiredFields), readOnlyFields: listText(config.body?.readOnlyFields) },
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
  };
}

export default function ApiServiceManager({ api, setError, setNotice }: { api: Api; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [detail, setDetail] = useState<ServiceRow | null>(null);
  const [editorError, setEditorError] = useState("");
  const [editor, setEditor] = useState<ServiceRow | "new" | null>(null);
  const [tab, setTab] = useState<"Params" | "Authorization" | "Headers" | "Body" | "Script" | "Setting">("Params");
  const [info, setInfo] = useState({ code: "", name: "", description: "", category: "", method: "POST", endpoint: "", active: true });
  const [config, setConfig] = useState<ServiceConfig>(emptyConfig());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("workspaceAdminList", {});
      setServices((data.services as ServiceRow[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(error => setError((error as Error).message)); }, 200);
    return () => window.clearTimeout(timer);
  }, [load, setError]);

  function open(row: ServiceRow | "new") {
    setEditorError("");
    setEditor(row);
    setTab("Params");
    setInfo(row === "new" ? { code: "", name: "", description: "", category: "", method: "POST", endpoint: "", active: true } : { code: row.code, name: row.name, description: row.description, category: row.category, method: row.method, endpoint: row.endpoint, active: row.active });
    setConfig(row === "new" ? emptyConfig() : fromRow(row));
  }

  async function save() {
    setEditorError("");
    const code = info.code.trim();
    if (!info.name.trim()) { setEditorError("Nama service wajib diisi."); return; }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(code)) { setEditorError("Kode service harus 2–64 karakter: huruf, angka, titik, garis bawah, atau tanda hubung."); return; }
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(info.method)) { setEditorError("Method harus GET, POST, PUT, PATCH, atau DELETE."); return; }
    if (!info.endpoint.trim()) { setEditorError("Endpoint wajib diisi."); return; }
    if (config.headers.some(row => !row.name.trim())) { setEditorError("Nama header wajib diisi."); return; }
    if (config.parameters.some(row => !row.name.trim())) { setEditorError("Nama parameter wajib diisi."); return; }
    if (info.active && config.auth.type === "basic" && !config.auth.password.trim() && !config.auth.passwordConfigured) { setEditorError("Password wajib diisi agar service dapat diaktifkan."); return; }
    if (info.active && config.auth.type === "apikey" && !config.auth.token.trim() && !config.auth.tokenConfigured) { setEditorError("API key wajib diisi agar service dapat diaktifkan."); return; }
    if (info.active && config.auth.type === "custom" && config.auth.headers.some(row => row.name.trim() && !row.value.trim() && !row.configured)) { setEditorError("Nilai header auth wajib diisi agar service dapat diaktifkan."); return; }
    if (info.active && config.scripts.some(row => ["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(row.fn) && !row.secret.trim() && !row.secretConfigured)) { setEditorError("Kredensial script wajib diisi agar service dapat diaktifkan."); return; }
    if (config.body.mode === "json" && config.body.template.trim()) {
      try { JSON.parse(config.body.template); } catch { setEditorError("Template body harus berupa JSON yang valid."); return; }
    }
    if (config.response.expectedHttpStatus && (!/^\d{3}$/.test(config.response.expectedHttpStatus) || Number(config.response.expectedHttpStatus) < 100 || Number(config.response.expectedHttpStatus) > 599)) { setEditorError("Expected HTTP harus bernilai 100–599."); return; }
    const invalidResponseCode = config.response.responseCodes.find(row => !row.code.trim() || !row.message.trim() || (row.httpStatus && (!/^\d{3}$/.test(row.httpStatus) || Number(row.httpStatus) < 100 || Number(row.httpStatus) > 599)));
    if (invalidResponseCode) { setEditorError("Setiap daftar response code wajib memiliki code, message, dan HTTP 100–599 jika diisi."); return; }
    if (config.response.schema.trim()) {
      try { const schema = JSON.parse(config.response.schema); if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error(); }
      catch { setEditorError("Response schema harus berupa object JSON yang valid."); return; }
    }
    setBusy(true);
    try {
      const fields = (value: string) => value.split(",").map(item => item.trim()).filter(Boolean);
      await api("workspaceAdminSave", {
        id: editor && editor !== "new" ? editor.id : undefined,
        ...info,
        config: {
          ...config,
          headers: config.headers.filter(row => row.name.trim()),
          parameters: config.parameters.filter(row => row.name.trim()),
          auth: { ...config.auth, headers: config.auth.headers.filter(row => row.name.trim()) },
          scripts: config.scripts.filter(row => row.header.trim() || row.fn),
          body: { ...config.body, requiredFields: fields(config.body.requiredFields), readOnlyFields: fields(config.body.readOnlyFields) },
          response: {
            ...config.response,
            expectedHttpStatus: config.response.expectedHttpStatus || null,
            requiredFields: fields(config.response.requiredFields),
            responseCodes: config.response.responseCodes.map(row => ({ ...row, httpStatus: row.httpStatus || null })),
          },
        },
      });
      setEditor(null);
      await load();
      setNotice("Service disimpan.");
    } catch (error) { setEditorError((error as Error).message); }
    finally { setBusy(false); }
  }

  async function act(action: "workspaceAdminDuplicate" | "workspaceAdminDelete", row: ServiceRow) {
    if (action === "workspaceAdminDelete" && !window.confirm(`Hapus ${row.name}? History testing tetap tersimpan.`)) return;
    setBusy(true);
    try {
      await api(action, { id: row.id });
      await load();
      setNotice(action === "workspaceAdminDelete" ? "Service dihapus." : "Service diduplikasi.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  const categories = [...new Set(services.map(item => item.category).filter(Boolean))];
  const visible = services.filter(row => (!category || row.category === category) && (status === "" || (status === "active") === row.active) && (!search || `${row.name} ${row.code} ${row.endpoint}`.toLowerCase().includes(search.toLowerCase())));
  const detailConfig = detail ? fromRow(detail) : null;
  return <div className="service-admin">
    <DataTable
      columns={["SERVICE", "DETAIL", "STATUS", "AKSI"]}
      busy={loading}
      empty={search || category || status ? "Tidak ada service yang cocok." : "Belum ada service."}
      hasRows={visible.length > 0}
      search={<div className="toolbar-row">
        <label className="form-field grow"><span>Cari</span><input aria-label="Cari service" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nama atau detail" /></label>
        <label className="form-field"><span>Kategori</span><select aria-label="Filter kategori" value={category} onChange={event => setCategory(event.target.value)}><option value="">Semua</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
        <label className="form-field"><span>Status</span><select aria-label="Filter status service" value={status} onChange={event => setStatus(event.target.value)}><option value="">Semua</option><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select></label>
        <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => setImportOpen(true)}>Impor Postman</button>
        <IconButton action="refresh" disabled={loading || busy} label="Refresh Service API Workspace" onClick={() => void load().catch(error => setError((error as Error).message))} />
        <IconButton action="add" tone="primary" disabled={loading || busy} label="Tambah service" onClick={() => open("new")} />
      </div>}
    >
      {visible.map(row => <tr key={row.id}><td><strong>{row.name}</strong><span className="cell-caption">{row.code}{row.category ? ` · ${row.category}` : ""}</span></td><td><span className={`method-label method-${row.method.toLowerCase()}`}>{row.method}</span> <span className="cell-caption service-endpoint-cell">{row.endpoint}</span></td><td><span className={`status-badge ${row.active ? "passed" : ""}`}>{row.active ? "Aktif" : "Nonaktif"}</span></td><td><div className="inline-actions"><IconButton action="detail" label={`Detail ${row.name}`} onClick={() => setDetail(row)} /><IconButton action="edit" label={`Edit ${row.name}`} onClick={() => open(row)} /><button type="button" className="secondary-button" onClick={() => void act("workspaceAdminDuplicate", row)}>Duplikat</button><IconButton action="delete" tone="danger" label={`Hapus ${row.name}`} onClick={() => void act("workspaceAdminDelete", row)} /></div></td></tr>)}
    </DataTable>

    <AppModal open={!!detail} title={detail?.name ?? "Detail service"} description={detail ? [detail.code, detail.category].filter(Boolean).join(" · ") : undefined} onClose={() => setDetail(null)} size="xl" className="service-detail-modal" footer={<button type="button" className="primary-button" onClick={() => setDetail(null)}>Selesai</button>}>
      {detail && detailConfig && <ApiServiceDocumentation service={{ ...detail, headers: detail.config?.requestHeaders ?? detailConfig.headers, parameters: detailConfig.parameters, body: detailConfig.body, authType: detail.config?.requestHeaders?.some(h => h.source === "bearer") ? "bearer" : detailConfig.auth.type, authHeader: detailConfig.auth.header, authIn: detailConfig.auth.in, scripts: detailConfig.scripts, response: detailConfig.response }} />}
    </AppModal>

    <AppModal open={!!editor} title={editor && editor !== "new" ? "Edit service" : "Service baru"} onClose={() => { if (!busy) setEditor(null); }} busy={busy} size="xl" className="service-editor-modal" footer={<><button type="button" className="secondary-button" disabled={busy} onClick={() => setEditor(null)}>Batal</button><button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Menyimpan…" : "Simpan"}</button></>}>
      {editorError && <p className="form-error" role="alert">{editorError}</p>}
      <div className="form-grid">
        <label className="form-field"><span>Nama *</span><input required value={info.name} maxLength={120} onChange={event => setInfo({ ...info, name: event.target.value })} /></label>
        <label className="form-field"><span>Kode *</span><input required value={info.code} maxLength={64} onChange={event => setInfo({ ...info, code: event.target.value })} placeholder="balance-inquiry" /></label>
        <label className="form-field"><span>Method *</span><select required aria-label="Method service" value={info.method} onChange={event => setInfo({ ...info, method: event.target.value })}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => <option key={method}>{method}</option>)}</select></label>
        <label className="form-field wide"><span>Endpoint *</span><input required value={info.endpoint} onChange={event => setInfo({ ...info, endpoint: event.target.value })} placeholder="https://host/path/{id}" /></label>
        <label className="check-row compact"><input type="checkbox" checked={info.active} onChange={event => setInfo({ ...info, active: event.target.checked })} /><span>Aktif</span></label>

      </div>
      <p className="helper form-footnote">* wajib diisi</p>
      <div className="tabs service-editor-tabs" role="tablist" aria-label="Konfigurasi service">{(["Params", "Authorization", "Headers", "Body", "Script", "Setting"] as const).map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div>
      {tab === "Headers" && <FieldTable rows={config.headers} onChange={headers => setConfig({ ...config, headers })} empty="Belum ada header." add={() => setConfig({ ...config, headers: [...config.headers, { name: "", value: "", required: false, editable: true, sensitive: false }] })} render={(row, update, remove) => <>
        <label className="form-field"><span>Nama header *</span><input required value={row.name} placeholder="X-PARTNER-ID" onChange={event => update({ name: event.target.value })} /></label>
        {config.auth.type === "bearer" && row.name.trim().toLowerCase() === "authorization"
          ? <p className="helper">Access token diisi di Request API Workspace.</p>
          : <label className="form-field"><span>Nilai bawaan</span><input autoComplete="off" type={row.sensitive ? "password" : "text"} value={row.value} placeholder={row.configured ? "Tersimpan" : "Dapat diisi di request"} onChange={event => update({ value: event.target.value })} /></label>}
        <OptionalFields title="Aturan header">
          <Check label="Wajib" checked={row.required} onChange={required => update({ required })} />
          <Check label="Rahasia" checked={row.sensitive} onChange={sensitive => update({ sensitive })} />
        </OptionalFields>
        <IconButton action="delete" tone="danger" label="Hapus header" onClick={remove} />
      </>} />}
      {tab === "Params" && <FieldTable rows={config.parameters} onChange={parameters => setConfig({ ...config, parameters })} empty="Belum ada parameter." add={() => setConfig({ ...config, parameters: [...config.parameters, { name: "", in: "query", dataType: "string", required: false, defaultValue: "", description: "", editable: true }] })} render={(row, update, remove) => <>
          <label className="form-field"><span>Nama parameter *</span><input required aria-label="Nama parameter" value={row.name} placeholder="accountNo" onChange={event => update({ name: event.target.value })} /></label>
          <label className="form-field"><span>Lokasi *</span><select required aria-label="Lokasi parameter" value={row.in} onChange={event => update({ in: event.target.value as "query" | "path" })}><option value="query">Query</option><option value="path">Path</option></select></label>
        <OptionalFields title="Aturan dan nilai default">
          <label className="form-field"><span>Tipe</span><select aria-label="Tipe parameter" value={row.dataType} onChange={event => update({ dataType: event.target.value })}><option value="string">string</option><option value="number">number</option><option value="integer">integer</option><option value="boolean">boolean</option></select></label>
          <label className="form-field"><span>Nilai default</span><input aria-label="Nilai default" value={row.defaultValue} placeholder="Default" onChange={event => update({ defaultValue: event.target.value })} /></label>
          <label className="form-field"><span>Deskripsi</span><input aria-label="Deskripsi parameter" value={row.description} placeholder="Keterangan" onChange={event => update({ description: event.target.value })} /></label>
        <Check label="Wajib" checked={row.required} onChange={required => update({ required })} />
        <Check label="Boleh diubah" checked={row.editable} onChange={editable => update({ editable })} />
        </OptionalFields>
        <IconButton action="delete" tone="danger" label="Hapus parameter" onClick={remove} />
      </>} />}
      {tab === "Body" && <div className="form-grid">
        <label className="form-field"><span>Jenis</span><select aria-label="Jenis body" value={config.body.mode} onChange={event => setConfig({ ...config, body: { ...config.body, mode: event.target.value } })}><option value="none">Tidak ada</option><option value="json">JSON</option><option value="raw">Raw</option></select></label>
        {config.body.mode !== "none" && <OptionalFields title="Template dan aturan body">
        <label className="form-field wide"><span>Template</span><textarea className="json-editor" spellCheck={false} value={config.body.template} onChange={event => setConfig({ ...config, body: { ...config.body, template: event.target.value } })} /></label>
        <label className="form-field"><span>Field wajib</span><input value={config.body.requiredFields} placeholder="accountNo, additionalInfo.nik" onChange={event => setConfig({ ...config, body: { ...config.body, requiredFields: event.target.value } })} /><small className="helper">Daftar kontrak. Mengosongkannya di API Workspace tetap terkirim.</small></label>
        <label className="form-field"><span>Field identitas</span><input value={config.body.readOnlyFields} placeholder="partnerServiceId, additionalInfo.clientid" onChange={event => setConfig({ ...config, body: { ...config.body, readOnlyFields: event.target.value } })} /><small className="helper">Penanda saja. Di API Workspace nilainya tetap bisa diubah dan ikut terkirim.</small></label>
        </OptionalFields>}
      </div>}
      {tab === "Authorization" && <div className="form-grid">
        <label className="form-field"><span>Jenis</span><select aria-label="Jenis autentikasi" value={config.auth.type} onChange={event => setConfig({ ...config, auth: { ...config.auth, type: event.target.value } })}><option value="none">No Auth</option><option value="basic">Basic</option><option value="bearer">Bearer</option><option value="apikey">API Key</option><option value="custom">Custom header</option></select></label>
        {config.auth.type === "basic" && <><label className="form-field"><span>Username</span><input value={config.auth.username} onChange={event => setConfig({ ...config, auth: { ...config.auth, username: event.target.value } })} /></label><label className="form-field"><span>Password{info.active && !config.auth.passwordConfigured ? " *" : ""}</span><input type="password" required={info.active && !config.auth.passwordConfigured} autoComplete="off" value={config.auth.password} placeholder={config.auth.passwordConfigured ? "Tersimpan" : ""} onChange={event => setConfig({ ...config, auth: { ...config.auth, password: event.target.value } })} /></label></>}
        {config.auth.type === "bearer"}
        {config.auth.type === "apikey" && <label className="form-field"><span>API key{info.active && !config.auth.tokenConfigured ? " *" : ""}</span><input type="password" required={info.active && !config.auth.tokenConfigured} autoComplete="off" value={config.auth.token} placeholder={config.auth.tokenConfigured ? "Tersimpan" : ""} onChange={event => setConfig({ ...config, auth: { ...config.auth, token: event.target.value } })} /></label>}
        {config.auth.type === "apikey" && <><label className="form-field"><span>Nama</span><input value={config.auth.header} onChange={event => setConfig({ ...config, auth: { ...config.auth, header: event.target.value } })} /></label><label className="form-field"><span>Lokasi</span><select aria-label="Lokasi API key" value={config.auth.in} onChange={event => setConfig({ ...config, auth: { ...config.auth, in: event.target.value as "header" | "query" } })}><option value="header">Header</option><option value="query">Query</option></select></label></>}
        {config.auth.type === "custom" && <div className="wide"><FieldTable rows={config.auth.headers} onChange={headers => setConfig({ ...config, auth: { ...config.auth, headers } })} empty="Belum ada header auth." add={() => setConfig({ ...config, auth: { ...config.auth, headers: [...config.auth.headers, { name: "", value: "" }] } })} render={(row, update, remove) => <>
          <input aria-label="Nama header auth" value={row.name} placeholder="X-SIGNATURE" onChange={event => update({ name: event.target.value })} />
          <input aria-label="Nilai header auth" type="password" autoComplete="off" value={row.value} placeholder={row.configured ? "Tersimpan" : ""} onChange={event => update({ value: event.target.value })} />
          <IconButton action="delete" tone="danger" label="Hapus header auth" onClick={remove} />
        </>} /></div>}
      </div>}
      {tab === "Script" && <ServiceScriptEditor
        key={editor && editor !== "new" ? editor.id : "new"}
        before={config.preRequest}
        after={config.testScript}
        rows={config.scripts}
        active={info.active}
        onBefore={text => {
          const scripts = deriveBeforeScripts(text, config.scripts, info.endpoint);
          const readOnly = [...new Set([...config.body.readOnlyFields.split(",").map(item => item.trim()).filter(Boolean), ...bodyPathsFromScript(text)])];
          setConfig({ ...config, preRequest: text, scripts, body: { ...config.body, readOnlyFields: readOnly.join(", ") } });
        }}
        onAfter={text => {
          const found = assertionsFromTestScript(text);
          setConfig({
            ...config,
            testScript: text,
            response: {
              ...config.response,
              expectedHttpStatus: found.expectedHttpStatus || config.response.expectedHttpStatus,
              expectedResponseCode: found.expectedResponseCode || config.response.expectedResponseCode,
            },
          });
        }}
        onSecret={(fn, header, secret) => setConfig({ ...config, scripts: config.scripts.map(row => row.fn === fn && row.header === header ? { ...row, secret } : row) })}
      />}
      {tab === "Setting" && <div className="form-grid">
        <ScenarioEditor rows={config.response.scenarios} onChange={scenarios => setConfig({ ...config, response: { ...config.response, scenarios } })} />
        <OptionalFields title="Informasi tambahan">
        <label className="form-field"><span>Kategori</span><input value={info.category} maxLength={80} onChange={event => setInfo({ ...info, category: event.target.value })} /></label>
        <label className="form-field wide"><span>Deskripsi</span><input value={info.description} maxLength={500} onChange={event => setInfo({ ...info, description: event.target.value })} /></label>
        </OptionalFields>
        <OptionalFields title="Kontrak response service">
        <label className="form-field"><span>Expected HTTP</span><input inputMode="numeric" value={config.response.expectedHttpStatus} onChange={event => setConfig({ ...config, response: { ...config.response, expectedHttpStatus: event.target.value } })} /></label>
        <label className="form-field"><span>Expected response code</span><input value={config.response.expectedResponseCode} placeholder="2000000" onChange={event => setConfig({ ...config, response: { ...config.response, expectedResponseCode: event.target.value } })} /></label>
        <label className="form-field wide"><span>Field wajib</span><input value={config.response.requiredFields} placeholder="responseCode, responseMessage" onChange={event => setConfig({ ...config, response: { ...config.response, requiredFields: event.target.value } })} /></label>
        <label className="form-field wide"><span>Schema</span><textarea className="json-editor" spellCheck={false} value={config.response.schema} onChange={event => setConfig({ ...config, response: { ...config.response, schema: event.target.value } })} /></label>
        <div className="wide service-response-codes">
          <div className="section-header"><div><h3>Daftar response code</h3><p>Code dan message yang tercantum pada spec service.</p></div></div>
          <FieldTable rows={config.response.responseCodes} onChange={responseCodes => setConfig({ ...config, response: { ...config.response, responseCodes } })} empty="Belum ada daftar response code." add={() => setConfig({ ...config, response: { ...config.response, responseCodes: [...config.response.responseCodes, { httpStatus: "", code: "", message: "", description: "" }] } })} render={(row, update, remove) => <>
            <label className="form-field"><span>Response code *</span><input required aria-label="Business response code" maxLength={32} value={row.code} placeholder="2000100" onChange={event => update({ code: event.target.value })} /></label>
            <label className="form-field"><span>Response message *</span><input required aria-label="Response message" maxLength={150} value={row.message} placeholder="Request processed successfully" onChange={event => update({ message: event.target.value })} /></label>
            <OptionalFields><label className="form-field"><span>HTTP</span><input aria-label="HTTP response code" inputMode="numeric" maxLength={3} value={row.httpStatus} placeholder="HTTP" onChange={event => update({ httpStatus: event.target.value })} /></label><label className="form-field"><span>Deskripsi</span><input aria-label="Deskripsi response code" maxLength={300} value={row.description} placeholder="Keterangan singkat" onChange={event => update({ description: event.target.value })} /></label></OptionalFields>
            <IconButton action="delete" tone="danger" label="Hapus response code" onClick={remove} />
          </>} />
        </div>
        </OptionalFields>
      </div>}
    </AppModal>
    <ApiServiceImportModal open={importOpen} api={api} onClose={() => setImportOpen(false)} onImported={load} />
  </div>;
}

function Check({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <label className="check-row compact"><input type="checkbox" disabled={disabled} checked={checked} onChange={event => onChange(event.target.checked)} /><span>{label}</span></label>;
}

function FieldTable<T>({ rows, onChange, empty, add, render }: { rows: T[]; onChange: (rows: T[]) => void; empty: string; add: () => void; render: (row: T, update: (patch: Partial<T>) => void, remove: () => void) => ReactNode }) {
  return <div className="service-fields">
    {rows.map((row, index) => <div key={index} className="service-field-row">{render(row, patch => onChange(rows.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item)), () => onChange(rows.filter((_item, itemIndex) => itemIndex !== index)))}</div>)}
    {!rows.length && <p className="empty-note compact">{empty}</p>}
    <button type="button" className="text-button" onClick={add}>Tambah</button>
  </div>;
}
