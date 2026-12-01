import { useState } from "react";
import IconButton from "./icon-button";
import OptionalFields from "./optional-fields";

export type Scenario = {
  id: string; kind: "positive" | "negative"; name: string; description: string;
  httpStatus: string | number; code: string; message: string;
};

export default function ScenarioEditor({ rows, onChange }: { rows: Scenario[]; onChange: (rows: Scenario[]) => void }) {
  const [openId, setOpenId] = useState("");
  function update(id: string, patch: Partial<Scenario>) {
    onChange(rows.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  return <section className="service-fields wide">
    <div className="section-header"><h3>Skenario pengujian</h3>
      <button type="button" className="secondary-button" disabled={rows.length >= 100} onClick={() => { const id = crypto.randomUUID(); setOpenId(id); onChange([...rows, { id, kind: "positive", name: "", description: "", httpStatus: "", code: "", message: "" }]); }}>Tambah skenario</button>
    </div>
    {rows.map((row, index) => <details key={row.id} className="scenario-fold" open={openId === row.id}>
      <summary onClick={event => { event.preventDefault(); setOpenId(openId === row.id ? "" : row.id); }}>
        <span className="scenario-fold-title">{row.name || `Skenario ${index + 1}`}</span>
        <span className={`status-badge ${row.kind === "negative" ? "failed" : "passed"}`}>{row.kind === "negative" ? "Negatif" : "Positif"}</span>
        <span className="cell-caption">HTTP {row.httpStatus || "—"}</span>
      </summary>
      <div className="form-grid">
        <label className="form-field"><span>Nama skenario *</span><input required maxLength={120} value={row.name} onChange={e => update(row.id, { name: e.target.value })} /></label>
        <label className="form-field"><span>Jenis *</span><select required value={row.kind} onChange={e => update(row.id, { kind: e.target.value as Scenario["kind"] })}><option value="positive">Positif</option><option value="negative">Negatif</option></select></label>
        <label className="form-field wide"><span>Deskripsi *</span><textarea required rows={2} maxLength={1000} value={row.description} placeholder="Kondisi dan hasil yang diharapkan" onChange={e => update(row.id, { description: e.target.value })} /></label>
        <label className="form-field"><span>Expected HTTP *</span><input required type="number" min={100} max={599} value={row.httpStatus} onChange={e => update(row.id, { httpStatus: e.target.value })} /></label>
        <OptionalFields title="Validasi body opsional">
          <label className="form-field"><span>Response code</span><input maxLength={7} value={row.code} placeholder="4031105 atau 401xx01" onChange={e => update(row.id, { code: e.target.value })} /></label>
          <label className="form-field"><span>Response message persis</span><input maxLength={200} value={row.message} placeholder="Account Inactive" onChange={e => update(row.id, { message: e.target.value })} /></label>
        </OptionalFields>
        <IconButton action="delete" tone="danger" label={`Hapus skenario ${row.name || index + 1}`} onClick={() => onChange(rows.filter(item => item.id !== row.id))} />
      </div>
    </details>)}
  </section>;
}
