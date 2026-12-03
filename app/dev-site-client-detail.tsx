"use client";

import { useEffect, useMemo, useState } from "react";
import type { Api, Item } from "./model";
import Button from "./button";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";
import { fieldOf, linkDevSite } from "./dev-site-link";
import ConfirmDialog from "./confirm-dialog";
import AppModal from "./app-modal";

const value = (item: Item | undefined, key: string) => String(item?.data[key] ?? "");

type Props = {
  site: Item;
  records: Item[];
  users: Item[];
  api: Api;
  busy: boolean;
  canMutate: boolean;
  onClose: () => void;
  onEditClient: () => void;
  onImportService: (endpoint?: Item, service?: Item) => void;
  onDeleteService: (service: Item) => void;
  setError: (s: string) => void;
  setNotice: (s: string) => void;
  reload: () => Promise<void>;
};

export default function DevSiteClientDetail({ site, records, users, api, busy, canMutate, onClose, onEditClient, onImportService, onDeleteService, setError, setNotice, reload }: Props) {
  const linked = linkDevSite(records, site);
  const owner = users.find((user) => user.id === value(site, "defaultUserId"));
  const linkedIds = useMemo(
    () => (Array.isArray(site.data.linkedServiceIds) ? site.data.linkedServiceIds.map(String) : []),
    [site.data.linkedServiceIds],
  );
  const linkedKey = linkedIds.join("|");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [pendingUnlink, setPendingUnlink] = useState<Item | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [listError, setListError] = useState("");
  const [selectedLink, setSelectedLink] = useState("");
  const effectiveBusy = busy || mutating;

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      // Empty linkedIds → empty linked table (never dump all services as "owned").
      void api("listMasterData", {
        kind: "service",
        page,
        pageSize,
        search,
        linkedOnly: true,
        linkedServiceIds: linkedIds,
      }).then((result) => {
        if (!active) return;
        setItems(Array.isArray(result.items) ? result.items as Item[] : []);
        setTotal(Number(result.total ?? 0));
        setListError("");
        setLoading(false);
      }).catch((error) => {
        if (!active) return;
        setListError((error as Error).message);
        setItems([]);
        setTotal(0);
        setLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [page, pageSize, search, site.id, linkedKey, refreshToken, api, linkedIds]);

  const endpointServices = useMemo(() => {
    const endpointsById = new Map(records.filter((row) => row.kind === "endpoint").map((row) => [row.id, row]));
    return records
      .filter((row) => row.kind === "service" && (!row.parentId || endpointsById.has(row.parentId)))
      .filter((row) => !linkedIds.includes(row.id))
      .map((service) => {
        const ep = service.parentId ? endpointsById.get(service.parentId) : undefined;
        const method = value(ep ?? service, "method") || "POST";
        const path = value(ep ?? service, "path") || value(service, "serviceUrl");
        const suffix = [method, path].filter(Boolean).join(" ");
        return { service, label: suffix ? `${service.name} (${suffix})` : service.name };
      })
      .sort((a, b) => a.service.name.localeCompare(b.service.name, "id"));
  }, [records, linkedIds]);

  async function refreshAll() {
    setMutating(true);
    try {
      await reload();
      setRefreshToken((n) => n + 1);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setMutating(false);
    }
  }

  async function linkSelected() {
    if (!selectedLink || effectiveBusy) return;
    setMutating(true);
    try {
      await api("linkClientServices", { environmentId: site.id, appendServiceIds: [selectedLink] });
      await reload();
      setRefreshToken((n) => n + 1);
      setSelectedLink("");
      setNotice("API Service ditautkan ke Client.");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setMutating(false);
    }
  }

  async function unlink(serviceId: string) {
    if (effectiveBusy) return;
    setMutating(true);
    try {
      await api("linkClientServices", { environmentId: site.id, removeServiceIds: [serviceId] });
      await reload();
      setRefreshToken((n) => n + 1);
      setNotice("Tautan API Service dilepas.");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setMutating(false);
    }
  }

  const identitySummary = [
    fieldOf(linked.client, "channelId") && `CHANNEL-ID ${fieldOf(linked.client, "channelId")}`,
    fieldOf(linked.client, "deviceId") && `X-DEVICE-ID ${fieldOf(linked.client, "deviceId")}`,
    linked.client?.partnerId && `X-PARTNER-ID ${linked.client.partnerId}`,
  ].filter(Boolean).join(" · ") || "Header identitas belum lengkap";

  return (
    <>
      <AppModal
        open
        size="xl"
        title={site.name}
        description={`User SNAP: ${owner?.name ?? "-"} · ${identitySummary}`}
        labelledBy="dev-site-client-detail-title"
        busy={busy}
        onClose={onClose}
        footer={
          <div className="modal-footer-spread">
            <div className="inline-actions">
              {canMutate && <IconButton action="edit" disabled={busy} onClick={onEditClient} label="Edit Client" />}
            </div>
            <Button variant="secondary" disabled={busy} onClick={onClose}>Tutup</Button>
          </div>
        }
      >
        <div className="provider-detail-body">
          <div className="section-header compact">
            <div>
              <h3>API Service</h3>
              <p>Layanan Dev Site yang ditautkan ke Client ini. Tidak termasuk API Service Client Simulator.</p>
            </div>
          </div>
          <DataTable
            columns={["NAMA", "METHOD / PATH", "DIPERBARUI", ...(canMutate ? ["AKSI"] : [])]}
            busy={loading}
            error={listError}
            empty={linkedIds.length ? "Tidak ada API Service yang cocok." : "Belum ada API Service ditautkan ke Client ini. Tambah baru atau pilih dari Dev Site Endpoint."}
            hasRows={items.length > 0}
            search={
              <div className="form-grid">
                <div className="toolbar-row wide">
                  <label className="form-field grow"><span>Cari API Service</span><input aria-label="Cari API Service Client" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Nama, method, atau path" /></label>
                  <PageSizeSelect pageSize={pageSize} busy={loading} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
                  <IconButton action="refresh" busy={loading || mutating} disabled={effectiveBusy} onClick={() => void refreshAll()} label="Refresh API Service" />
                  {canMutate && <IconButton action="add" disabled={effectiveBusy} onClick={() => onImportService()} label="Tambah API Service" />}
                </div>
                {canMutate && (
                  <div className="form-field wide">
                    <label htmlFor="dev-site-link-select">Tautkan dari Dev Site Endpoint</label>
                    <div className="field-input-row">
                      <select id="dev-site-link-select" aria-label="Pilih API Service dari Dev Site Endpoint" value={selectedLink} onChange={(e) => setSelectedLink(e.target.value)} disabled={effectiveBusy || !endpointServices.length}>
                        <option value="">{endpointServices.length ? "Pilih API Service Dev Site Endpoint" : "Semua API Service Dev Site Endpoint sudah ditautkan"}</option>
                        {endpointServices.map(({ service, label }) => <option key={service.id} value={service.id}>{label}</option>)}
                      </select>
                      <IconButton action="link" tone="success" label="Tautkan API Service" busy={mutating} disabled={effectiveBusy || !selectedLink} onClick={() => void linkSelected()} />
                    </div>
                  </div>
                )}
              </div>
            }
            footer={<PaginationBar page={page} pageSize={pageSize} total={total} busy={loading} onPageChange={setPage} />}
          >
            {items.map((item) => {
              const endpoint = records.find((row) => row.id === item.parentId && row.kind === "endpoint");
              return (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong><span className="cell-caption">{endpoint?.name ?? "Endpoint"}</span></td>
                  <td>{[value(endpoint ?? item, "method") || "POST", value(endpoint ?? item, "path") || value(item, "serviceUrl")].filter(Boolean).join(" ")}</td>
                  <td>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</td>
                  {canMutate && (
                    <td>
                      <div className="inline-actions">
                        <IconButton action="edit" size="sm" disabled={effectiveBusy} onClick={() => onImportService(endpoint, item)} />
                        {linkedIds.includes(item.id) && <IconButton action="unlink" size="sm" label="Lepas tautan" disabled={effectiveBusy} onClick={() => setPendingUnlink(item)} />}
                        <IconButton action="delete" size="sm" disabled={effectiveBusy} onClick={() => onDeleteService(item)} />
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </DataTable>
        </div>
      </AppModal>
      {pendingUnlink && <ConfirmDialog title="Lepas tautan" subject={pendingUnlink.name} message={`Lepas ${pendingUnlink.name} dari ${site.name}? Service tidak dihapus, tetapi client ini tidak lagi memakainya.`} confirmLabel="Lepas" busy={effectiveBusy} onCancel={() => { if (!effectiveBusy) setPendingUnlink(null); }} onConfirm={() => void unlink(pendingUnlink.id).then(() => setPendingUnlink(null))} />}
    </>
  );
}
