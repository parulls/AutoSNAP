"use client";

import { useRef, useState } from "react";
import AppModal from "./app-modal";
import UiIcon from "./ui-icon";
import type { Api } from "./model";

const POSTMAN_FILE_BYTES = 1024 * 1024;

type Result = { imported: number; names: string[]; warnings: string[] };

export default function ApiServiceImportModal({ open, api, onClose, onImported }: {
  open: boolean;
  api: Api;
  onClose: () => void;
  onImported: () => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [collection, setCollection] = useState<File | null>(null);
  const [environment, setEnvironment] = useState<File | null>(null);
  const [error, setError] = useState("");

  function choose(input: HTMLInputElement, setFile: (file: File | null) => void) {
    const file = input.files?.[0] ?? null;
    if (file && file.size > POSTMAN_FILE_BYTES) {
      input.value = "";
      setFile(null);
      setError("Setiap file Postman maksimal 1 MB.");
      return;
    }
    setError("");
    setFile(file);
  }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  function close() {
    if (busy) return;
    setError(""); setCollection(null); setEnvironment(null); setResult(null); onClose();
  }

  async function submit() {
    if (!collection) { setError("Pilih file Postman JSON terlebih dahulu."); return; }
    setBusy(true);
    setError("");
    try {
      const response = await api("workspaceAdminImport", { document: await collection.text(), environment: await environment?.text() });
      setResult({
        imported: Number(response.imported ?? 0),
        names: Array.isArray(response.names) ? response.names.map(String) : [],
        warnings: Array.isArray(response.warnings) ? response.warnings.map(String) : [],
      });
      await onImported();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  return <AppModal open={open} title="Impor Postman" busy={busy} onClose={close} footer={<><button type="button" className="secondary-button" disabled={busy} onClick={close}>{result ? "Tutup" : "Batal"}</button>{!result && <button type="button" className="primary-button" disabled={busy || !collection} onClick={() => void submit()}>{busy ? "Mengimpor…" : "Impor"}</button>}</>}>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!result ? <>
      <button type="button" className="workspace-dropzone" onClick={() => inputRef.current?.click()}>
        <UiIcon name="download" size={22} />
        <strong>{collection?.name || "Pilih Postman Collection *"}</strong>
        <span>Maksimal 1 MB</span>
      </button>
      <input ref={inputRef} className="workspace-import-input" type="file" accept="application/json,.json" aria-label="File Postman JSON" required disabled={busy} onChange={e => choose(e.target, setCollection)} />
      <details className="advanced-settings"><summary>Environment opsional</summary>
        <label className="form-field"><span>Postman Environment (.json)</span><input type="file" accept=".json,application/json" disabled={busy} onChange={e => choose(e.target, setEnvironment)} /></label>
      </details>
    </> : <div className="import-summary" role="status">
      <div className="status-badge passed">{result.imported} service ditambahkan</div>
      {!!result.names.length && <div className="service-import-list">{result.names.map(name => <span className="status-badge" key={name}>{name}</span>)}</div>}
      {!!result.warnings.length && <div className="validation-box"><ul>{result.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></div>}
    </div>}
  </AppModal>;
}
