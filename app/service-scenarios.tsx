"use client";

import { useState } from "react";
import ConfirmDialog from "./confirm-dialog";
import IconButton from "./icon-button";

export type ScenarioHeader = { id: string; name: string; description: string; sensitive?: boolean; required?: boolean; visible?: boolean };
export type Scenario = {
  id: string;
  name: string;
  httpStatus: string | number;
  configuredValueIds?: string[];
  values?: Record<string, string>;
  body?: string;
  kind?: "positive" | "negative";
  description?: string;
  code?: string;
  message?: string;
};

export type ScenarioDraft = { name: string; httpStatus: string; configuredValueIds?: string[]; values: Record<string, string>; body: string };

export function emptyScenarioDraft(headers: ScenarioHeader[]): ScenarioDraft {
  return { name: "", httpStatus: "", values: Object.fromEntries(headers.map(header => [header.id, ""])), body: "" };
}

export function scenarioDraftFrom(row: Scenario, headers: ScenarioHeader[]): ScenarioDraft {
  return {
    name: row.name,
    configuredValueIds: row.configuredValueIds,
    httpStatus: row.httpStatus === "" || row.httpStatus == null ? "" : String(row.httpStatus),
    values: Object.fromEntries(headers.map(header => [header.id, row.values?.[header.id] ?? ""])),
    body: row.body ?? "",
  };
}

/** One form for adding and editing a scenario. Header names come from the service definition. */
export default function ScenarioForm({
  headers,
  value,
  bodyMode = "json",
  defaultBody = "",
  onChange,
}: {
  headers: ScenarioHeader[];
  value: ScenarioDraft;
  bodyMode?: string;
  defaultBody?: string;
  onChange: (next: ScenarioDraft) => void;
}) {
  const [clearing, setClearing] = useState<ScenarioHeader | null>(null);
  return <div className="scenario-form">
    <section className="scenario-form-section">
      <h3>Informasi skenario</h3>
      <div className="form-grid">
        <div className="form-row-name-code">
          <label className="form-field"><span>Nama skenario *</span><input required maxLength={120} aria-label="Nama skenario" value={value.name} placeholder="Successful Request" onChange={event => onChange({ ...value, name: event.target.value })} /></label>
          <label className="form-field"><span>Expected HTTP *</span><input required inputMode="numeric" maxLength={3} aria-label="Expected HTTP" value={value.httpStatus} placeholder="200" onChange={event => onChange({ ...value, httpStatus: event.target.value.replace(/\D/g, "").slice(0, 3) })} /></label>
        </div>
      </div>
    </section>
    <section className="scenario-form-section">
      <header className="scenario-section-heading"><h3>Request header</h3>
      <p className="helper">Nilai bawaan bersifat opsional. Kosongkan bila header tidak perlu dikirim, atau bila nilainya dibentuk saat pengujian.</p></header>
      {headers.length ? <div className="table-wrap"><table className="header-kv">
        <thead><tr><th>Key</th><th>Value</th></tr></thead>
        <tbody>
          {headers.map(header => <tr key={header.id}>
            <td className="header-key"><span>{header.name}{header.required ? " *" : ""}</span>{header.description ? <small>{header.description}</small> : null}{header.visible === false && <small>{header.required ? "Wajib · Tersembunyi di tab Request" : "Tersembunyi di tab Request"}</small>}</td>
            <td>
              <div className="field-input-row">
                <input type={header.sensitive || value.configuredValueIds?.includes(header.id) || /authorization|secret|token|password|api.?key|cookie|signature|private.?key/i.test(header.name) ? "password" : "text"} autoComplete="off" aria-label={`Nilai bawaan ${header.name}`} value={value.values[header.id] ?? ""} placeholder={value.configuredValueIds?.includes(header.id) ? "Rahasia tersimpan" : header.required && header.visible === false ? "Wajib diisi" : "Opsional"} onChange={event => onChange({ ...value, values: { ...value.values, [header.id]: event.target.value } })} />
                {value.configuredValueIds?.includes(header.id) && <IconButton action="clear" tone="danger" size="sm" label={`Hapus nilai tersimpan ${header.name}`} onClick={() => setClearing(header)} />}
              </div>
            </td>
          </tr>)}
        </tbody>
      </table></div> : <p className="empty-note">Belum ada request header. Tambahkan header terlebih dahulu.</p>}
    </section>
    {bodyMode !== "none" && <section className="scenario-form-section">
      <header className="scenario-section-heading"><h3>Request body</h3>
      <p className="helper">Nilai bawaan body khusus skenario ini (opsional). Kosongkan untuk memakai template Request Body dari service.</p></header>
      <label className="form-field wide">
        <textarea
          aria-label="Request body skenario"
          className="json-editor"
          rows={7}
          spellCheck={false}
          value={value.body}
          placeholder={defaultBody.trim() ? "Kosongkan untuk memakai template Request Body service" : (bodyMode === "json" ? "{\n  \n}" : "Opsional")}
          onChange={event => onChange({ ...value, body: event.target.value })}
        />
      </label>
    </section>}
    {clearing && <ConfirmDialog title="Hapus nilai tersimpan" subject={clearing.name} message={`Hapus nilai tersimpan pada ${clearing.name}? Rahasia bawaan skenario ini tidak dipakai lagi.`} confirmLabel="Hapus" onCancel={() => setClearing(null)} onConfirm={() => { onChange({ ...value, configuredValueIds: value.configuredValueIds?.filter(id => id !== clearing.id), values: { ...value.values, [clearing.id]: "" } }); setClearing(null); }} />}
  </div>;
}

export function ScenarioTable({ rows, onEdit, onDelete }: { rows: Scenario[]; onEdit: (row: Scenario) => void; onDelete: (row: Scenario) => void }) {
  return <div className="table-wrap">
    <table>
      <thead><tr><th>Nama skenario</th><th>Expected HTTP</th><th>Aksi</th></tr></thead>
      <tbody>
        {rows.map(row => <tr key={row.id}>
          <td>{row.name || "Tanpa nama"}</td>
          <td>{row.httpStatus || "-"}</td>
          <td><div className="inline-actions">
            <IconButton action="edit" size="sm" label={`Edit skenario ${row.name || ""}`} onClick={() => onEdit(row)} />
            <IconButton action="delete" size="sm" label={`Hapus skenario ${row.name || ""}`} onClick={() => onDelete(row)} />
          </div></td>
        </tr>)}
      </tbody>
    </table>
    {!rows.length && <p className="empty-note">Belum ada skenario.</p>}
  </div>;
}
