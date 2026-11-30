"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import DocumentationImport from "./documentation-import";
import ConnectionForm from "./connection-form";
import DevSiteClientDetail from "./dev-site-client-detail";
import SimProviderDetail from "./sim-provider-detail";
import type { Api, Item, State } from "./model";
import PasswordInput from "./password-input";
import { can } from "./privileges";
import { fieldOf, linkDevSite } from "./dev-site-link";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";

type Kind = "snap_user" | "api_workspace_user" | "dev_site" | "endpoint" | "sim_provider";
const labels: Record<Kind, string> = { snap_user: "User SNAP", api_workspace_user: "User API Workspace", dev_site: "Dev Site Client", endpoint: "Dev Site Endpoint", sim_provider: "Penyedia Client Simulator" };
const value = (item: Item | undefined, key: string) => String(item?.data[key] ?? "");
const asObject = (entry: unknown): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry);

export default function MasterData({ state, api, reload, setError, setNotice, initialKind = "snap_user", initialProviderId = "" }: { state: State; api: Api; reload: () => Promise<void>; setError: (s: string) => void; setNotice: (s: string) => void; initialKind?: Kind; initialProviderId?: string }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [connection, setConnection] = useState<Item | "new" | null>(null);
  const [detailSiteId, setDetailSiteId] = useState("");
  const [detailProviderId, setDetailProviderId] = useState(initialProviderId);
  const [serviceReloadToken, setServiceReloadToken] = useState(0);
  const [draft, setDraft] = useState({ name: "", parentId: "", data: {} as Record<string, unknown> });
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [importing, setImporting] = useState<{ endpoint?: Item; service?: Item } | null>(null);
  const [serviceEditor, setServiceEditor] = useState<{ service?: Item; providerId: string } | null>(null);
  const [serviceDraft, setServiceDraft] = useState({ providerId: "", name: "", method: "POST", path: "", channelId: "", deviceId: "", partnerId: "", externalId: "", defaultBody: "{}", expectedHttpStatus: "", expectedCode: "" });
  const [serviceBaseline, setServiceBaseline] = useState("");
  const [discardServiceOpen, setDiscardServiceOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [listBusy, setListBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Item | null>(null);
  const [refProviders, setRefProviders] = useState<Item[]>([]);
  const [refServices, setRefServices] = useState<Item[]>([]);
  const [detailSite, setDetailSite] = useState<Item | null>(null);
  const [detailProvider, setDetailProvider] = useState<Item | null>(null);

  const moduleAccess = kind === "sim_provider" ? can(state.user, "client_simulator") || can(state.user, "master_data") : can(state.user, "master_data");
  const canCreate = moduleAccess, canUpdate = moduleAccess, canDelete = moduleAccess;
  const canMutate = canCreate || canUpdate;
  const users = state.records.filter((x) => x.kind === "snap_user");
  const providers = refProviders.length ? refProviders : state.records.filter((x) => x.kind === "sim_provider");
  const services = refServices.length ? refServices : state.records.filter((x) => x.kind === "service");

  const loadRefs = useCallback(async () => {
    const [providerRes, serviceRes] = await Promise.all([
      api("listMasterData", { kind: "sim_provider", page: 1, pageSize: 50, options: true, optionLimit: 200 }),
      api("listMasterData", { kind: "service", page: 1, pageSize: 50, options: true, optionLimit: 200 }),
    ]);
    setRefProviders(Array.isArray(providerRes.items) ? providerRes.items as Item[] : []);
    setRefServices(Array.isArray(serviceRes.items) ? serviceRes.items as Item[] : []);
  }, [api]);

  async function loadList() {
    setListBusy(true); setListError("");
    try {
      const result = await api("listMasterData", { kind, page, pageSize, search }) as { items?: Item[]; total?: number };
      setItems(Array.isArray(result.items) ? result.items as Item[] : []);
      setTotal(Number(result.total ?? 0));
    } catch (error) {
      setListError((error as Error).message);
      setItems([]);
      setTotal(0);
    } finally {
      setListBusy(false);
    }
  }

  async function refreshSubmodule() {
    if (refreshing || busy) return;
    setRefreshing(true); setError(""); setNotice("");
    try {
      await loadList();
      if (detailSiteId) {
        const siteRes = await api("listMasterData", { kind: "dev_site", page: 1, pageSize: 50, search: "" }) as { items?: Item[] };
        const found = (siteRes.items ?? []).find((item) => item.id === detailSiteId);
        if (found) setDetailSite(found);
      }
      if (detailProviderId) {
        const providerRes = await api("listMasterData", { kind: "sim_provider", page: 1, pageSize: 50, search: "" }) as { items?: Item[] };
        const found = (providerRes.items ?? []).find((item) => item.id === detailProviderId);
        if (found) setDetailProvider(found);
        setServiceReloadToken((token) => token + 1);
      }
      setNotice(`${labels[kind]} diperbarui.`);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setListBusy(true);
      void api("listMasterData", { kind, page, pageSize, search }).then((result) => {
        if (!active) return;
        setItems(Array.isArray(result.items) ? result.items as Item[] : []);
        setTotal(Number(result.total ?? 0));
        setListError("");
        setListBusy(false);
      }).catch((error) => {
        if (!active) return;
        setListError((error as Error).message);
        setItems([]);
        setTotal(0);
        setListBusy(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, page, pageSize, search, api]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void loadRefs().catch(() => { if (active) { setRefProviders([]); setRefServices([]); } });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [loadRefs]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!detailSiteId) {
        if (active) setDetailSite(null);
        return;
      }
      void api("listMasterData", { kind: "dev_site", page: 1, pageSize: 50, search: "" }).then((result) => {
        if (!active) return;
        const found = (Array.isArray(result.items) ? result.items as Item[] : []).find((item) => item.id === detailSiteId) || null;
        setDetailSite(found);
      }).catch(() => { if (active) setDetailSite(null); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [detailSiteId, api, items]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!detailProviderId) {
        if (active) setDetailProvider(null);
        return;
      }
      const fromList = items.find((item) => item.id === detailProviderId && item.kind === "sim_provider");
      const fromState = state.records.find((item) => item.id === detailProviderId && item.kind === "sim_provider");
      const fromRefs = refProviders.find((item) => item.id === detailProviderId);
      const found = fromList || fromState || fromRefs || null;
      if (found && active) setDetailProvider(found);
      else if (active) {
        void api("listMasterData", { kind: "sim_provider", page: 1, pageSize: 50, search: "" }).then((result) => {
          if (!active) return;
          setDetailProvider((Array.isArray(result.items) ? result.items as Item[] : []).find((item) => item.id === detailProviderId) || null);
        }).catch(() => { if (active) setDetailProvider(null); });
      }
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [detailProviderId, api, items, state.records, refProviders]);

  function openAdd() {
    if (kind === "endpoint") setImporting({});
    else if (kind === "dev_site") setConnection("new");
    else open(null);
  }

  function open(item: Item | null) {
    setEditing(item ?? "new"); setModalError(""); setError("");
    if (kind === "sim_provider") {
      const toPath = (raw: unknown, base: string) => {
        const text = String(raw ?? "").trim();
        if (!text || !/^https?:\/\//i.test(text)) return text;
        try {
          const absolute = new URL(text);
          const baseUrl = base ? new URL(base) : null;
          if (baseUrl && absolute.origin === baseUrl.origin) {
            const prefix = baseUrl.pathname.replace(/\/$/, "") || "";
            const full = absolute.pathname + (absolute.search || "");
            if (prefix && prefix !== "/" && (full === prefix || full.startsWith(`${prefix}/`))) {
              const rest = full.slice(prefix.length) || "/";
              return rest.startsWith("/") ? rest : `/${rest}`;
            }
            return full || "/";
          }
          return absolute.pathname + (absolute.search || "");
        } catch { return text; }
      };
      const data = item ? (() => {
        const base = String(item.data.baseUrl ?? "");
        const clientId = String(item.data.clientId ?? item.data.clientKey ?? "");
        const next: Record<string, unknown> = { ...item.data, clientId, clientSecret: "", privateKey: "", signatureAuthPrivateKey: "", accessTokenUrl: toPath(item.data.accessTokenUrl, base), signatureAccessTokenUrl: toPath(item.data.signatureAccessTokenUrl, base), signatureServiceUrl: toPath(item.data.signatureServiceUrl, base) };
        if (String(next.signatureAccessTokenMode ?? "") === "NONE") next.signatureAccessTokenMode = "FUNCTION";
        if (String(next.signatureServiceMode ?? "") === "NONE") next.signatureServiceMode = "FUNCTION";
        delete next.clientKey;
        delete next.allowPrivateKeyToSigner;
        return next;
      })() : { baseUrl: "", clientId: "", clientSecret: "", privateKey: "", signatureAuthPrivateKey: "", accessTokenUrl: "/api/v1.0/access-token/b2b", signatureAccessTokenMode: "FUNCTION", signatureServiceMode: "FUNCTION", rsaEncoding: "base64", hmacEncoding: "base64", timestampConfig: { offsetMinutes: 420, includeMillis: false }, channelId: "", deviceId: "", partnerId: "", origin: "", ipAddress: "", latitude: "", longitude: "" };
      setDraft({ name: item?.name ?? "", parentId: "", data });
      return;
    }
    if (kind === "api_workspace_user") {
      setDraft(item ? { name: item.name, parentId: "", data: { ...item.data } } : { name: "", parentId: "", data: { username: "", email: "", team: "", description: "", active: true } });
      return;
    }
    setDraft(item ? { name: item.name, parentId: item.parentId ?? "", data: { ...item.data, email: value(item, "email") || value(item, "username"), password: "" } } : { name: "", parentId: "", data: { email: "", password: "" } });
  }

  const patch = (key: string, entry: string | boolean | Record<string, unknown>) => setDraft((old) => ({ ...old, data: { ...old.data, [key]: entry } }));

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setModalError(""); setError("");
    try {
      const data = { ...draft.data }; if (typeof data.config === "string") data.config = JSON.parse(data.config);
      await api("save", { kind: kind === "sim_provider" ? "sim_provider" : kind, id: editing && editing !== "new" ? editing.id : undefined, ...draft, data });
      await reload(); await loadList(); setEditing(null); setNotice("Master Data disimpan.");
      if (detailProviderId) setServiceReloadToken((token) => token + 1);
    } catch (e) { setModalError((e as Error).message); } finally { setBusy(false); }
  }

  function deleteMessage(item: Item) {
    if (item.kind === "endpoint") return `Hapus Dev Site Endpoint ${item.name} beserta konfigurasi layanan dan templatenya? History Testing tetap disimpan.`;
    if (item.kind === "sim_provider") return `Hapus penyedia ${item.name}? Hapus service turunannya terlebih dahulu.`;
    if (item.kind === "api_workspace_user") return `Hapus User API Workspace ${item.name}? History Testing tetap menyimpan identitas saat request dijalankan.`;
    if (item.kind === "service" || item.kind === "sim_service") return `Hapus API Service ${item.name}? History Testing tetap disimpan.`;
    return `Hapus ${item.name}?`;
  }

  async function remove(item: Item) {
    setBusy(true); setError(""); setPendingDelete(null);
    try {
      await api(item.kind === "endpoint" ? "deleteEndpointConfiguration" : "delete", { id: item.id });
      await reload(); await loadList(); setNotice("Data dihapus.");
      if (detailSiteId === item.id) setDetailSiteId("");
      if (detailProviderId === item.id) setDetailProviderId("");
      if (item.kind === "sim_service") setServiceReloadToken((token) => token + 1);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  function openService(providerId: string, service?: Item) {
    const lockedProvider = service?.parentId || providerId;
    const draft = service ? { providerId: lockedProvider, name: service.name, method: value(service, "method") || "POST", path: value(service, "path") || value(service, "serviceUrl"), channelId: value(service, "channelId"), deviceId: value(service, "deviceId"), partnerId: value(service, "partnerId"), externalId: value(service, "externalId"), defaultBody: value(service, "defaultBody") || value(service, "requestBody") || "{}", expectedHttpStatus: value(service, "expectedHttpStatus"), expectedCode: value(service, "expectedCode") } : { providerId: lockedProvider, name: "", method: "POST", path: "", channelId: "", deviceId: "", partnerId: "", externalId: "", defaultBody: "{}", expectedHttpStatus: "", expectedCode: "" };
    setServiceEditor({ service, providerId: lockedProvider }); setModalError(""); setDiscardServiceOpen(false);
    setServiceDraft(draft);
    setServiceBaseline(JSON.stringify(draft));
  }

  const serviceFormDirty = !!serviceEditor && JSON.stringify(serviceDraft) !== serviceBaseline;

  function requestCloseService() {
    if (busy) return;
    if (serviceFormDirty) { setDiscardServiceOpen(true); return; }
    setServiceEditor(null); setModalError("");
  }

  function discardService() {
    setDiscardServiceOpen(false);
    setServiceEditor(null);
    setModalError("");
  }

  async function saveService(event: FormEvent) {
    event.preventDefault(); if (!serviceEditor) return;
    const name = serviceDraft.name.trim();
    const path = serviceDraft.path.trim();
    const providerId = serviceEditor.providerId || serviceDraft.providerId;
    if (!providerId) { setModalError("Penyedia Client Simulator wajib dipilih."); return; }
    if (!name || /[\u0000-\u001F\u007F]/.test(serviceDraft.name)) { setModalError("Nama API Service wajib diisi dan tidak boleh berisi baris baru."); return; }
    if (!path.startsWith("/") || path.startsWith("//")) { setModalError("Endpoint harus diawali /."); return; }
    const bodyText = serviceDraft.defaultBody.trim() || "{}";
    try { const parsed = JSON.parse(bodyText); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error(); } catch { setModalError("Default Request Body harus object JSON."); return; }
    if (serviceDraft.expectedHttpStatus && !(Number(serviceDraft.expectedHttpStatus) >= 100 && Number(serviceDraft.expectedHttpStatus) <= 599)) { setModalError("Expected HTTP Status tidak valid."); return; }
    setBusy(true); setModalError("");
    try {
      await api("save", { kind: "sim_service", id: serviceEditor.service?.id, name, parentId: providerId, data: { method: serviceDraft.method, path, channelId: serviceDraft.channelId.trim(), deviceId: serviceDraft.deviceId.trim(), partnerId: serviceDraft.partnerId.trim(), externalId: serviceDraft.externalId.trim(), defaultBody: bodyText, expectedHttpStatus: serviceDraft.expectedHttpStatus ? Number(serviceDraft.expectedHttpStatus) : null, expectedCode: serviceDraft.expectedCode.trim() } });
      await reload(); await loadList(); setServiceEditor(null); setServiceReloadToken((token) => token + 1); setNotice("API Service disimpan.");
    } catch (e) { setModalError((e as Error).message); } finally { setBusy(false); }
  }

  const selectedRecord = connection && connection !== "new" ? connection : undefined;
  const selectedSite = selectedRecord?.kind === "environment" ? selectedRecord : undefined;
  const client = linkDevSite(state.records, selectedSite).client;
  const selectedClient = selectedRecord?.kind === "client" ? selectedRecord : client;
  const owner = users.find((x) => x.id === value(selectedSite, "defaultUserId"));
  const field = (key: string, label: string, multiline = false, secret = false, maxLength?: number) => <label className={`form-field${multiline ? " wide" : ""}`}><span>{label}</span>{multiline ? <textarea rows={6} required={label.endsWith("*")} spellCheck={false} value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} /> : secret ? <PasswordInput autoComplete="off" value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} /> : <input required={label.endsWith("*")} maxLength={maxLength} type={key === "email" ? "email" : "text"} autoComplete="off" value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} />}</label>;
  const ts = asObject(draft.data.timestampConfig) ? draft.data.timestampConfig as { offsetMinutes?: number; includeMillis?: boolean } : { offsetMinutes: 420, includeMillis: false };
  const accessMode = String(draft.data.signatureAccessTokenMode ?? "FUNCTION") === "NONE" ? "FUNCTION" : String(draft.data.signatureAccessTokenMode ?? "FUNCTION");
  const serviceMode = String(draft.data.signatureServiceMode ?? "FUNCTION") === "NONE" ? "FUNCTION" : String(draft.data.signatureServiceMode ?? "FUNCTION");
  const needsSecret = serviceMode === "FUNCTION" || serviceMode === "HIT_API";
  const hitApiSigning = accessMode === "HIT_API" || serviceMode === "HIT_API";
  const newProvider = editing === "new";
  const endpointField = (key: string, label: string, placeholder: string) =>
    <label className="form-field"><span>{label}</span>
      <input required={label.includes("*")} spellCheck={false} autoComplete="off" placeholder={placeholder} value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} />
    </label>;

  const addDisabled = busy || ((kind === "dev_site" || kind === "endpoint") && !users.length);
  const columns = ["NAMA", "DETAIL", "DIPERBARUI", ...(canMutate ? ["AKSI"] : [])];
  const providerName = providers.find((provider) => provider.id === serviceEditor?.providerId)?.name ?? detailProvider?.name ?? "Penyedia";

  return <section className="card master-card">
    <div className="section-header master-toolbar">
      <div><h2>Master Data</h2><p>Kelola identitas pengguna, konfigurasi Dev Site, dan Penyedia Client Simulator dari submodul masing-masing.</p></div>
    </div>
    {importing && <DocumentationImport nested={!!detailSite} users={users} endpoint={importing.endpoint} service={importing.service} api={api} reload={async () => { await reload(); await loadList(); }} onClose={() => setImporting(null)} linkEnvironmentId={detailSite?.id} />}
    <div className="tabs" role="tablist">{(Object.keys(labels) as Kind[]).map((key) => <button key={key} role="tab" aria-selected={kind === key} className={kind === key ? "active" : ""} onClick={() => { setKind(key); setEditing(null); setConnection(null); setServiceEditor(null); setDetailSiteId(""); setDetailProviderId(""); setSearch(""); setPage(1); }}>{labels[key]}</button>)}</div>
    {kind === "dev_site" && !users.length && <p className="helper">Tambahkan User SNAP sebelum membuat Dev Site Client.</p>}

    {detailSite && kind === "dev_site" && (
      <DevSiteClientDetail
        site={detailSite}
        records={state.records}
        users={users}
        api={api}
        busy={busy}
        canMutate={canMutate}
        onClose={() => setDetailSiteId("")}
        onEditClient={() => setConnection(detailSite)}
        onImportService={(endpoint, service) => setImporting({ endpoint, service })}
        onDeleteService={(service) => setPendingDelete(service)}
        setError={setError}
        setNotice={setNotice}
        reload={async () => { await reload(); await loadList(); }}
      />
    )}

    {detailProvider && kind === "sim_provider" && (
      <SimProviderDetail
        provider={detailProvider}
        api={api}
        busy={busy}
        canMutate={canMutate}
        reloadToken={serviceReloadToken}
        serviceFormDirty={serviceFormDirty}
        onClose={() => {
          setServiceEditor(null);
          setModalError("");
          setDiscardServiceOpen(false);
          setDetailProviderId("");
        }}
        onEditProvider={() => open(detailProvider)}
        onAddService={() => openService(detailProvider.id)}
        onEditService={(service) => openService(detailProvider.id, service)}
        onDeleteService={(service) => setPendingDelete(service)}
      />
    )}

    <DataTable
      columns={columns}
      busy={listBusy}
      error={listError}
      empty={kind === "endpoint" && total === 0 && search ? "Tidak ada Dev Site Endpoint yang cocok dengan pencarian." : "Belum ada data."}
      hasRows={items.length > 0}
      search={
        <div className="toolbar-row">
          <label className="form-field grow"><span>Cari</span><input aria-label={`Cari ${labels[kind]}`} value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Nama atau detail" /></label>
          <PageSizeSelect pageSize={pageSize} busy={listBusy || refreshing} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
          <IconButton action="refresh" disabled={refreshing || listBusy || busy} onClick={() => void refreshSubmodule()} title={refreshing ? "Memuat..." : `Refresh ${labels[kind]}`} aria-label={refreshing ? "Memuat" : `Refresh ${labels[kind]}`} />
          {canCreate && <IconButton action="add" tone="primary" disabled={addDisabled || refreshing} onClick={openAdd} label={`Tambah ${labels[kind]}`} title={`Tambah ${labels[kind]}`} aria-label={`Tambah ${labels[kind]}`} />}
        </div>
      }
      footer={<PaginationBar page={page} pageSize={pageSize} total={total} busy={listBusy || refreshing} onPageChange={setPage} />}
    >
      {items.map((item) => {
        const incomplete = item.kind === "client";
        const siteClient = incomplete ? item : linkDevSite(state.records, item).client;
        const linkedServices = services.filter((x) => x.parentId === item.id);
        const linkedSim = state.records.filter((x) => x.kind === "sim_service" && x.parentId === item.id);
        return <tr key={item.id}>
          <td><strong>{item.name}</strong>{incomplete && <span className="cell-caption">Belum dilengkapi</span>}</td>
          <td className="detail-cell">{kind === "snap_user" ? (value(item, "email") || "—") : kind === "api_workspace_user" ? <>{value(item, "username")}<span className="cell-caption">{[value(item, "email"), value(item, "team")].filter(Boolean).join(" · ") || "Tanpa email / unit"}</span><span className={`status-badge ${item.data.active === false ? "cancelled" : "completed"}`}>{item.data.active === false ? "NONAKTIF" : "AKTIF"}</span></> : kind === "dev_site" ? <>{incomplete ? "Pilih Lengkapi untuk menghubungkan User SNAP" : users.find((x) => x.id === value(item, "defaultUserId"))?.name ?? "—"}<span className="cell-caption">{[incomplete ? "Client tersimpan" : "ASPI Sandbox", fieldOf(siteClient, "channelId") && `CHANNEL-ID ${fieldOf(siteClient, "channelId")}`, fieldOf(siteClient, "deviceId") && `X-DEVICE-ID ${fieldOf(siteClient, "deviceId")}`].filter(Boolean).join(" · ")}</span></> : kind === "sim_provider" ? <>{value(item, "baseUrl") || "—"}<span className="cell-caption">{[value(item, "channelId") && `CHANNEL-ID ${value(item, "channelId")}`, value(item, "deviceId") && `X-DEVICE-ID ${value(item, "deviceId")}`, value(item, "partnerId") && `X-PARTNER-ID ${value(item, "partnerId")}`].filter(Boolean).join(" · ") || "Header identitas belum diisi"}</span><span className="cell-caption">AT {String(item.data.signatureAccessTokenMode ?? "FUNCTION")} · SVC {String(item.data.signatureServiceMode ?? "FUNCTION")} · {linkedSim.length} service</span></> : <>{[value(item, "method"), value(item, "path")].filter(Boolean).join(" ") || "—"}<span className="cell-caption">{value(item, "portalUrl") || "URL Aplikasi Pengujian belum diisi"}</span><span className="cell-caption">{linkedServices.map((service) => service.name).join(" · ") || "Belum ada konfigurasi layanan"}</span></>}</td>
          <td>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</td>
          {canMutate && <td><div className="inline-actions">
            {kind === "dev_site" && !incomplete && <IconButton action="detail" disabled={busy} onClick={() => setDetailSiteId(item.id)} />}
            {kind === "sim_provider" && <IconButton action="detail" disabled={busy} onClick={() => setDetailProviderId(item.id)} />}
            {kind === "endpoint"
              ? linkedServices.length > 1
                ? linkedServices.map((service) => <IconButton key={service.id} action="edit" label={`Edit ${service.name}`} title={`Edit ${service.name}`} disabled={busy || !canUpdate} onClick={() => setImporting({ endpoint: item, service })} />)
                : <IconButton action="edit" disabled={busy || !canUpdate} onClick={() => setImporting({ endpoint: item, service: linkedServices[0] })} />
              : kind === "sim_provider"
                ? canUpdate && <IconButton action="edit" disabled={busy} onClick={() => open(item)} />
                : <IconButton action="edit" label={incomplete ? "Lengkapi" : "Edit"} title={incomplete ? "Lengkapi" : "Edit"} showLabel={incomplete} disabled={busy || !canUpdate} onClick={() => kind === "dev_site" ? setConnection(item) : open(item)} />}
            {canDelete && <IconButton action="delete" tone="danger" disabled={busy} onClick={() => setPendingDelete(item)} />}
          </div></td>}
        </tr>;
      })}
    </DataTable>

    {kind === "endpoint" && <p className="helper">Dev Site Endpoint terpisah dari Penyedia Client Simulator. Kelola API Service Dev Site juga dari Detail Dev Site Client.</p>}
    {kind === "sim_provider" && <p className="helper">Client Secret dan Private Key disimpan terenkripsi. Kelola API Service dari tombol Detail pada penyedia.</p>}
    {kind === "api_workspace_user" && <p className="helper">User aktif dapat dipilih sebelum request API Workspace dikirim. Nama dan ID disalin ke History Testing agar audit tetap terbaca jika data user diubah atau dihapus.</p>}

    {pendingDelete && <div className={`modal-backdrop ${detailProvider || detailSite || editing || serviceEditor || connection ? "confirm" : "nested"}`} onClick={(event) => { if (event.target === event.currentTarget && !busy) setPendingDelete(null); }}><div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="delete-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><h2 id="delete-title">Konfirmasi Hapus</h2><p>{pendingDelete.name}</p></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => setPendingDelete(null)}><UiIcon name="close" /></button></div>
      <div className="modal-body"><p>{deleteMessage(pendingDelete)}</p></div>
      <div className="modal-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => setPendingDelete(null)}>Batal</button><button type="button" className="danger-button" disabled={busy} onClick={() => void remove(pendingDelete)}>{busy ? "Menghapus..." : "Konfirmasi"}</button></div>
    </div></div>}

    {editing && <div className={`modal-backdrop${detailProvider ? " nested" : ""}`}><form className="card edit-modal" onSubmit={save} role="dialog" aria-modal="true">
      <div className="modal-header"><div><h2>{editing === "new" ? "Tambah" : "Edit"} {labels[kind]}</h2></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => { setEditing(null); setModalError(""); }}><UiIcon name="close" /></button></div>
      <div className="modal-body">
        {modalError && <div className="form-error" role="alert">{modalError}</div>}
        <div className="form-grid">
          <label className="form-field"><span>Nama *</span><input required maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          {kind === "snap_user" && <>{field("displayUsername", "Username User SNAP")}{field("email", "Email SNAP")}{field("password", "Password SNAP", false, true)}</>}
          {kind === "api_workspace_user" && <>
            {field("username", "Username / ID *", false, false, 80)}
            {field("email", "Email", false, false, 160)}
            {field("team", "Departemen", false, false, 120)}
            <label className="form-field"><span>Status</span><select value={draft.data.active === false ? "inactive" : "active"} onChange={(e) => patch("active", e.target.value === "active")}><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select></label>
            <label className="form-field wide"><span>Catatan</span><textarea rows={4} maxLength={500} value={String(draft.data.description ?? "")} onChange={(e) => patch("description", e.target.value)} /></label>
          </>}
          {kind === "sim_provider" && <>
            {field("baseUrl", "Base URL (HTTPS) *")}
            {field("clientId", "Client ID *")}
            {field("clientSecret", newProvider && needsSecret ? "Client Secret *" : "Client Secret", false, true)}
            {field("partnerId", "X-PARTNER-ID *")}
            {field("channelId", "CHANNEL-ID *", false, false, 5)}
            {field("deviceId", "X-DEVICE-ID *")}
            <div className="signing-pair wide">
              <label className="form-field"><span>Mode Signature Access Token</span><select value={accessMode} onChange={(e) => patch("signatureAccessTokenMode", e.target.value)}><option value="FUNCTION">Function</option><option value="HIT_API">Hit API</option></select></label>
              {accessMode === "FUNCTION" && field("privateKey", "Private Key PEM", true)}
              {accessMode === "FUNCTION" && <p className="helper wide">Opsional saat menyimpan penyedia. Private Key baru diperlukan ketika Function Signature Access Token dijalankan.</p>}
              {accessMode === "FUNCTION" && editing !== "new" && <p className="helper wide">Kosongkan saat edit untuk mempertahankan Private Key yang sudah tersimpan.</p>}
            </div>
            <details className="advanced-settings wide" open={hitApiSigning || undefined}>
              <summary>Pengaturan opsional</summary>
              <div className="form-grid">
                {endpointField("accessTokenUrl", "Endpoint Access Token", "/api/v1.0/access-token/b2b")}
                <div className="signing-pair wide">
                  <span />
                  {accessMode === "HIT_API" ? endpointField("signatureAccessTokenUrl", "Endpoint Signature Authentication *", "/api/v1.0.0/utilities/signature-auth") : <span />}
                  {accessMode === "HIT_API" && field("signatureAuthPrivateKey", "Private Key Signature Authentication", true)}
                  {accessMode === "HIT_API" && <p className="helper wide">Opsional saat menyimpan; diperlukan saat endpoint Signature Authentication dipanggil. Kosongkan saat edit untuk mempertahankan key tersimpan.</p>}
                </div>
                <div className="signing-pair wide">
                  <label className="form-field"><span>Mode Signature Service</span><select value={serviceMode} onChange={(e) => patch("signatureServiceMode", e.target.value)}><option value="FUNCTION">Function</option><option value="HIT_API">Hit API</option></select></label>
                  {serviceMode === "HIT_API" ? endpointField("signatureServiceUrl", "Endpoint Signature Service *", "/api/v1.0.0/utilities/signature-service") : <span />}
                </div>
                <label className="form-field"><span>RSA Encoding</span><select value={String(draft.data.rsaEncoding ?? "base64")} onChange={(e) => patch("rsaEncoding", e.target.value)}><option value="base64">Base64</option><option value="hex">Hex</option></select></label>
                <label className="form-field"><span>HMAC Encoding</span><select value={String(draft.data.hmacEncoding ?? "base64")} onChange={(e) => patch("hmacEncoding", e.target.value)}><option value="base64">Base64</option><option value="hex">Hex</option></select></label>
                <label className="form-field"><span>Offset timezone (menit)</span><input type="number" value={Number(ts.offsetMinutes ?? 420)} onChange={(e) => patch("timestampConfig", { ...ts, offsetMinutes: Number(e.target.value) })} /></label>
                <label className="form-field"><span>Milidetik timestamp</span><select value={ts.includeMillis ? "1" : "0"} onChange={(e) => patch("timestampConfig", { ...ts, includeMillis: e.target.value === "1" })}><option value="0">Tanpa milidetik</option><option value="1">Dengan milidetik</option></select></label>
                {field("origin", "ORIGIN")}
                {field("ipAddress", "X-IP-ADDRESS")}
                {field("latitude", "X-LATITUDE")}
                {field("longitude", "X-LONGITUDE")}
              </div>
            </details>
          </>}
        </div>
        <p className="helper form-footnote">* wajib diisi</p>
      </div>
      <div className="modal-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditing(null); setModalError(""); }}>Batal</button><button className="primary-button" disabled={busy}>{busy ? "Menyimpan..." : "Simpan"}</button></div>
    </form></div>}

    {serviceEditor && <div className="modal-backdrop nested" onClick={(event) => { if (event.target === event.currentTarget && !busy) requestCloseService(); }}><form className="card edit-modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="sim-service-title" onSubmit={saveService} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); requestCloseService(); } }}>
      <div className="modal-header"><div><h2 id="sim-service-title">{serviceEditor.service ? "Edit" : "Tambah"} API Service — {providerName}</h2></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={requestCloseService}><UiIcon name="close" /></button></div>
      <div className="modal-body">
        {modalError && <div className="form-error" role="alert">{modalError}</div>}
        <div className="form-grid">
          <label className="form-field"><span>Penyedia</span><input disabled value={providerName} aria-label="Penyedia Client Simulator" /></label>
          <label className="form-field"><span>Nama API Service *</span><input required maxLength={120} value={serviceDraft.name} onChange={(e) => setServiceDraft({ ...serviceDraft, name: e.target.value })} /></label>
          <label className="form-field"><span>HTTP Method *</span><select required aria-label="HTTP Method" value={serviceDraft.method} onChange={(e) => setServiceDraft({ ...serviceDraft, method: e.target.value })}><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select></label>
          <label className="form-field wide"><span>Endpoint *</span><input required value={serviceDraft.path} onChange={(e) => setServiceDraft({ ...serviceDraft, path: e.target.value })} placeholder="/api/v1.0/..." /></label>
          <label className="form-field wide"><span>Default Request Body JSON</span><textarea rows={8} spellCheck={false} value={serviceDraft.defaultBody} onChange={(e) => setServiceDraft({ ...serviceDraft, defaultBody: e.target.value })} /></label>
          <details className="advanced-settings wide">
            <summary>Override dan expected response</summary>
            <div className="form-grid">
              <label className="form-field"><span>CHANNEL-ID</span><input maxLength={5} value={serviceDraft.channelId} onChange={(e) => setServiceDraft({ ...serviceDraft, channelId: e.target.value })} /></label>
              <label className="form-field"><span>X-DEVICE-ID</span><input value={serviceDraft.deviceId} onChange={(e) => setServiceDraft({ ...serviceDraft, deviceId: e.target.value })} /></label>
              <label className="form-field"><span>X-PARTNER-ID</span><input maxLength={36} value={serviceDraft.partnerId} onChange={(e) => setServiceDraft({ ...serviceDraft, partnerId: e.target.value })} /></label>
              <label className="form-field"><span>X-EXTERNAL-ID</span><input value={serviceDraft.externalId} onChange={(e) => setServiceDraft({ ...serviceDraft, externalId: e.target.value })} /></label>
              <label className="form-field"><span>Expected HTTP Status</span><input value={serviceDraft.expectedHttpStatus} onChange={(e) => setServiceDraft({ ...serviceDraft, expectedHttpStatus: e.target.value })} /></label>
              <label className="form-field"><span>Expected SNAP Response Code</span><input inputMode="numeric" maxLength={7} value={serviceDraft.expectedCode} onChange={(e) => setServiceDraft({ ...serviceDraft, expectedCode: e.target.value })} placeholder="2002700" /></label>
            </div>
          </details>
        </div>
        <p className="helper form-footnote">* wajib diisi · Field kosong memakai default penyedia · History Testing tidak berubah</p>
      </div>
      <div className="modal-footer"><button type="button" className="secondary-button" disabled={busy} onClick={requestCloseService}>Batal</button><button className="primary-button" disabled={busy}>{busy ? "Menyimpan..." : "Simpan"}</button></div>
    </form></div>}
    {discardServiceOpen && <div className="modal-backdrop confirm" onClick={(event) => { if (event.target === event.currentTarget) setDiscardServiceOpen(false); }}><div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="discard-service-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><h2 id="discard-service-title">Buang perubahan?</h2><p>Form API Service masih berisi data yang belum disimpan.</p></div><button type="button" className="close-button" aria-label="Tutup" onClick={() => setDiscardServiceOpen(false)}><UiIcon name="close" /></button></div>
      <div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setDiscardServiceOpen(false)}>Batal</button><button type="button" className="danger-button" onClick={discardService}>Konfirmasi</button></div>
    </div></div>}
    {connection && <ConnectionForm nested={!!detailSite} client={selectedClient} environment={selectedSite} user={owner} users={users} api={api} reload={async () => { await reload(); await loadList(); }} onClose={() => setConnection(null)} onSaved={() => { setConnection(null); setNotice("Dev Site Client disimpan."); }} />}
  </section>;
}
