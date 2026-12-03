"use client";

import { navigateTabs } from "./tabs";
import Button from "./button";
import { FormEvent, useCallback, useEffect, useState } from "react";
import EndpointDocumentation from "./endpoint-documentation";
import DocumentationImport from "./documentation-import";
import ConnectionForm from "./connection-form";
import DevSiteClientDetail from "./dev-site-client-detail";
import SimProviderDetail from "./sim-provider-detail";
import AppModal from "./app-modal";
import type { Api, Item, State } from "./model";
import PasswordInput from "./password-input";
import { can } from "./privileges";
import { fieldOf, linkDevSite } from "./dev-site-link";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";
import CredentialProfileFields, { presentCredential } from "./credential-profile-fields";
import ApiServiceManager from "./api-service-manager";
import ModalBackButton from "./modal-back";

type Kind = "snap_user" | "dev_site" | "endpoint" | "sim_provider" | "api_service";
const labels: Record<Kind, string> = { snap_user: "User SNAP", dev_site: "Dev Site Client", endpoint: "Dev Site Endpoint", sim_provider: "Penyedia Client Simulator", api_service: "API Workspace" };
const value = (item: Item | undefined, key: string) => String(item?.data[key] ?? "");

export default function MasterData({ state, api, reload, setError, setNotice, initialKind = "snap_user", initialProviderId = "" }: { state: State; api: Api; reload: () => Promise<void>; setError: (s: string) => void; setNotice: (s: string) => void; initialKind?: Kind; initialProviderId?: string }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [connection, setConnection] = useState<Item | "new" | null>(null);
  const [documentedEndpoint, setDocumentedEndpoint] = useState<Item | null>(null);
  const [detailSiteId, setDetailSiteId] = useState("");
  const [detailProviderId, setDetailProviderId] = useState(initialProviderId);
  const [detailSnapUser, setDetailSnapUser] = useState<Item | null>(null);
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
  const [sort, setSort] = useState("updated_at_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [listBusy, setListBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Item | null>(null);
  const [refProviders, setRefProviders] = useState<Item[]>([]);

  const [detailSite, setDetailSite] = useState<Item | null>(null);
  const [detailProvider, setDetailProvider] = useState<Item | null>(null);

  const moduleAccess = kind === "sim_provider" ? can(state.user, "client_simulator") || can(state.user, "master_data") : can(state.user, "master_data");
  const canCreate = moduleAccess, canUpdate = moduleAccess, canDelete = moduleAccess;
  const canMutate = canCreate || canUpdate;
  const users = state.records.filter((x) => x.kind === "snap_user");
  const providers = refProviders.length ? refProviders : state.records.filter((x) => x.kind === "sim_provider");
  const services = state.records.filter(x => x.kind === "service");

  const loadRefs = useCallback(async () => {
    const providerRes = await api("listMasterData", { kind: "sim_provider", page: 1, pageSize: 50, options: true, optionLimit: 200 });
    setRefProviders(Array.isArray(providerRes.items) ? providerRes.items as Item[] : []);
  }, [api]);

  async function loadList() {
    setListBusy(true); setListError("");
    try {
      const result = await api("listMasterData", { kind, page, pageSize, search, sort }) as { items?: Item[]; total?: number };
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
    if (kind === "api_service") return;
    let active = true;
    const timer = window.setTimeout(() => {
      setListBusy(true);
      void api("listMasterData", { kind, page, pageSize, search, sort }).then((result) => {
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
  }, [kind, page, pageSize, search, sort, api]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void loadRefs().catch(() => { if (active) setRefProviders([]); });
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
      setDraft({ name: item?.name ?? "", parentId: "", data: presentCredential(item?.data ?? null) });
      return;
    }
    setDraft(item ? { name: item.name, parentId: item.parentId ?? "", data: kind === "snap_user" ? { email: value(item, "email") || value(item, "username"), password: "" } : { ...item.data } } : { name: "", parentId: "", data: { email: "", password: "" } });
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
  const field = (key: string, label: string, multiline = false, secret = false, maxLength?: number) => <label className={`form-field${multiline ? " wide" : ""}`}><span>{label}</span>{multiline ? <textarea rows={6} required={label.endsWith("*")} spellCheck={false} value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} /> : secret ? <PasswordInput required={label.endsWith("*")} autoComplete="off" value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} /> : <input required={label.endsWith("*")} maxLength={maxLength} type={key === "email" ? "email" : "text"} autoComplete="off" value={String(draft.data[key] ?? "")} onChange={(e) => patch(key, e.target.value)} />}</label>;
  const hasSaved = (key: string) => Boolean(editing && editing !== "new" && editing.data[key]);

  const addDisabled = busy || ((kind === "dev_site" || kind === "endpoint") && !users.length);
  const columns = ["NAMA", "DETAIL", "DIPERBARUI", "AKSI"];
  const providerName = providers.find((provider) => provider.id === serviceEditor?.providerId)?.name ?? detailProvider?.name ?? "Penyedia";

  return <section className="card master-card">
    {documentedEndpoint && <EndpointDocumentation endpoint={documentedEndpoint} services={services.filter(item => item.parentId === documentedEndpoint.id)} onClose={() => setDocumentedEndpoint(null)} />}
    {importing && <DocumentationImport nested={!!detailSite} users={users} endpoint={importing.endpoint} service={importing.service} api={api} reload={async () => { await reload(); await loadList(); }} onClose={() => setImporting(null)} linkEnvironmentId={detailSite?.id} />}
    <div className="tabs" role="tablist" aria-label="Master Data" onKeyDown={navigateTabs}>{(Object.keys(labels) as Kind[]).map((key) => <button key={key} role="tab" tabIndex={kind === key ? 0 : -1} aria-selected={kind === key} className={kind === key ? "active" : ""} onClick={() => { setKind(key); setEditing(null); setConnection(null); setServiceEditor(null); setDetailSiteId(""); setDetailProviderId(""); setSearch(""); setPage(1); }}>{labels[key]}</button>)}</div>
    {kind === "api_service" && <ApiServiceManager api={api} setError={setError} setNotice={setNotice} />}
    {kind !== "api_service" && <>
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
      empty={search ? `Tidak ada ${labels[kind]} yang cocok dengan pencarian.` : "Belum ada data."}
      hasRows={items.length > 0}
      search={
        <div className="toolbar-row">
          <label className="form-field grow"><span>Cari</span><input aria-label={`Cari ${labels[kind]}`} value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Nama atau detail" /></label>
          <label className="form-field"><span>Urutan</span>
            <select value={sort} onChange={event => { setPage(1); setSort(event.target.value); }}>
              <option value="updated_at_desc">Terakhir diperbarui</option>
              <option value="name_asc">Nama A–Z</option>
              <option value="name_desc">Nama Z–A</option>
            </select>
          </label>
          <PageSizeSelect pageSize={pageSize} busy={listBusy || refreshing} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
          <IconButton action="refresh" busy={refreshing} disabled={refreshing || listBusy || busy} onClick={() => void refreshSubmodule()} label={refreshing ? "Memuat..." : `Refresh ${labels[kind]}`} />
          {canCreate && <IconButton action="add" disabled={addDisabled || refreshing} onClick={openAdd} label={`Tambah ${labels[kind]}`} />}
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
          <td className="detail-cell">{kind === "snap_user" ? (value(item, "email") || "-") : kind === "dev_site" ? <>{incomplete ? "Pilih Lengkapi untuk menghubungkan User SNAP" : users.find((x) => x.id === value(item, "defaultUserId"))?.name ?? "-"}<span className="cell-caption">{[incomplete ? "Client tersimpan" : "ASPI Sandbox", fieldOf(siteClient, "channelId") && `CHANNEL-ID ${fieldOf(siteClient, "channelId")}`, fieldOf(siteClient, "deviceId") && `X-DEVICE-ID ${fieldOf(siteClient, "deviceId")}`].filter(Boolean).join(" · ")}</span></> : kind === "sim_provider" ? <>{value(item, "baseUrl") || "-"}<span className="cell-caption">{[value(item, "channelId") && `CHANNEL-ID ${value(item, "channelId")}`, value(item, "deviceId") && `X-DEVICE-ID ${value(item, "deviceId")}`, value(item, "partnerId") && `X-PARTNER-ID ${value(item, "partnerId")}`].filter(Boolean).join(" · ") || "Header identitas belum diisi"}</span><span className="cell-caption">AT {String(item.data.signatureAccessTokenMode ?? "FUNCTION")} · SVC {String(item.data.signatureServiceMode ?? "FUNCTION")} · {linkedSim.length} service</span></> : <>{[value(item, "method"), value(item, "path")].filter(Boolean).join(" ") || "-"}<span className="cell-caption">{value(item, "portalUrl") || "URL Aplikasi Pengujian belum diisi"}</span><span className="cell-caption">{linkedServices.map((service) => service.name).join(" · ") || "Belum ada konfigurasi layanan"}</span></>}</td>
          <td>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</td>
          <td><div className="inline-actions">
            {kind === "snap_user" && <IconButton action="detail" size="sm" label={`Detail ${item.name}`} disabled={busy} onClick={() => setDetailSnapUser(item)} />}
            {kind === "dev_site" && !incomplete && <IconButton action="detail" size="sm" disabled={busy} onClick={() => setDetailSiteId(item.id)} />}
            {kind === "endpoint" && <IconButton action="detail" size="sm" label={`Detail ${item.name}`} title="Detail dokumentasi endpoint" onClick={() => setDocumentedEndpoint(item)} />}
            {kind === "sim_provider" && <IconButton action="detail" size="sm" disabled={busy} onClick={() => setDetailProviderId(item.id)} />}
            {canMutate && (kind === "endpoint"
              ? linkedServices.length > 1
                ? linkedServices.map((service) => <IconButton key={service.id} action="edit" size="sm" label={`Edit ${service.name}`} title={`Edit ${service.name}`} disabled={busy || !canUpdate} onClick={() => setImporting({ endpoint: item, service })} />)
                : <IconButton action="edit" size="sm" disabled={busy || !canUpdate} onClick={() => setImporting({ endpoint: item, service: linkedServices[0] })} />
              : kind === "sim_provider"
                ? canUpdate && <IconButton action="edit" size="sm" disabled={busy} onClick={() => open(item)} />
                : <IconButton action="edit" size="sm" label={incomplete ? "Lengkapi" : "Edit"} title={incomplete ? "Lengkapi" : "Edit"} showLabel={incomplete} disabled={busy || !canUpdate} onClick={() => kind === "dev_site" ? setConnection(item) : open(item)} />)}
            {canDelete && <IconButton action="delete" size="sm" disabled={busy} onClick={() => setPendingDelete(item)} />}
          </div></td>
        </tr>;
      })}
    </DataTable>

    {kind === "endpoint" && <p className="helper">Dev Site Endpoint terpisah dari Penyedia Client Simulator. Kelola API Service Dev Site juga dari Detail Dev Site Client.</p>}
    {kind === "sim_provider" && <p className="helper">Client Secret dan Private Key disimpan terenkripsi. Kelola API Service dari tombol Detail pada penyedia.</p>}
    {detailSnapUser && (() => {
      const linkedSites = state.records.filter((row) => row.kind === "environment" && value(row, "defaultUserId") === detailSnapUser.id);
      return (
        <AppModal
          open
          size="md"
          title={detailSnapUser.name}
          description="Detail akun User SNAP untuk sesi portal ASPI."
          labelledBy="snap-user-detail-title"
          onClose={() => setDetailSnapUser(null)}
          footer={
            <div className="modal-footer-spread">
              <div className="inline-actions">
                {canUpdate && <IconButton action="edit" disabled={busy} label="Edit User SNAP" onClick={() => { const target = detailSnapUser; setDetailSnapUser(null); open(target); }} />}
              </div>
              <Button variant="secondary" onClick={() => setDetailSnapUser(null)}>Tutup</Button>
            </div>
          }
        >
          <section className="detail-summary" aria-label="Ringkasan User SNAP">
            <dl>
              <dt>Nama</dt><dd>{detailSnapUser.name}</dd>
              <dt>Email portal ASPI</dt><dd>{value(detailSnapUser, "email") || "-"}</dd>
              <dt>Password</dt><dd>{detailSnapUser.data.password ? "Tersimpan terenkripsi" : "Belum diisi"}</dd>
              <dt>Dev Site Client</dt><dd>{linkedSites.length ? linkedSites.map((s) => s.name).join(", ") : "Belum terhubung"}</dd>
              <dt>Diperbarui</dt><dd>{new Date(detailSnapUser.updatedAt).toLocaleString("id-ID")}</dd>
            </dl>
          </section>
        </AppModal>
      );
    })()}
    {pendingDelete && <div className={`modal-backdrop ${detailProvider || detailSite || editing || serviceEditor || connection ? "confirm" : "nested"}`} onClick={(event) => { if (event.target === event.currentTarget && !busy) setPendingDelete(null); }}><div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="delete-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><ModalBackButton onClick={() => setPendingDelete(null)} disabled={busy} /><div><h2 id="delete-title">Konfirmasi Hapus</h2><p>{pendingDelete.name}</p></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => setPendingDelete(null)}><UiIcon name="close" /></button></div>
      <div className="modal-body"><p>{deleteMessage(pendingDelete)}</p></div>
      <div className="modal-footer"><Button variant="secondary" disabled={busy} onClick={() => setPendingDelete(null)}>Batal</Button><Button variant="danger" busy={busy} onClick={() => void remove(pendingDelete)}>Konfirmasi</Button></div>
    </div></div>}

    {editing && <div className={`modal-backdrop${detailProvider ? " nested" : ""}`}><form className="card edit-modal" onSubmit={save} role="dialog" aria-modal="true">
      <div className="modal-header"><ModalBackButton onClick={() => { setEditing(null); setModalError(""); }} disabled={busy} /><div><h2>{editing === "new" ? "Tambah" : "Edit"} {labels[kind]}</h2></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => { setEditing(null); setModalError(""); }}><UiIcon name="close" /></button></div>
      <div className="modal-body">
        {modalError && <div className="form-error" role="alert">{modalError}</div>}
        <div className="form-grid">
          <label className="form-field"><span>Nama *</span><input required maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          {kind === "snap_user" && <>{field("email", "Email SNAP *")}{field("password", hasSaved("password") ? "Password SNAP (tersimpan)" : "Password SNAP *", false, true)}</>}
          {kind === "sim_provider" && <CredentialProfileFields data={draft.data} saved={hasSaved} onChange={patch} />}
        </div>
        <p className="helper form-footnote">* wajib diisi</p>
      </div>
      <div className="modal-footer"><Button variant="secondary" disabled={busy} onClick={() => { setEditing(null); setModalError(""); }}>Batal</Button><Button type="submit" busy={busy}>Simpan</Button></div>
    </form></div>}

    {serviceEditor && <div className="modal-backdrop nested" onClick={(event) => { if (event.target === event.currentTarget && !busy) requestCloseService(); }}><form className="card edit-modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="sim-service-title" onSubmit={saveService} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); requestCloseService(); } }}>
      <div className="modal-header"><ModalBackButton onClick={requestCloseService} disabled={busy} /><div><h2 id="sim-service-title">{serviceEditor.service ? "Edit" : "Tambah"} API Service - {providerName}</h2></div><button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={requestCloseService}><UiIcon name="close" /></button></div>
      <div className="modal-body">
        {modalError && <div className="form-error" role="alert">{modalError}</div>}
        <div className="form-grid">
          <label className="form-field"><span>Penyedia</span><input disabled value={providerName} aria-label="Penyedia Client Simulator" /></label>
          <label className="form-field"><span>Nama API Service *</span><input required maxLength={120} value={serviceDraft.name} onChange={(e) => setServiceDraft({ ...serviceDraft, name: e.target.value })} /></label>
          <div className="form-row-method-url">
            <label className="form-field"><span>HTTP Method *</span><select required aria-label="HTTP Method" value={serviceDraft.method} onChange={(e) => setServiceDraft({ ...serviceDraft, method: e.target.value })}><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select></label>
            <label className="form-field"><span>Endpoint *</span><input required value={serviceDraft.path} onChange={(e) => setServiceDraft({ ...serviceDraft, path: e.target.value })} placeholder="/api/v1.0/..." /></label>
          </div>
          <details className="advanced-settings wide">
            <summary>Body, override dan expected response</summary>
      <div className="form-grid">
          <label className="form-field wide"><span>Default Request Body JSON</span><textarea className="code-editor" rows={8} spellCheck={false} value={serviceDraft.defaultBody} onChange={(e) => setServiceDraft({ ...serviceDraft, defaultBody: e.target.value })} /></label>
              <div className="form-row-compact-3">
                <label className="form-field"><span>CHANNEL-ID</span><input maxLength={5} value={serviceDraft.channelId} onChange={(e) => setServiceDraft({ ...serviceDraft, channelId: e.target.value })} /></label>
                <label className="form-field"><span>Expected HTTP Status</span><input inputMode="numeric" maxLength={3} value={serviceDraft.expectedHttpStatus} onChange={(e) => setServiceDraft({ ...serviceDraft, expectedHttpStatus: e.target.value })} placeholder="200" /></label>
                <label className="form-field"><span>Expected SNAP Response Code</span><input inputMode="numeric" maxLength={7} value={serviceDraft.expectedCode} onChange={(e) => setServiceDraft({ ...serviceDraft, expectedCode: e.target.value })} placeholder="2002700" /></label>
              </div>
              <label className="form-field"><span>X-DEVICE-ID</span><input value={serviceDraft.deviceId} onChange={(e) => setServiceDraft({ ...serviceDraft, deviceId: e.target.value })} /></label>
              <label className="form-field"><span>X-PARTNER-ID</span><input maxLength={36} value={serviceDraft.partnerId} onChange={(e) => setServiceDraft({ ...serviceDraft, partnerId: e.target.value })} /></label>
              <label className="form-field wide"><span>X-EXTERNAL-ID</span><input value={serviceDraft.externalId} onChange={(e) => setServiceDraft({ ...serviceDraft, externalId: e.target.value })} /></label>
            </div>
          </details>
        </div>
        <p className="helper form-footnote">* wajib diisi · Field kosong memakai default penyedia · History Testing tidak berubah</p>
      </div>
      <div className="modal-footer"><Button variant="secondary" disabled={busy} onClick={requestCloseService}>Batal</Button><Button type="submit" busy={busy}>Simpan</Button></div>
    </form></div>}
    {discardServiceOpen && <div className="modal-backdrop confirm" onClick={(event) => { if (event.target === event.currentTarget) setDiscardServiceOpen(false); }}><div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="discard-service-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><ModalBackButton onClick={() => setDiscardServiceOpen(false)} /><div><h2 id="discard-service-title">Buang perubahan?</h2><p>Form API Service masih berisi data yang belum disimpan.</p></div><button type="button" className="close-button" aria-label="Tutup" onClick={() => setDiscardServiceOpen(false)}><UiIcon name="close" /></button></div>
      <div className="modal-footer"><Button variant="secondary" onClick={() => setDiscardServiceOpen(false)}>Batal</Button><Button variant="danger" onClick={discardService}>Konfirmasi</Button></div>
    </div></div>}
    {connection && <ConnectionForm nested={!!detailSite} client={selectedClient} environment={selectedSite} user={owner} users={users} api={api} reload={async () => { await reload(); await loadList(); }} onClose={() => setConnection(null)} onSaved={() => { setConnection(null); setNotice("Dev Site Client disimpan."); }} />}
    </>}
  </section>;
}
