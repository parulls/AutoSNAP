"use client";

import { useEffect, useState } from "react";
import type { Api, Item } from "./model";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";

const value = (item: Item | undefined, key: string) => String(item?.data[key] ?? "");

type Props = {
  provider: Item;
  api: Api;
  busy: boolean;
  canMutate: boolean;
  onClose: () => void;
  onEditProvider: () => void;
  onAddService: () => void;
  onEditService: (service: Item) => void;
  onDeleteService: (service: Item) => void;
  reloadToken?: number;
};

export default function SimProviderDetail({ provider, api, busy, canMutate, onClose, onEditProvider, onAddService, onEditService, onDeleteService, reloadToken = 0 }: Props) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void api("listMasterData", {
        kind: "sim_service",
        page,
        pageSize,
        search,
        parentId: provider.id,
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
  }, [api, provider.id, page, pageSize, search, reloadToken]);

  return (
    <div className="client-detail-panel" role="region" aria-label={`Detail ${provider.name}`}>
      <div className="section-header">
        <div>
          <h3>{provider.name}</h3>
          <div className="client-detail-meta">
            <span>{value(provider, "baseUrl") || "Base URL belum diisi"}</span>
            <span>{[value(provider, "channelId") && `CHANNEL-ID ${value(provider, "channelId")}`, value(provider, "deviceId") && `X-DEVICE-ID ${value(provider, "deviceId")}`, value(provider, "partnerId") && `X-PARTNER-ID ${value(provider, "partnerId")}`].filter(Boolean).join(" · ") || "Header identitas belum lengkap"}</span>
            <span>AT {String(provider.data.signatureAccessTokenMode ?? "FUNCTION")} · SVC {String(provider.data.signatureServiceMode ?? "FUNCTION")}</span>
          </div>
        </div>
        <div className="inline-actions">
          {canMutate && <IconButton action="edit" disabled={busy} onClick={onEditProvider} />}
          <IconButton action="close" disabled={busy} onClick={onClose} />
        </div>
      </div>

      <div>
        <div className="section-header">
          <div><h3>API Service</h3><p>Layanan milik penyedia ini. History Testing tidak berubah saat menambah atau menghapus konfigurasi.</p></div>
        </div>
        <DataTable
          columns={["NAMA", "METHOD / PATH", "DIPERBARUI", ...(canMutate ? ["AKSI"] : [])]}
          busy={loading}
          error={listError}
          empty="Belum ada API Service pada penyedia ini."
          hasRows={items.length > 0}
          search={
            <div className="toolbar-row">
              <label className="form-field grow"><span>Cari API Service</span><input aria-label="Cari API Service penyedia" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Nama, method, atau path" /></label>
              <PageSizeSelect pageSize={pageSize} busy={loading} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
              {canMutate && <IconButton action="add" tone="primary" disabled={busy} onClick={onAddService} />}
            </div>
          }
          footer={<PaginationBar page={page} pageSize={pageSize} total={total} busy={loading} onPageChange={setPage} />}
        >
          {items.map((item) => (
            <tr key={item.id}>
              <td><strong>{item.name}</strong></td>
              <td>{[value(item, "method") || "POST", value(item, "path") || value(item, "serviceUrl")].filter(Boolean).join(" ")}</td>
              <td>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</td>
              {canMutate && (
                <td>
                  <div className="inline-actions">
                    <IconButton action="edit" disabled={busy} onClick={() => onEditService(item)} />
                    <IconButton action="delete" tone="danger" disabled={busy} onClick={() => onDeleteService(item)} />
                  </div>
                </td>
              )}
            </tr>
          ))}
        </DataTable>
      </div>
    </div>
  );
}
