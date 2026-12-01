import IconButton from "./icon-button";

export type ScenarioHeader = { id: string; name: string; description: string };
export type Scenario = {
  id: string;
  name: string;
  httpStatus: string | number;
  values?: Record<string, string>;
  kind?: "positive" | "negative";
  description?: string;
  code?: string;
  message?: string;
};

export type ScenarioDraft = { name: string; httpStatus: string; values: Record<string, string> };

export function emptyScenarioDraft(headers: ScenarioHeader[]): ScenarioDraft {
  return { name: "", httpStatus: "", values: Object.fromEntries(headers.map(header => [header.id, ""])) };
}

export function scenarioDraftFrom(row: Scenario, headers: ScenarioHeader[]): ScenarioDraft {
  return {
    name: row.name,
    httpStatus: row.httpStatus === "" || row.httpStatus == null ? "" : String(row.httpStatus),
    values: Object.fromEntries(headers.map(header => [header.id, row.values?.[header.id] ?? ""])),
  };
}

/** One form for adding and editing a scenario. Header names come from the service definition. */
export default function ScenarioForm({ headers, value, onChange }: { headers: ScenarioHeader[]; value: ScenarioDraft; onChange: (next: ScenarioDraft) => void }) {
  return <div className="scenario-form">
    <section className="scenario-form-section">
      <h3>Informasi skenario</h3>
      <div className="form-grid">
        <label className="form-field"><span>Nama skenario *</span><input required maxLength={120} aria-label="Nama skenario" value={value.name} placeholder="Successful Request" onChange={event => onChange({ ...value, name: event.target.value })} /></label>
        <label className="form-field"><span>Expected HTTP *</span><input required inputMode="numeric" maxLength={3} aria-label="Expected HTTP" value={value.httpStatus} placeholder="200" onChange={event => onChange({ ...value, httpStatus: event.target.value.replace(/\D/g, "").slice(0, 3) })} /></label>
      </div>
    </section>
    <section className="scenario-form-section">
      <h3>Request header</h3>
      <p className="helper">Nilai bawaan bersifat opsional. Kosongkan bila header tidak perlu dikirim, atau bila nilainya dibentuk saat pengujian.</p>
      {headers.length ? <div className="scenario-header-grid">
        {headers.map(header => <label key={header.id} className="form-field">
          <span>{header.name}</span>
          {header.description ? <small>{header.description}</small> : null}
          <input aria-label={`Nilai bawaan ${header.name}`} value={value.values[header.id] ?? ""} placeholder="Opsional" onChange={event => onChange({ ...value, values: { ...value.values, [header.id]: event.target.value } })} />
        </label>)}
      </div> : <p className="empty-note">Belum ada request header. Tambahkan header terlebih dahulu.</p>}
    </section>
  </div>;
}

export function ScenarioTable({ rows, onEdit, onDelete }: { rows: Scenario[]; onEdit: (row: Scenario) => void; onDelete: (row: Scenario) => void }) {
  return <div className="table-wrap">
    <table>
      <thead><tr><th>Nama skenario</th><th>Expected HTTP</th><th>Aksi</th></tr></thead>
      <tbody>
        {rows.map(row => <tr key={row.id}>
          <td>{row.name || "Tanpa nama"}</td>
          <td>{row.httpStatus || "—"}</td>
          <td><div className="inline-actions">
            <IconButton action="edit" label={`Edit skenario ${row.name || ""}`} onClick={() => onEdit(row)} />
            <IconButton action="delete" tone="danger" label={`Hapus skenario ${row.name || ""}`} onClick={() => onDelete(row)} />
          </div></td>
        </tr>)}
      </tbody>
    </table>
    {!rows.length && <p className="empty-note">Belum ada skenario.</p>}
  </div>;
}
