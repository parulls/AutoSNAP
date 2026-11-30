"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Api, State } from "./model";
import { can } from "./privileges";
import UiIcon from "./ui-icon";
import AppModal from "./app-modal";
import IconButton from "./icon-button";
import ApiKeyValueEditor, { type WorkspacePair } from "./api-workspace-key-value-editor";
import ApiWorkspaceEnvironmentModal, { type WorkspaceEnvironment } from "./api-workspace-environment-modal";
import ApiWorkspaceImportModal from "./api-workspace-import-modal";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { HistoryPager, HistoryToolbar } from "./testing-shared";

type Pair = WorkspacePair;
type Signature = { algorithm: "none" | "hmac-sha256" | "hmac-sha512" | "manual"; header: string; secret: string; payload: string };
type Draft = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  params: Pair[];
  headers: Pair[];
  auth: { type: "none" | "basic" | "bearer" | "apikey" | "custom"; username: string; password: string; token: string; header: string; in: "header" | "query"; headers: Pair[] };
  signature: Signature;
  bodyMode: "none" | "json" | "raw" | "form" | "urlencoded";
  body: string;
  expectedHttpStatus: string;
  expectedResponseCode: string;
  maxDurationMs: string;
};
type RequestRow = { id: string; collection_id: string; name: string; description: string; folder_path: string; sort_order: number; spec_operation_id: string | null; draft: Draft };
type Collection = { id: string; name: string; description: string };
type Environment = WorkspaceEnvironment;
type Spec = { id: string; name: string; version: string; format: string; source_name: string; operations: number };
type Operation = { id: string; method: string; path: string; summary: string; detail: Record<string, unknown> };
type Check = { name: string; status: "passed" | "failed" | "warning" | "not_executed"; detail: string };
type WorkspaceUser = { id: string; name: string; username: string; email: string; team: string };
type HistoryRow = { id: string; request_id: string | null; api_name: string; method: string; endpoint: string; environment_name: string; http_status: number | null; duration_ms: number | null; validation_status: string; error_message: string; created_at: string; owner_id: string; workspace_user_id: string | null; workspace_user_name: string; workspace_user_identifier: string; operator_name: string; operator_username: string };

const emptyDraft = (): Draft => ({
  method: "GET", url: "{{BASE_URL}}", params: [], headers: [],
  auth: { type: "none", username: "", password: "", token: "", header: "X-API-KEY", in: "header", headers: [] },
  signature: { algorithm: "none", header: "X-SIGNATURE", secret: "", payload: "" },
  bodyMode: "none", body: "", expectedHttpStatus: "", expectedResponseCode: "", maxDurationMs: "",
});

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function draftFrom(value: unknown): Draft {
  const base = emptyDraft();
  if (!object(value)) return base;
  const auth = object(value.auth) ? value.auth : {};
  const signature = object(value.signature) ? value.signature : {};
  const authType = String(auth.type) === "oauth2" ? "bearer" : String(auth.type);
  return {
    ...base,
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(String(value.method)) ? value.method as Draft["method"] : "GET",
    url: String(value.url ?? base.url),
    params: Array.isArray(value.params) ? value.params as Pair[] : [],
    headers: Array.isArray(value.headers) ? value.headers as Pair[] : [],
    bodyMode: ["none", "json", "raw", "form", "urlencoded"].includes(String(value.bodyMode)) ? value.bodyMode as Draft["bodyMode"] : "none",
    body: String(value.body ?? ""),
    expectedHttpStatus: value.expectedHttpStatus == null ? "" : String(value.expectedHttpStatus),
    expectedResponseCode: String(value.expectedResponseCode ?? ""),
    maxDurationMs: value.maxDurationMs == null ? "" : String(value.maxDurationMs),
    auth: {
      ...base.auth,
      type: ["none", "basic", "bearer", "apikey", "custom"].includes(authType) ? authType as Draft["auth"]["type"] : "none",
      username: String(auth.username ?? ""),
      password: String(auth.password ?? ""),
      token: String(auth.token ?? ""),
      header: String(auth.header ?? "Authorization"),
      in: auth.in === "query" ? "query" : "header",
      headers: Array.isArray(auth.headers) ? auth.headers as Pair[] : [],
    },
    signature: {
      algorithm: ["hmac-sha256", "hmac-sha512", "manual"].includes(String(signature.algorithm)) ? signature.algorithm as Signature["algorithm"] : "none",
      header: String(signature.header ?? "X-SIGNATURE"),
      secret: String(signature.secret ?? ""),
      payload: String(signature.payload ?? ""),
    },
  };
}

function manualPath(url: string) {
  const expanded = url.replace(/\{\{[^}]+\}\}/g, "");
  const absolute = expanded.includes("://") ? expanded : `https://placeholder.local${expanded.startsWith("/") ? expanded : `/${expanded}`}`;
  try { return new URL(absolute).pathname || "/"; } catch { return expanded.startsWith("/") ? expanded.split("?")[0] : "/"; }
}

function payloadDraft(draft: Draft) {
  return {
    ...draft,
    expectedHttpStatus: draft.expectedHttpStatus ? Number(draft.expectedHttpStatus) : null,
    expectedResponseCode: draft.expectedResponseCode || null,
    maxDurationMs: draft.maxDurationMs ? Number(draft.maxDurationMs) : null,
  };
}

