"use client";

import { useRef, useState } from "react";
import AppModal from "./app-modal";
import UiIcon from "./ui-icon";
import type { Api } from "./model";

const POSTMAN_FILE_BYTES = 1024 * 1024;

type Result = { imported: number; names: string[]; warnings: string[] };

export default function ApiServiceImportModal({ open, api, onClose, onImported, setError }: {
  open: boolean;
  api: Api;
  onClose: () => void;
  onImported: () => Promise<void>;
  setError: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [document, setDocument] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  function close() {
    if (busy) return;
    setFileName(""); setDocument(""); setBaseUrl(""); setResult(null); onClose();
  }

  async function submit() {
    if (!document) { setError("Pilih file Postman JSON terlebih dahulu."); return; }
    setBusy(true);
    try {
      const response = await api("workspaceAdminImport", { document, baseUrl: baseUrl.trim() });
      setResult({
        imported: Number(response.imported ?? 0),
        names: Array.isArray(response.names) ? response.names.map(String) : [],
        warnings: Array.isArray(response.warnings) ? response.warnings.map(String) : [],
      });
      await onImported();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  return <AppModal open={open} title="Impor Postman" busy={busy} onClose={close} footer={<><button type="button" className="secondary-button" disabled={busy} onClick={close}>{result ? "Tutup" : "Batal"}</button>{!result && <button type="button" className="primary-button" disabled={busy || !document} onClick={() => void submit()}>{busy ? "Mengimpor…" : "Impor"}</button>}</>}>
    {!result ? <>
      <button type="button" className="workspace-dropzone" onClick={() => inputRef.current?.click()}>
        <UiIcon name="download" size={22} />
        <strong>{fileName || "Pilih file JSON"}</strong>
        <span>Maksimal 1 MB</span>
      </button>
      <input ref={inputRef} className="workspace-import-input" type="file" accept="application/json,.json" aria-label="File Postman JSON" onChange={event => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > POSTMAN_FILE_BYTES) { setError("File Postman maksimal 1 MB."); event.target.value = ""; return; }
        const reader = new FileReader();
        reader.onload = () => { setFileName(file.name); setDocument(String(reader.result ?? "")); setResult(null); };
        reader.onerror = () => setError("File Postman tidak dapat dibaca.");
        reader.readAsText(file);
      }} />
      <label className="form-field"><span>Override Base URL</span><input value={baseUrl} placeholder="Opsional · https://host" onChange={event => setBaseUrl(event.target.value)} /></label>
    </> : <div className="import-summary" role="status">
      <div className="status-badge passed">{result.imported} service ditambahkan</div>
      {!!result.names.length && <div className="service-import-list">{result.names.map(name => <span className="status-badge" key={name}>{name}</span>)}</div>}
      {!!result.warnings.length && <div className="validation-box"><ul>{result.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></div>}
    </div>}
  </AppModal>;
}
