"use client";

import { useState } from "react";
import UiIcon from "./ui-icon";

export type ApiTransportError = { kind: string; code: string; title: string; message: string; action: string };
export type ApiRequestMetadata = {
  resolvedAddresses?: string[];
  timestamp?: string | null;
  timestampOffsetSeconds?: number;
  contentType?: string | null;
  requestBytes?: number;
};

export type ApiDiagnosticData = {
  historyId?: string;
  endpoint?: string;
  durationMs: number;
  httpStatus: number | null;
  validation: string;
  transportError: ApiTransportError | null;
  diagnostics?: ApiRequestMetadata | null;
};

type StageState = "passed" | "failed" | "skipped";
type Stage = { label: string; detail: string; state: StageState };

function stages(data: ApiDiagnosticData): Stage[] {
  const kind = data.transportError?.kind ?? "";
  const failedAtDns = kind === "dns";
  const failedAtConnection = ["connect_timeout", "connection_refused", "connection_reset", "tls", "network"].includes(kind);
  const failedAtResponse = kind === "request_timeout";
  return [
    { label: "Request", detail: "Konfigurasi dan credential dibentuk backend.", state: "passed" },
    { label: "DNS", detail: failedAtDns ? "Hostname tidak dapat diterjemahkan." : "Hostname berhasil diperiksa.", state: failedAtDns ? "failed" : "passed" },
    {
      label: "TCP / TLS",
      detail: failedAtDns ? "Tidak dijalankan karena DNS gagal." : failedAtConnection ? "Koneksi ke server tujuan gagal." : "Koneksi ke server tujuan berhasil.",
      state: failedAtDns ? "skipped" : failedAtConnection ? "failed" : "passed",
    },
    {
      label: "HTTP",
      detail: failedAtDns || failedAtConnection ? "Belum ada respons HTTP." : failedAtResponse ? "Server tidak mengirim respons tepat waktu." : data.httpStatus == null ? "Tidak ada status HTTP." : `Response HTTP ${data.httpStatus} diterima.`,
      state: failedAtDns || failedAtConnection ? "skipped" : failedAtResponse ? "failed" : data.httpStatus == null ? "skipped" : "passed",
    },
    {
      label: "Validasi",
      detail: data.transportError ? "Tidak dapat diselesaikan karena transport gagal." : `Hasil validasi: ${data.validation || "belum tersedia"}.`,
      state: data.transportError ? "skipped" : data.validation === "failed" ? "failed" : data.validation === "passed" ? "passed" : "skipped",
    },
  ];
}

function diagnosticText(data: ApiDiagnosticData) {
  const metadata = data.diagnostics;
  return [
    `History ID: ${data.historyId || "-"}`,
    `Endpoint: ${data.endpoint || "-"}`,
    `HTTP: ${data.httpStatus ?? "tidak ada"}`,
    `Durasi: ${data.durationMs} ms`,
    `Validasi: ${data.validation || "-"}`,
    `Error: ${data.transportError ? `${data.transportError.code} - ${data.transportError.message}` : "tidak ada"}`,
    `Resolved IP: ${metadata?.resolvedAddresses?.join(", ") || "-"}`,
    `Timestamp: ${metadata?.timestamp || "-"}`,
    `Offset timestamp: ${metadata?.timestampOffsetSeconds ?? 0} detik`,
  ].join("\n");
}

export default function ApiRequestDiagnostics({ data }: { data: ApiDiagnosticData }) {
  const [copied, setCopied] = useState(false);
  const flow = stages(data);
  const error = data.transportError;
  const severity = error || data.validation === "failed" ? "error" : data.validation === "passed" ? "success" : "neutral";

  async function copy() {
    try {
      await navigator.clipboard.writeText(diagnosticText(data));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  }

  return <section className={`api-diagnostic ${severity}`} aria-label="Diagnosis eksekusi API">
    <header className="api-diagnostic-header">
      <span className="api-diagnostic-icon"><UiIcon name={error ? "alert" : severity === "success" ? "check" : "network"} size={22} /></span>
      <div>
        <h3>{error?.title ?? (data.validation === "failed" ? "Response diterima, validasi gagal" : "Request selesai")}</h3>
        <p>{error?.message ?? (data.httpStatus == null ? "Belum ada response HTTP." : `Server mengembalikan HTTP ${data.httpStatus}.`)}</p>
      </div>
      {error?.code && <span className="api-error-code">{error.code}</span>}
    </header>

    <ol className="api-diagnostic-flow">
      {flow.map(stage => <li key={stage.label} className={stage.state}>
        <span><UiIcon name={stage.state === "passed" ? "check" : stage.state === "failed" ? "alert" : "pending"} size={16} /></span>
        <div><strong>{stage.label}</strong><small>{stage.detail}</small></div>
      </li>)}
    </ol>

    {error && <div className="api-diagnostic-action"><strong>Yang perlu dilakukan</strong><p>{error.action}</p></div>}

    <dl className="api-diagnostic-meta">
      <div><dt>Endpoint</dt><dd>{data.endpoint || "—"}</dd></div>
      <div><dt>Durasi</dt><dd>{data.durationMs} ms</dd></div>
      <div><dt>Resolved IP</dt><dd>{data.diagnostics?.resolvedAddresses?.join(", ") || "—"}</dd></div>
      <div><dt>Timestamp</dt><dd>{data.diagnostics?.timestamp || "—"}</dd></div>
      <div><dt>Offset</dt><dd>{data.diagnostics?.timestampOffsetSeconds ?? 0} detik</dd></div>
      <div><dt>History ID</dt><dd>{data.historyId || "—"}</dd></div>
    </dl>

    <button type="button" className="text-button api-copy-diagnostic" onClick={() => void copy()}>
      <UiIcon name="copy" size={15} />{copied ? "Diagnosis disalin" : "Salin diagnosis"}
    </button>
  </section>;
}