function Pretty({ text }: { text: string }) {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return <pre className="snippet-code">{text || "Tidak ada body."}</pre>; }
  const node = (item: unknown, depth: number): ReactNode => {
    if (item === null) return <span className="json-number">null</span>;
    if (typeof item === "string") return <span className="json-string">{`"${item}"`}</span>;
    if (typeof item === "number" || typeof item === "boolean") return <span className="json-number">{String(item)}</span>;
    if (Array.isArray(item)) return <span>[{item.map((entry, index) => <span key={index}>{index ? ", " : ""}{node(entry, depth + 1)}</span>)}]</span>;
    if (object(item)) return <span>{"{"}{Object.entries(item).map(([key, entry], index) => <span key={key}>{index ? ", " : ""}<span className="json-key">{`"${key}"`}</span>: {node(entry, depth + 1)}</span>)}{"}"}</span>;
    return null;
  };
  return <pre className="snippet-code">{node(value, 0)}</pre>;
}

export default function ApiWorkspacePanel({ state, api, setError, setNotice }: { state: State; api: Api; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [specs, setSpecs] = useState<Spec[]>([]);
  const [workspaceUsers, setWorkspaceUsers] = useState<WorkspaceUser[]>([]);
  const [workspaceUserId, setWorkspaceUserId] = useState("");
  const [operations, setOperations] = useState<Operation[]>([]);
  const [selectedSpec, setSelectedSpec] = useState("");
  const [selectedOperation, setSelectedOperation] = useState("");
  const [collectionId, setCollectionId] = useState("");
  const [requestId, setRequestId] = useState("");
  const [requestName, setRequestName] = useState("Request baru");
  const [requestDescription, setRequestDescription] = useState("");
  const [requestFolder, setRequestFolder] = useState("");
  const [savedRequestName, setSavedRequestName] = useState("Request baru");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [savedDraft, setSavedDraft] = useState<Draft>(emptyDraft);
  const [environmentId, setEnvironmentId] = useState("");
  const [query, setQuery] = useState("");
  const [builderTab, setBuilderTab] = useState<"Params" | "Authorization" | "Headers" | "Body">("Params");
  const [centerTab, setCenterTab] = useState<"Request" | "History">("Request");
  const [responseTab, setResponseTab] = useState<"Pretty" | "Raw" | "Preview" | "Headers" | "Test Results">("Pretty");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ httpStatus: number | null; durationMs: number; responseBytes: number; statusText: string; headers: unknown; body: string; checks: Check[]; validation: string } | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyRange, setHistoryRange] = useState(() => rangeForPeriod("today"));
  const [historyFilters, setHistoryFilters] = useState<{ scope?: "all" | "mine"; status?: string }>({ scope: can(state.user, "history", "view_all") ? "all" : "mine" });
  const [historyWorkspaceUserId, setHistoryWorkspaceUserId] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyPageSize, setHistoryPageSize] = useState(20);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [postmanOpen, setPostmanOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionName, setCollectionName] = useState("");
  const [collectionDescription, setCollectionDescription] = useState("");
  const [specFormat, setSpecFormat] = useState("openapi-json");
  const [specText, setSpecText] = useState("");
  const [specName, setSpecName] = useState("");
  const viewAll = can(state.user, "history", "view_all");
  const isAdmin = state.user?.role === "admin";

  const load = useCallback(async () => {
    const data = await api("workspaceState");
    setCollections((data.collections as Collection[]) ?? []);
    setRequests(((data.requests as RequestRow[]) ?? []).map(item => ({ ...item, folder_path: item.folder_path ?? "", draft: draftFrom(item.draft) })));
    setEnvironments((data.environments as Environment[]) ?? []);
    setSpecs((data.specifications as Spec[]) ?? []);
    const nextUsers = (data.workspaceUsers as WorkspaceUser[]) ?? [];
    setWorkspaceUsers(nextUsers);
    setWorkspaceUserId(current => nextUsers.some(item => item.id === current) ? current : "");
  }, [api]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(error => setError((error as Error).message)); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, setError]);

  function chooseRequest(row: RequestRow) {
    setRequestId(row.id); setCollectionId(row.collection_id); setRequestName(row.name); setSavedRequestName(row.name);
    setRequestDescription(row.description ?? ""); setRequestFolder(row.folder_path ?? "");
    const next = draftFrom(row.draft); setDraft(next); setSavedDraft(next); setSelectedOperation(row.spec_operation_id ?? "");
  }
  function newRequest() {
    setRequestId(""); setRequestName("Request baru"); setSavedRequestName("Request baru"); setRequestDescription(""); setRequestFolder("");
    const next = emptyDraft(); setDraft(next); setSavedDraft(next); setSelectedOperation(""); setResult(null); setCenterTab("Request");
  }
  const normalizedQuery = query.trim().toLowerCase();
  const visibleCollections = collections.filter(item => !normalizedQuery || item.name.toLowerCase().includes(normalizedQuery) || requests.some(row => row.collection_id === item.id && `${row.folder_path} ${row.name} ${row.draft.method}`.toLowerCase().includes(normalizedQuery)));
  const collectionRequests = requests.filter(item => item.collection_id === collectionId).sort((a, b) => a.sort_order - b.sort_order);
  const requestGroups = collectionRequests.reduce<Map<string, RequestRow[]>>((groups, row) => {
    const folder = row.folder_path || "";
    groups.set(folder, [...(groups.get(folder) ?? []), row]);
    return groups;
  }, new Map());
  const operation = operations.find(item => item.id === selectedOperation);
  const detail = operation && object(operation.detail) ? operation.detail : null;

  async function saveCollection() {
    try {
      const saved = await api("workspaceSaveCollection", { id: collectionId || undefined, name: collectionName, description: collectionDescription });
      setCollectionId(String(saved.id ?? collectionId)); setCollectionOpen(false); setNotice("Collection disimpan."); await load();
    } catch (error) { setError((error as Error).message); }
  }
  async function saveRequest() {
    if (!collectionId) { setError("Pilih collection terlebih dahulu."); return; }
    try {
      const saved = await api("workspaceSaveRequest", { id: requestId || undefined, collectionId, name: requestName, description: requestDescription, folderPath: requestFolder, specOperationId: selectedOperation || null, draft: payloadDraft(draft) });
      setRequestId(String(saved.id ?? requestId)); setSavedDraft(draft); setSavedRequestName(requestName); setNotice("Request disimpan."); await load();
    } catch (error) { setError((error as Error).message); }
  }
  async function send() {
    if (!workspaceUserId) { setError("Pilih User API Workspace sebelum mengirim request."); return; }
    setSending(true); setError(""); setResult(null);
    try {
      const response = await api("workspaceSend", { workspaceUserId, requestId: requestId || undefined, name: requestName, environmentId: environmentId || undefined, specOperationId: selectedOperation || undefined, draft: payloadDraft(draft) });
      setResult({
        httpStatus: typeof response.httpStatus === "number" ? response.httpStatus : null,
        durationMs: Number(response.durationMs ?? 0), responseBytes: Number(response.responseBytes ?? 0),
        statusText: String(response.statusText ?? ""), headers: response.headers, body: String(response.body ?? ""),
        checks: Array.isArray(response.checks) ? response.checks as Check[] : [], validation: String(response.validation ?? ""),
      });
      setResponseTab("Pretty");
    } catch (error) { setError((error as Error).message); }
    finally { setSending(false); }
  }
  async function openSpec(id: string) {
    setSelectedSpec(id);
    setSelectedOperation("");
    if (!id) { setOperations([]); return; }
    try {
      const data = await api("workspaceSpecDetail", { id });
      setOperations((data.operations as Operation[]) ?? []);
    } catch (error) { setError((error as Error).message); }
  }
  async function importSpec() {
    try {
      if (specFormat === "pdf") {
        const dataBase64 = specText.includes(",") ? specText.split(",")[1] : specText;
        await api("workspaceImportSpec", { format: "pdf", name: specName || "Dokumentasi PDF", dataBase64, sourceName: specName });
      } else await api("workspaceImportSpec", { format: specFormat, name: specName, document: specText, ...manualFields() });
      setSpecOpen(false); setSpecText(""); setNotice("Spesifikasi disimpan."); await load();
    } catch (error) { setError((error as Error).message); }
  }
  function manualFields() {
    if (specFormat !== "manual") return {};
    let requestSchema: unknown = null, responseSchema: unknown = null;
    const lines = specText.split(/\n---\n/);
    if (lines[0]?.trim()) requestSchema = JSON.parse(lines[0]);
    if (lines[1]?.trim()) responseSchema = JSON.parse(lines[1]);
    return { method: draft.method, path: manualPath(draft.url), summary: specName, requestSchema, responseSchema, expectedHttpStatus: draft.expectedHttpStatus || null, expectedResponseCode: draft.expectedResponseCode || null };
  }
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const from = historyRange.from ? new Date(`${historyRange.from}T00:00:00+07:00`).toISOString() : "";
      const to = historyRange.to ? new Date(`${historyRange.to}T23:59:59.999+07:00`).toISOString() : "";
      const data = await api("workspaceHistory", { ...historyFilters, workspaceUserId: historyWorkspaceUserId || undefined, search: historySearch, from, to, offset: historyOffset, limit: historyPageSize });
      setHistory((data.history as HistoryRow[]) ?? []);
      setHistoryTotal(Number(data.total ?? 0));
    } catch (error) { setError((error as Error).message); setHistory([]); setHistoryTotal(0); }
    finally { setHistoryLoading(false); }
  }, [api, historyFilters, historyOffset, historyPageSize, historyRange.from, historyRange.to, historySearch, historyWorkspaceUserId, setError]);
  useEffect(() => {
    if (centerTab !== "History") return;
    const timer = window.setTimeout(() => { void loadHistory(); }, 150);
    return () => window.clearTimeout(timer);
  }, [centerTab, loadHistory]);
  async function move(index: number, direction: -1 | 1) {
    const next = collectionRequests.slice();
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1); next.splice(target, 0, item);
    try { await api("workspaceReorderRequests", { collectionId, ids: next.map(row => row.id) }); await load(); }
    catch (error) { setError((error as Error).message); }
  }

  function applyOperation() {
    if (!operation || !detail) return;
    const path = String(detail.path ?? operation.path ?? "/");
    let url = `{{BASE_URL}}${path.startsWith("/") ? path : `/${path}`}`;
    if (draft.url && !draft.url.includes("{{BASE_URL}}")) {
      try { const current = new URL(draft.url); current.pathname = path; current.search = ""; url = current.toString(); } catch { /* keep variable URL */ }
    }
    const parameters = Array.isArray(detail.parameters) ? detail.parameters.filter(object) : [];
    const params = parameters.filter(item => item.in === "query").map(item => ({ key: String(item.name ?? ""), value: "", enabled: true }));
    const headers = parameters.filter(item => item.in === "header").map(item => ({ key: String(item.name ?? ""), value: "", enabled: true }));
    const schema = object(detail.requestSchema) ? detail.requestSchema : null;
    const sample = (value: Record<string, unknown>, depth = 0): unknown => {
      if (depth > 5) return null;
      if (value.example !== undefined) return value.example;
      if (value.default !== undefined) return value.default;
      if (Array.isArray(value.enum) && value.enum.length) return value.enum[0];
      if (value.type === "object" || object(value.properties)) return Object.fromEntries(Object.entries(object(value.properties) ? value.properties : {}).map(([key, child]) => [key, object(child) ? sample(child, depth + 1) : null]));
      if (value.type === "array") return [object(value.items) ? sample(value.items, depth + 1) : null];
      if (value.type === "boolean") return false;
      if (value.type === "integer" || value.type === "number") return 0;
      return "";
    };
    setDraft({
      ...draft,
      method: operation.method as Draft["method"], url,
      params: params.length ? params : draft.params,
      headers: headers.length ? headers : draft.headers,
      bodyMode: schema ? "json" : draft.bodyMode,
      body: schema ? JSON.stringify(sample(schema), null, 2) : draft.body,
      expectedHttpStatus: detail.expectedHttpStatus == null ? draft.expectedHttpStatus : String(detail.expectedHttpStatus),
      expectedResponseCode: detail.expectedResponseCode == null ? draft.expectedResponseCode : String(detail.expectedResponseCode),
    });
    setRequestName(operation.summary || `${operation.method} ${operation.path}`); setNotice("Endpoint spesifikasi diterapkan ke request. Periksa nilai parameter sebelum mengirim.");
  }

  const savedRequest = requests.find(item => item.id === requestId);
  const dirty = requestName !== savedRequestName || requestDescription !== (savedRequest?.description ?? "") || requestFolder !== (savedRequest?.folder_path ?? "") || JSON.stringify(draft) !== JSON.stringify(savedDraft);

  return <div className="workspace-layout">
    <section className="card workspace-panel workspace-sidebar" aria-label="Collection">
      <div className="section-header"><div><h2>Collection</h2><p>Request tersusun seperti workspace Postman.</p></div><div className="inline-actions"><IconButton action="add" tone="primary" label="Collection baru" onClick={() => { setCollectionId(""); setCollectionName(""); setCollectionDescription(""); setCollectionOpen(true); }} /><IconButton action="download" label="Impor Postman" onClick={() => setPostmanOpen(true)} /></div></div>
      <label className="workspace-search"><UiIcon name="search" /><input aria-label="Cari collection atau request" value={query} onChange={event => setQuery(event.target.value)} placeholder="Cari collection…" /></label>
      <div className="workspace-tree">
        {visibleCollections.map(collection => <div key={collection.id} className="collection-node">
          <div className={`collection-row ${collection.id === collectionId ? "active" : ""}`}><button type="button" className="collection-select" onClick={() => { setCollectionId(collection.id); setCollectionName(collection.name); setCollectionDescription(collection.description ?? ""); newRequest(); }}><UiIcon name="workspace" /><span>{collection.name}</span><small>{requests.filter(item => item.collection_id === collection.id).length}</small></button>{collection.id === collectionId && <IconButton action="edit" label={`Edit ${collection.name}`} onClick={() => setCollectionOpen(true)} />}</div>
          {collection.id === collectionId && <div className="collection-requests">
            {[...requestGroups.entries()].map(([folder, rows]) => <div key={folder || "root"} className="request-group">
              {folder && <div className="folder-label"><UiIcon name="data" /><span>{folder}</span></div>}
              {rows.map(row => { const index = collectionRequests.findIndex(item => item.id === row.id); return <div key={row.id} className={`request-row ${row.id === requestId ? "active" : ""}`}>
                <button type="button" className="request-select" onClick={() => chooseRequest(row)}><span className={`method-label method-${row.draft.method.toLowerCase()}`}>{row.draft.method}</span><span>{row.name}</span></button>
                <div className="request-order"><button type="button" disabled={index === 0} onClick={() => void move(index, -1)} aria-label={`Naikkan ${row.name}`}>↑</button><button type="button" disabled={index === collectionRequests.length - 1} onClick={() => void move(index, 1)} aria-label={`Turunkan ${row.name}`}>↓</button></div>
              </div>; })}
            </div>)}
            {!collectionRequests.length && <p className="empty-note compact">Collection ini belum memiliki request.</p>}
          </div>}
        </div>)}
        {!visibleCollections.length && <div className="workspace-empty"><UiIcon name="workspace" size={22} /><strong>{collections.length ? "Tidak ditemukan" : "Belum ada collection"}</strong><span>{collections.length ? "Coba kata kunci lain." : "Buat collection atau impor file Postman untuk memulai."}</span></div>}
      </div>
      {collectionId && <button type="button" className="secondary-button workspace-new-request" onClick={newRequest}><UiIcon name="plus" /> Request baru</button>}
    </section>

    <section className="card workspace-panel" aria-label="Request dan response">
      <div className="workspace-request-heading"><div><h2>{requestId ? requestName : "Request baru"}</h2><p>{collectionId ? collections.find(item => item.id === collectionId)?.name : "Pilih collection untuk menyimpan request"}{requestFolder ? ` / ${requestFolder}` : ""}</p></div>{dirty && <span className="status-badge warning">Belum disimpan</span>}</div>
      <div className="tabs" role="tablist">
        {(["Request", "History"] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={centerTab === tab} className={centerTab === tab ? "active" : ""} onClick={() => setCenterTab(tab)}>{tab === "Request" ? "Request" : "History"}</button>)}
      </div>
      {centerTab === "Request" && <>
        <div className="workspace-actor">
          <label className="form-field"><span>User API Workspace *</span><select aria-label="User API Workspace" value={workspaceUserId} onChange={event => setWorkspaceUserId(event.target.value)}><option value="">Pilih pelaksana testing</option>{workspaceUsers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.username}{item.team ? ` · ${item.team}` : ""}</option>)}</select></label>
          <p className="helper">Identitas ini dicatat pada setiap hit API dan History Testing. Akun AutoSNAP yang mengirim tetap dicatat terpisah untuk audit.</p>
          {!workspaceUsers.length && <p className="field-error" role="alert">Belum ada User API Workspace aktif. Tambahkan melalui Master Data sebelum mengirim request.</p>}
        </div>
        <div className="workspace-url">
          <select aria-label="HTTP method" value={draft.method} onChange={event => setDraft({ ...draft, method: event.target.value as Draft["method"] })}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => <option key={method}>{method}</option>)}</select>
          <input aria-label="URL endpoint" value={draft.url} onChange={event => setDraft({ ...draft, url: event.target.value })} />
          <button type="button" className="primary-button" disabled={sending || !draft.url.trim() || !workspaceUserId} onClick={() => void send()}>{sending ? "Mengirim…" : "Kirim"}</button>
        </div>
        <div className="form-grid">
          <label className="form-field"><span>Nama request</span><input value={requestName} onChange={event => setRequestName(event.target.value)} /></label>
          <label className="form-field"><span>Environment</span><select aria-label="Environment" value={environmentId} onChange={event => setEnvironmentId(event.target.value)}><option value="">Tanpa environment</option>{environments.map(item => <option key={item.id} value={item.id}>{item.name}{item.is_production ? " · Production" : ""}</option>)}</select></label>
          <label className="form-field"><span>Folder</span><input value={requestFolder} onChange={event => setRequestFolder(event.target.value)} placeholder="Contoh: Accounts / Balance" /></label>
          <label className="form-field"><span>Deskripsi</span><input value={requestDescription} onChange={event => setRequestDescription(event.target.value)} placeholder="Tujuan request ini" /></label>
        </div>
        <div className="inline-actions workspace-request-actions">
          <button type="button" className="primary-button" disabled={!collectionId || !dirty} onClick={() => void saveRequest()}><UiIcon name="save" /> Simpan</button>
          <button type="button" className="secondary-button" disabled={!requestId} onClick={() => void api("workspaceDuplicateRequest", { id: requestId }).then(async saved => { setRequestId(String(saved.id ?? "")); await load(); setNotice("Request berhasil diduplikasi."); }).catch(error => setError((error as Error).message))}>Duplikat</button>
          <button type="button" className="secondary-button" disabled={!dirty} onClick={() => { setDraft(savedDraft); setRequestName(savedRequestName); setRequestDescription(savedRequest?.description ?? ""); setRequestFolder(savedRequest?.folder_path ?? ""); }}>Reset</button>
          {requestId && <button type="button" className="danger-button" onClick={() => { if (!window.confirm(`Hapus request ${requestName}?`)) return; void api("workspaceDeleteRequest", { id: requestId }).then(() => { newRequest(); return load(); }).catch(error => setError((error as Error).message)); }}>Hapus request</button>}
          <button type="button" className="secondary-button" onClick={() => setEnvOpen(true)}>Kelola environment</button>
        </div>
        <div className="tabs">{(["Params", "Authorization", "Headers", "Body"] as const).map(tab => <button key={tab} type="button" className={builderTab === tab ? "active" : ""} onClick={() => setBuilderTab(tab)}>{tab}</button>)}</div>
        {builderTab === "Params" && <ApiKeyValueEditor rows={draft.params} onChange={params => setDraft({ ...draft, params })} keyLabel="Parameter" keyPlaceholder="query_parameter" emptyText="Belum ada query parameter." addLabel="Tambah parameter" />}
        {builderTab === "Headers" && <ApiKeyValueEditor rows={draft.headers} onChange={headers => setDraft({ ...draft, headers })} keyLabel="Header" keyPlaceholder="X-PARTNER-ID" emptyText="Belum ada header tambahan." addLabel="Tambah header" />}
        {builderTab === "Authorization" && <div className="workspace-auth">
          <label className="form-field"><span>Jenis</span><select aria-label="Jenis otorisasi" value={draft.auth.type} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, type: event.target.value as Draft["auth"]["type"] } })}><option value="none">No Auth</option><option value="basic">Basic Auth</option><option value="bearer">Bearer Token</option><option value="apikey">API Key</option><option value="custom">Custom header</option></select></label>
          {draft.auth.type === "basic" && <div className="form-grid"><label className="form-field"><span>Username</span><input value={draft.auth.username} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, username: event.target.value } })} /></label><label className="form-field"><span>Password</span><input type="password" autoComplete="off" value={draft.auth.password} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, password: event.target.value } })} placeholder="Manual atau {{CLIENT_SECRET}}" /></label></div>}
          {draft.auth.type === "bearer" && <label className="form-field"><span>Bearer token</span><input type="password" autoComplete="off" value={draft.auth.token} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, token: event.target.value } })} placeholder="Tempel token, atau {{ACCESS_TOKEN}}" /></label>}
          {draft.auth.type === "apikey" && <div className="form-grid"><label className="form-field"><span>API key</span><input type="password" autoComplete="off" value={draft.auth.token} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, token: event.target.value } })} placeholder="Manual atau {{API_KEY}}" /></label><label className="form-field"><span>Nama header atau query</span><input value={draft.auth.header} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, header: event.target.value } })} /></label><label className="form-field"><span>Lokasi</span><select aria-label="Lokasi API key" value={draft.auth.in} onChange={event => setDraft({ ...draft, auth: { ...draft.auth, in: event.target.value as "header" | "query" } })}><option value="header">Header</option><option value="query">Query</option></select></label></div>}
          {draft.auth.type === "custom" && <ApiKeyValueEditor rows={draft.auth.headers} onChange={headers => setDraft({ ...draft, auth: { ...draft.auth, headers } })} keyLabel="Header auth" secret />}
          <div className="workspace-signature">
            <h3>Tanda tangan</h3>
            <p className="helper">Opsional, per endpoint. HMAC dihitung di server. Nilai rahasia tidak ditulis ke history.</p>
            <div className="form-grid">
              <label className="form-field"><span>Algoritma</span><select aria-label="Algoritma tanda tangan" value={draft.signature.algorithm} onChange={event => setDraft({ ...draft, signature: { ...draft.signature, algorithm: event.target.value as Signature["algorithm"] } })}><option value="none">Tidak ada</option><option value="hmac-sha256">HMAC-SHA256</option><option value="hmac-sha512">HMAC-SHA512</option><option value="manual">Nilai manual</option></select></label>
              <label className="form-field"><span>Nama header</span><input value={draft.signature.header} onChange={event => setDraft({ ...draft, signature: { ...draft.signature, header: event.target.value } })} /></label>
              {draft.signature.algorithm !== "none" && <label className="form-field"><span>{draft.signature.algorithm === "manual" ? "Nilai tanda tangan" : "Secret"}</span><input type="password" autoComplete="off" value={draft.signature.secret} onChange={event => setDraft({ ...draft, signature: { ...draft.signature, secret: event.target.value } })} placeholder="Manual atau {{CLIENT_SECRET}}" /></label>}
              {draft.signature.algorithm !== "none" && draft.signature.algorithm !== "manual" && <label className="form-field"><span>String yang ditandatangani</span><input value={draft.signature.payload} onChange={event => setDraft({ ...draft, signature: { ...draft.signature, payload: event.target.value } })} placeholder="Kosongkan untuk memakai body request" /></label>}
            </div>
          </div>
          <p className="helper">Setiap endpoint boleh memakai autentikasi berbeda. Token dan key bisa diketik langsung. Tidak ada login OAuth atau portal autentikasi Bank SUMUT.</p>
        </div>}
        {builderTab === "Body" && <div className="form-grid">
          <label className="form-field"><span>Jenis body</span><select aria-label="Jenis body" value={draft.bodyMode} onChange={event => setDraft({ ...draft, bodyMode: event.target.value as Draft["bodyMode"] })}><option value="none">Tidak ada</option><option value="json">JSON</option><option value="raw">Raw text</option><option value="form">Form</option><option value="urlencoded">URL encoded</option></select></label>
          {(draft.bodyMode === "json" || draft.bodyMode === "raw") && <label className="form-field"><span>Body</span><textarea value={draft.body} onChange={event => setDraft({ ...draft, body: event.target.value })} rows={8} /></label>}
          {(draft.bodyMode === "form" || draft.bodyMode === "urlencoded") && <div className="wide"><ApiKeyValueEditor rows={(() => { try { return JSON.parse(draft.body || "[]") as Pair[]; } catch { return []; } })()} onChange={rows => setDraft({ ...draft, body: JSON.stringify(rows) })} keyLabel="Field" emptyText="Belum ada field body." addLabel="Tambah field" /></div>}
          <label className="form-field"><span>Expected HTTP</span><input value={draft.expectedHttpStatus} onChange={event => setDraft({ ...draft, expectedHttpStatus: event.target.value })} inputMode="numeric" /></label>
          <label className="form-field"><span>Expected response code</span><input value={draft.expectedResponseCode} onChange={event => setDraft({ ...draft, expectedResponseCode: event.target.value })} placeholder="2000000" /></label>
          <label className="form-field"><span>Ambang waktu (ms)</span><input value={draft.maxDurationMs} onChange={event => setDraft({ ...draft, maxDurationMs: event.target.value })} inputMode="numeric" /></label>
        </div>}
        <h3>Response</h3>
        {sending && <p className="helper" role="status">Request sedang diproses di server.</p>}
        {result && <>
          <div className="response-summary"><div><span>HTTP</span><strong>{result.httpStatus ?? "—"}</strong></div><div><span>Waktu</span><strong>{result.durationMs} ms</strong></div><div><span>Ukuran</span><strong>{result.responseBytes} B</strong></div><div><span>Validasi</span><strong>{result.validation}</strong></div></div>
          <p className="helper">{result.statusText}</p>
          <div className="tabs">{(["Pretty", "Raw", "Preview", "Headers", "Test Results"] as const).map(tab => <button key={tab} type="button" className={responseTab === tab ? "active" : ""} onClick={() => setResponseTab(tab)}>{tab}</button>)}</div>
          {responseTab === "Pretty" && <Pretty text={result.body} />}
          {responseTab === "Raw" && <pre className="snippet-code">{result.body || "Tidak ada body."}</pre>}
          {responseTab === "Preview" && <p className="helper">Preview HTML asing tidak dijalankan. Gunakan Pretty untuk JSON atau Raw untuk teks.</p>}
          {responseTab === "Headers" && <pre className="snippet-code">{JSON.stringify(result.headers, null, 2)}</pre>}
          {responseTab === "Test Results" && result.checks.map(check => <div key={check.name} className={`workspace-check ${check.status}`}><strong>{check.status}</strong><span>{check.name}: {check.detail}</span></div>)}
        </>}
        {!result && !sending && <p className="helper">Response aktual muncul setelah Kirim. Tidak ada data contoh.</p>}
      </>}
      {centerTab === "History" && <div>
        <div className="section-header"><div><h3>History Testing</h3><p>{historyTotal} hasil pada periode terpilih.</p></div><HistoryToolbar query={historySearch} onQuery={value => { setHistorySearch(value); setHistoryOffset(0); }} placeholder="Cari API, endpoint, environment, atau pelaksana..." /></div>
        <HistoryFilter value={historyRange} onChange={range => { setHistoryRange(range); setHistoryOffset(0); }} filters={historyFilters} onFiltersChange={filters => { setHistoryFilters({ scope: filters.scope, status: filters.status }); setHistoryOffset(0); }} isAdmin={viewAll} pageSize={historyPageSize} pageSizeBusy={historyLoading} onPageSizeChange={size => { setHistoryPageSize(size); setHistoryOffset(0); }} statusOptions={[{ value: "passed", label: "PASSED" }, { value: "failed", label: "FAILED" }, { value: "warning", label: "WARNING" }]}>
          <label className="hf-mode"><span>User API Workspace</span><select aria-label="Filter User API Workspace" value={historyWorkspaceUserId} onChange={event => { setHistoryWorkspaceUserId(event.target.value); setHistoryOffset(0); }}><option value="">Semua user</option>{workspaceUsers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.username}</option>)}</select></label>
        </HistoryFilter>
        <div className="inline-actions"><IconButton action="refresh" disabled={historyLoading} onClick={() => void loadHistory()} label={historyLoading ? "Memuat" : "Refresh history"} /><button type="button" className="secondary-button" disabled={!history.length} onClick={() => { const file = new Blob([JSON.stringify(history, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(file); const link = document.createElement("a"); link.href = url; link.download = "api-workspace-history.json"; link.click(); URL.revokeObjectURL(url); }}>Unduh JSON</button></div>
        <div className="table-wrap" aria-busy={historyLoading}><table><thead><tr><th>Waktu</th><th>Pelaksana</th><th>API</th><th>HTTP</th><th>Validasi</th><th>Aksi</th></tr></thead><tbody>
          {history.map(row => <tr key={row.id}><td>{new Date(row.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</td><td><strong>{row.workspace_user_name || "User dihapus"}</strong><span className="cell-caption">{row.workspace_user_identifier || "—"}</span>{viewAll && <span className="cell-caption">Akun AutoSNAP: {row.operator_name || row.operator_username || "—"}</span>}</td><td>{row.method} {row.api_name}<span className="cell-caption">{row.endpoint}</span></td><td>{row.http_status ?? "—"}<span className="cell-caption">{row.duration_ms ?? 0} ms</span></td><td><span className={`status-badge ${row.validation_status}`}>{row.validation_status.toUpperCase()}</span></td><td><div className="inline-actions"><IconButton action="detail" onClick={() => void api("workspaceHistoryDetail", { id: row.id }).then(data => { const item = object(data.history) ? data.history : {}; setResult({ httpStatus: typeof item.http_status === "number" ? item.http_status : null, durationMs: Number(item.duration_ms ?? 0), responseBytes: Number(item.response_bytes ?? 0), statusText: String(item.error_message || item.validation_status || ""), headers: object(item.response_redacted) ? item.response_redacted.headers : {}, body: JSON.stringify(object(item.response_redacted) ? item.response_redacted.body : "", null, 2), checks: Array.isArray(data.checks) ? data.checks as Check[] : [], validation: String(item.validation_status ?? "") }); setCenterTab("Request"); setResponseTab("Test Results"); }).catch(error => setError((error as Error).message))} /><button type="button" className="secondary-button" onClick={() => { const request = requests.find(item => item.id === row.request_id); if (!request) { setError("Request asal sudah dihapus. History tidak menyimpan credential untuk dikirim ulang."); return; } chooseRequest(request); setWorkspaceUserId(row.workspace_user_id && workspaceUsers.some(item => item.id === row.workspace_user_id) ? row.workspace_user_id : ""); setCenterTab("Request"); setNotice("Request dimuat. Periksa User API Workspace dan environment sebelum Kirim."); }}>Ulangi</button></div></td></tr>)}
        </tbody></table>{!history.length && <p className="empty-note">{historyLoading ? "Memuat history…" : "Belum ada history yang cocok."}</p>}</div>
        <HistoryPager offset={historyOffset} pageSize={historyPageSize} total={historyTotal} loading={historyLoading} onOffset={setHistoryOffset} />
      </div>}
    </section>

    <section className="card workspace-panel" aria-label="Dokumentasi API">
      <div className="section-header"><div><h2>Dokumentasi</h2><p>Hubungkan request dengan kontrak OpenAPI untuk validasi otomatis.</p></div><IconButton action="add" tone="primary" label="Impor spesifikasi" onClick={() => setSpecOpen(true)} /></div>
      <label className="form-field"><span>Spesifikasi</span><select aria-label="Spesifikasi" value={selectedSpec} onChange={event => void openSpec(event.target.value)}><option value="">Pilih spesifikasi</option>{specs.map(item => <option key={item.id} value={item.id}>{item.name} · {item.version} · {item.format}</option>)}</select></label>
      <label className="form-field"><span>Endpoint</span><select aria-label="Endpoint spesifikasi" value={selectedOperation} onChange={event => setSelectedOperation(event.target.value)}><option value="">Tidak ditautkan</option>{operations.map(item => <option key={item.id} value={item.id}>{item.method} {item.path}</option>)}</select></label>
      {detail ? <div className="detail-summary"><dl>
        <dt>Deskripsi</dt><dd>{String(detail.description || detail.summary || "—")}</dd>
        <dt>Method</dt><dd>{String(detail.method)}</dd>
        <dt>Expected HTTP</dt><dd>{String(detail.expectedHttpStatus ?? "—")}</dd>
        <dt>Expected response code</dt><dd>{String(detail.expectedResponseCode ?? "—")}</dd>
        <dt>Parameter</dt><dd>{Array.isArray(detail.parameters) && detail.parameters.length ? <div className="doc-parameters">{detail.parameters.map((item, index) => object(item) ? <div key={`${String(item.name)}-${index}`}><code>{String(item.name)}</code><span>{String(item.in)} · {item.required ? "wajib" : "opsional"}</span></div> : null)}</div> : "Tidak ada."}</dd>
        <dt>Request schema</dt><dd><pre className="snippet-code">{JSON.stringify(detail.requestSchema ?? null, null, 2)}</pre></dd>
        <dt>Response schema</dt><dd><pre className="snippet-code">{JSON.stringify(detail.responseSchema ?? null, null, 2)}</pre></dd>
      </dl></div> : <p className="helper">Pilih endpoint untuk melihat schema, field, dan status yang diharapkan.</p>}
      {operation && <button type="button" className="primary-button" onClick={applyOperation}>Terapkan ke request</button>}
      {specs.find(item => item.id === selectedSpec)?.format === "pdf" && <button type="button" className="secondary-button" onClick={() => void api("workspaceSpecPdf", { id: selectedSpec }).then(data => { const bytes = Uint8Array.from(atob(String(data.dataBase64 ?? "")), char => char.charCodeAt(0)); const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); window.open(url, "_blank", "noopener"); }).catch(error => setError((error as Error).message))}>Buka PDF</button>}
      {selectedSpec && <button type="button" className="secondary-button danger-action" onClick={() => { if (!window.confirm("Hapus spesifikasi ini? Request yang tertaut tidak ikut terhapus.")) return; void api("workspaceDeleteSpec", { id: selectedSpec }).then(async () => { setSelectedSpec(""); setSelectedOperation(""); setOperations([]); await load(); setNotice("Spesifikasi dihapus."); }).catch(error => setError((error as Error).message)); }}>Hapus spesifikasi</button>}
    </section>

    <ApiWorkspaceEnvironmentModal open={envOpen} api={api} environments={environments} selectedId={environmentId} isAdmin={isAdmin} onSelect={setEnvironmentId} onReload={load} onClose={() => setEnvOpen(false)} setError={setError} setNotice={setNotice} />
    <ApiWorkspaceImportModal open={postmanOpen} api={api} onClose={() => setPostmanOpen(false)} setError={setError} onImported={async result => { await load(); if (result.collectionId) { setCollectionId(String(result.collectionId)); newRequest(); } if (result.environmentId) setEnvironmentId(String(result.environmentId)); setNotice("File Postman berhasil diimpor."); }} />
    <AppModal open={collectionOpen} title={collectionId ? "Edit collection" : "Collection baru"} description="Collection mengelompokkan request berdasarkan layanan atau skenario pengujian." onClose={() => setCollectionOpen(false)} size="md" footer={<><button type="button" className="secondary-button" onClick={() => setCollectionOpen(false)}>Batal</button>{collectionId && <button type="button" className="danger-button" onClick={() => { if (!window.confirm(`Hapus collection ${collectionName} beserta semua request di dalamnya?`)) return; void api("workspaceDeleteCollection", { id: collectionId }).then(async () => { setCollectionId(""); setCollectionName(""); setCollectionDescription(""); newRequest(); setCollectionOpen(false); await load(); setNotice("Collection dihapus."); }).catch(error => setError((error as Error).message)); }}>Hapus</button>}<button type="button" className="primary-button" disabled={!collectionName.trim()} onClick={() => void saveCollection()}>{collectionId ? "Simpan perubahan" : "Buat collection"}</button></>}>
      <label className="form-field"><span>Nama collection</span><input autoFocus value={collectionName} maxLength={120} placeholder="Contoh: Balance Inquiry" onChange={event => setCollectionName(event.target.value)} /></label>
      <label className="form-field"><span>Deskripsi</span><textarea value={collectionDescription} maxLength={2000} rows={4} placeholder="Jelaskan tujuan dan cakupan collection" onChange={event => setCollectionDescription(event.target.value)} /></label>
    </AppModal>

    <AppModal open={specOpen} title="Impor spesifikasi" description="OpenAPI menghasilkan daftar endpoint dan schema untuk validasi response. PDF disimpan sebagai referensi dan tidak ditebak isinya." onClose={() => setSpecOpen(false)} footer={<><button type="button" className="secondary-button" onClick={() => setSpecOpen(false)}>Batal</button><button type="button" className="primary-button" onClick={() => void importSpec()}>Simpan</button></>}>
        <label className="form-field"><span>Nama</span><input value={specName} onChange={event => setSpecName(event.target.value)} /></label>
        <label className="form-field"><span>Format</span><select aria-label="Format spesifikasi" value={specFormat} onChange={event => setSpecFormat(event.target.value)}><option value="openapi-json">OpenAPI JSON</option><option value="openapi-yaml">OpenAPI YAML</option><option value="manual">Manual</option><option value="pdf">PDF</option></select></label>
        {specFormat === "pdf" ? <label className="form-field"><span>File PDF</span><input type="file" accept="application/pdf" onChange={event => { const file = event.target.files?.[0]; if (!file) return; if (file.size > 120000) { setError("PDF maksimal 120 KB."); return; } const reader = new FileReader(); reader.onload = () => setSpecText(String(reader.result ?? "")); reader.readAsDataURL(file); }} /></label> : <label className="form-field"><span>{specFormat === "manual" ? "Request schema, lalu ---, lalu response schema" : "Dokumen"}</span><textarea value={specText} onChange={event => setSpecText(event.target.value)} rows={10} /></label>}
    </AppModal>
  </div>;
}
