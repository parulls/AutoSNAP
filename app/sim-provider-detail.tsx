"use client";

import { useEffect, useState } from "react";
import type { Api, Item } from "./model";
import Button from "./button";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";
import AppModal from "./app-modal";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";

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
  /** True when nested service form has unsaved edits. */
  serviceFormDirty?: boolean;
};

export default function SimProviderDetail({
  provider,
  api,
  busy,
  canMutate,
  onClose,
  onEditProvider,
  onAddService,
  onEditService,
  onDeleteService,
  reloadToken = 0,
  serviceFormDirty = false,
}: Props) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [detailService, setDetailService] = useState<Item | null>(null);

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

  function requestClose() {
    if (busy) return;
    if (serviceFormDirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  return (
    <>
      <AppModal
        open
        size="xl"
        title={provider.name}
        description={[
          value(provider, "baseUrl") || "Base URL belum diisi",
          [value(provider, "channelId") && `CHANNEL-ID ${value(provider, "channelId")}`, value(provider, "deviceId") && `X-DEVICE-ID ${value(provider, "deviceId")}`, value(provider, "partnerId") && `X-PARTNER-ID ${value(provider, "partnerId")}`].filter(Boolean).join(" · ") || "Header identitas belum lengkap",
          `AT ${String(provider.data.signatureAccessTokenMode ?? "FUNCTION")} · SVC ${String(provider.data.signatureServiceMode ?? "FUNCTION")}`,
        ].join(" · ")}
        labelledBy="sim-provider-detail-title"
        busy={busy}
        onClose={requestClose}
        footer={
          <div className="modal-footer-spread">
            <div className="inline-actions">
              {canMutate && <IconButton action="edit" disabled={busy} onClick={onEditProvider} label="Edit penyedia" />}
            </div>
            <Button variant="secondary" disabled={busy} onClick={requestClose}>Tutup</Button>
          </div>
        }
      >
        <div className="provider-detail-body">
          <div className="section-header compact">
            <div>
              <h3>API Service</h3>
              <p>Layanan milik penyedia ini. History Testing tidak berubah saat menambah atau menghapus konfigurasi.</p>
            </div>
          </div>
          <DataTable
            columns={["NAMA", "METHOD / PATH", "DIPERBARUI", "AKSI"]}
            busy={loading}
            error={listError}
            empty="Belum ada API Service pada penyedia ini."
            hasRows={items.length > 0}
            search={
              <div className="toolbar-row">
                <label className="form-field grow">
                  <span>Cari API Service</span>
                  <input aria-label="Cari API Service penyedia" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Nama, method, atau path" />
                </label>
                <PageSizeSelect pageSize={pageSize} busy={loading} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
                {canMutate && <IconButton action="add" disabled={busy} onClick={onAddService} label="Tambah API Service" />}
              </div>
            }
            footer={<PaginationBar page={page} pageSize={pageSize} total={total} busy={loading} onPageChange={setPage} />}
          >
            {items.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.name}</strong></td>
                <td>{[value(item, "method") || "POST", value(item, "path") || value(item, "serviceUrl")].filter(Boolean).join(" ")}</td>
                <td>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</td>
                <td>
                  <div className="inline-actions">
                    <IconButton action="detail" size="sm" label={`Detail ${item.name}`} disabled={busy} onClick={() => setDetailService(item)} />
                    {canMutate && <IconButton action="edit" size="sm" disabled={busy} onClick={() => onEditService(item)} />}
                    {canMutate && <IconButton action="delete" size="sm" disabled={busy} onClick={() => onDeleteService(item)} />}
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      </AppModal>

      {detailService && (
        <AppModal
          open
          layer="nested"
          size="lg"
          title={detailService.name}
          description={`${value(detailService, "method") || "POST"} ${value(detailService, "path") || value(detailService, "serviceUrl") || "-"}`}
          labelledBy="sim-service-detail-title"
          onClose={() => setDetailService(null)}
          footer={
            <div className="modal-footer-spread">
              <div className="inline-actions">
                {canMutate && <IconButton action="edit" disabled={busy} label="Edit API Service" onClick={() => { const target = detailService; setDetailService(null); onEditService(target); }} />}
              </div>
              <Button variant="secondary" onClick={() => setDetailService(null)}>Tutup</Button>
            </div>
          }
        >
          <section className="detail-summary" aria-label="Ringkasan API Service">
            <dl>
              <dt>Method</dt><dd>{value(detailService, "method") || "POST"}</dd>
              <dt>Endpoint</dt><dd>{value(detailService, "path") || value(detailService, "serviceUrl") || "-"}</dd>
              <dt>Expected HTTP</dt><dd>{value(detailService, "expectedHttpStatus") || "-"}</dd>
              <dt>Expected SNAP Code</dt><dd>{value(detailService, "expectedCode") || "-"}</dd>
              <dt>X-PARTNER-ID</dt><dd>{value(detailService, "partnerId") || "Mengikuti penyedia"}</dd>
              <dt>X-DEVICE-ID</dt><dd>{value(detailService, "deviceId") || "Mengikuti penyedia"}</dd>
              <dt>CHANNEL-ID</dt><dd>{value(detailService, "channelId") || "Mengikuti penyedia"}</dd>
              <dt>Diperbarui</dt><dd>{new Date(detailService.updatedAt).toLocaleString("id-ID")}</dd>
            </dl>
          </section>
          {value(detailService, "defaultBody") && (
            <details className="json-fold" open>
              <summary>Default Request Body</summary>
              <pre className="snippet-code">{value(detailService, "defaultBody")}</pre>
            </details>
          )}
        </AppModal>
      )}

      {confirmClose && (
        <div className="modal-backdrop confirm" onClick={(event) => { if (event.target === event.currentTarget) setConfirmClose(false); }}>
          <div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="close-dirty-title" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <ModalBackButton onClick={() => setConfirmClose(false)} />
              <div><h2 id="close-dirty-title">Tutup tanpa menyimpan?</h2><p>Form API Service masih berisi perubahan yang belum disimpan.</p></div>
              <button type="button" className="close-button" aria-label="Tutup" onClick={() => setConfirmClose(false)}><UiIcon name="close" size={18} /></button>
            </div>
            <div className="modal-footer">
              <Button variant="secondary" onClick={() => setConfirmClose(false)}>Batal</Button>
              <Button variant="danger" onClick={() => { setConfirmClose(false); onClose(); }}>Konfirmasi</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
