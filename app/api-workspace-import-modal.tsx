"use client";

import { useRef, useState } from "react";
import type { Api } from "./model";
import AppModal from "./app-modal";
import UiIcon from "./ui-icon";

type Summary = { kind: string; requests: number; folders: number; variables: number; warnings: string[] };

export default function ApiWorkspaceImportModal({ open, api, onClose, onImported, setError }: {
  open: boolean;
  api: Api;
  onClose: () => void;
  onImported: (result: Record<string, unknown>) => Promise<void>;
  setError: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [document, setDocument] = useState("");
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);

  const close = () => {
    if (busy) return;
    setFileName(""); setDocument(""); setSummary(null); onClose();
  };
  async function submit() {
    if (!document) { setError("Pilih file Postman JSON terlebih dahulu."); return; }
    setBusy(true); setError("");
    try {
      const result = await api("workspaceImportPostman", { document });
      const next = {
        kind: String(result.kind ?? ""),
        requests: Number(result.requests ?? 0),
        folders: Number(result.folders ?? 0),
        variables: Number(result.variables ?? 0),
        warnings: Array.isArray(result.warnings) ? result.warnings.map(String) : [],
      };
      setSummary(next);
      await onImported(result);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <AppModal
    open={open}
    title="Impor dari Postman"
    description="Mendukung Postman Collection v2.0/v2.1 dan Postman Environment JSON. Folder, request, auth, header, query, body, dan variable dipertahankan."
    busy={busy}
    onClose={close}
    footer={<><button type="button" className="secondary-button" disabled={busy} onClick={close}>{summary ? "Tutup" : "Batal"}</button>{!summary && <button type="button" className="primary-button" disabled={busy || !document} onClick={() => void submit()}>{busy ? "Mengimpor…" : "Impor sekarang"}</button>}</>}
  >
    {!summary ? <>
      <button type="button" className="workspace-dropzone" onClick={() => inputRef.current?.click()}>
        <UiIcon name="download" size={22} />
        <strong>{fileName || "Pilih file JSON"}</strong>
        <span>Maksimal 210 KB. File diproses dan divalidasi di server AutoSNAP.</span>
      </button>
      <input ref={inputRef} className="sr-only" type="file" accept="application/json,.json" onChange={event => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 210000) { setError("File Postman maksimal 210 KB."); event.target.value = ""; return; }
        const reader = new FileReader();
        reader.onload = () => { setFileName(file.name); setDocument(String(reader.result ?? "")); };
        reader.onerror = () => setError("File Postman tidak dapat dibaca.");
        reader.readAsText(file);
      }} />
    </> : <div className="import-summary" role="status">
      <div className="status-badge passed">Import selesai</div>
      <h3>{summary.kind === "environment" ? "Environment berhasil dibuat" : `${summary.requests} request dalam ${summary.folders} folder berhasil dibuat`}</h3>
      <p className="helper">{summary.variables} variable ikut diimpor. Variable sensitif disimpan terenkripsi.</p>
      {!!summary.warnings.length && <div className="validation-box"><strong>Perlu ditinjau</strong><ul>{summary.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></div>}
    </div>}
  </AppModal>;
}
