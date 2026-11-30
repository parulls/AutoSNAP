"use client";

import { useEffect, useState } from "react";
import AppModal from "./app-modal";
import IconButton from "./icon-button";
import UiIcon from "./ui-icon";
import type { Api } from "./model";

type Variable = { id: string; key: string; sensitive: boolean; value: string };
export type WorkspaceEnvironment = { id: string; name: string; is_production: boolean; variables: Variable[] };

export default function ApiWorkspaceEnvironmentModal({ open, api, environments, selectedId, isAdmin, onSelect, onReload, onClose, setError, setNotice }: {
  open: boolean;
  api: Api;
  environments: WorkspaceEnvironment[];
  selectedId: string;
  isAdmin: boolean;
  onSelect: (id: string) => void;
  onReload: () => Promise<void>;
  onClose: () => void;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
}) {
  const [environmentId, setEnvironmentId] = useState("");
  const [name, setName] = useState("");
  const [production, setProduction] = useState(false);
  const [varKey, setVarKey] = useState("BASE_URL");
  const [varValue, setVarValue] = useState("");
  const [varSensitive, setVarSensitive] = useState(false);
  const [editingKey, setEditingKey] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const initial = environments.find(item => item.id === selectedId) ?? environments[0];
      setEnvironmentId(initial?.id ?? ""); setName(initial?.name ?? ""); setProduction(initial?.is_production ?? false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, environments, selectedId]);

  const choose = (id: string) => {
    const environment = environments.find(item => item.id === id);
    setEnvironmentId(id); setName(environment?.name ?? ""); setProduction(environment?.is_production ?? false);
    setEditingKey(""); setVarKey("BASE_URL"); setVarValue(""); setVarSensitive(false);
  };
  const startNew = () => { setEnvironmentId(""); setName(""); setProduction(false); setEditingKey(""); };
  async function saveEnvironment() {
    if (!name.trim()) { setError("Nama environment wajib diisi."); return; }
    setBusy(true);
    try {
      const result = await api("workspaceSaveEnvironment", { id: environmentId || undefined, name, isProduction: production });
      const id = String(result.id ?? environmentId);
      await onReload(); setEnvironmentId(id); onSelect(id); setNotice("Environment disimpan.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function deleteEnvironment() {
    if (!environmentId || !window.confirm(`Hapus environment ${name} beserta seluruh variabelnya?`)) return;
    setBusy(true);
    try {
      await api("workspaceDeleteEnvironment", { id: environmentId });
      if (selectedId === environmentId) onSelect("");
      startNew(); await onReload(); setNotice("Environment dihapus.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function saveVariable() {
    if (!environmentId) { setError("Simpan atau pilih environment terlebih dahulu."); return; }
    setBusy(true);
    try {
      await api("workspaceSaveVariable", { environmentId, key: varKey, value: varValue, sensitive: varSensitive });
      setEditingKey(""); setVarKey("BASE_URL"); setVarValue(""); setVarSensitive(false);
      await onReload(); setNotice("Variable disimpan.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function deleteVariable(variable: Variable) {
    if (!window.confirm(`Hapus variable ${variable.key}?`)) return;
    setBusy(true);
    try { await api("workspaceDeleteVariable", { id: variable.id }); await onReload(); setNotice("Variable dihapus."); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  const current = environments.find(item => item.id === environmentId);
  return <AppModal open={open} title="Kelola environment" description="Variable sensitif dienkripsi di database dan nilainya tidak pernah ditampilkan kembali." busy={busy} onClose={onClose} size="xl" footer={<button type="button" className="primary-button" disabled={busy} onClick={onClose}>Selesai</button>}>
    <div className="environment-toolbar">
      <label className="form-field grow"><span>Environment</span><select value={environmentId} onChange={event => choose(event.target.value)}><option value="">Environment baru</option>{environments.map(item => <option value={item.id} key={item.id}>{item.name}{item.is_production ? " · Production" : ""}</option>)}</select></label>
      <button type="button" className="secondary-button" onClick={startNew}><UiIcon name="plus" /> Baru</button>
    </div>
    <section className="environment-section" aria-label="Detail environment">
      <div className="section-header compact"><div><h3>{environmentId ? "Detail environment" : "Environment baru"}</h3><p>Gunakan nama yang mudah dibedakan, misalnya SIT, UAT, atau Sandbox.</p></div></div>
      <div className="form-grid">
        <label className="form-field"><span>Nama</span><input value={name} maxLength={120} placeholder="Contoh: SIT" onChange={event => setName(event.target.value)} /></label>
        {isAdmin && <label className="check-row compact"><input type="checkbox" checked={production} onChange={event => setProduction(event.target.checked)} /><span>Production<small className="helper">Hanya admin yang dapat menggunakan environment ini.</small></span></label>}
      </div>
      <div className="inline-actions"><button type="button" className="primary-button" disabled={busy} onClick={() => void saveEnvironment()}>{environmentId ? "Simpan perubahan" : "Buat environment"}</button>{environmentId && <button type="button" className="danger-button" disabled={busy} onClick={() => void deleteEnvironment()}>Hapus environment</button>}</div>
    </section>
    <section className="environment-section" aria-label="Variable environment">
      <div className="section-header compact"><div><h3>Variable</h3><p>Panggil pada URL, header, auth, atau body dengan format {"{{NAMA_VARIABLE}}"}.</p></div></div>
      <div className="variable-add-grid">
        <label className="form-field"><span>Nama variable</span><input value={varKey} disabled={!!editingKey} placeholder="BASE_URL" onChange={event => setVarKey(event.target.value.toUpperCase())} /></label>
        <label className="form-field"><span>Nilai</span><input type={varSensitive ? "password" : "text"} autoComplete="off" value={varValue} placeholder={editingKey && varSensitive ? "Kosongkan untuk mempertahankan nilai rahasia" : "https://api.example.com atau {{TIMESTAMP}}"} onChange={event => setVarValue(event.target.value)} /></label>
        <label className="check-row compact"><input type="checkbox" checked={varSensitive} onChange={event => setVarSensitive(event.target.checked)} /><span>Sensitif<small className="helper">Token, password, secret, dan API key otomatis dianggap sensitif.</small></span></label>
        <div className="inline-actions">
          <button type="button" className="primary-button" disabled={busy || !environmentId} onClick={() => void saveVariable()}>{editingKey ? "Simpan perubahan" : "Tambah variable"}</button>
          {editingKey && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditingKey(""); setVarKey("BASE_URL"); setVarValue(""); setVarSensitive(false); }}>Batal</button>}
        </div>
      </div>
      <p className="helper">Tekan ikon edit pada baris untuk mengubah nilai yang sudah ada. {"{{TIMESTAMP}}"} dan {"{{X_TIMESTAMP}}"} tidak perlu disimpan: server mengisinya saat Kirim dengan format yyyy-MM-ddTHH:mm:ss+07:00.</p>
      <div className="table-wrap variable-table"><table><thead><tr><th>Variable</th><th>Nilai</th><th>Jenis</th><th aria-label="Aksi" /></tr></thead><tbody>
        {current?.variables.map(variable => <tr key={variable.id}><td><code>{variable.key}</code></td><td>{variable.sensitive ? "••••••••" : variable.value}</td><td><span className={`status-badge ${variable.sensitive ? "warning" : ""}`}>{variable.sensitive ? "Sensitif" : "Biasa"}</span></td><td><div className="inline-actions"><IconButton action="edit" label={`Edit ${variable.key}`} onClick={() => { setEditingKey(variable.key); setVarKey(variable.key); setVarValue(variable.sensitive ? "" : variable.value); setVarSensitive(variable.sensitive); }} /><IconButton action="delete" tone="danger" label={`Hapus ${variable.key}`} onClick={() => void deleteVariable(variable)} /></div></td></tr>)}
      </tbody></table>{!current?.variables.length && <p className="empty-note">Belum ada variable pada environment ini.</p>}</div>
    </section>
  </AppModal>;
}
