"use client";

import dynamic from "next/dynamic";
import type { Scenario } from "./service-scenarios";
import { useState, type ReactNode } from "react";

const SwaggerOperation = dynamic(() => import("./swagger-operation"), { ssr: false, loading: () => <p role="status">Memuat Swagger UI…</p> });

export type RequestHeaderField = { name: string; value: string; required: boolean; editable: boolean; sensitive: boolean; source?: "master" | "script" | "bearer"; hasDefault?: boolean };
type ParameterField = { name: string; in: "query" | "path"; dataType: string; required: boolean; editable: boolean; defaultValue?: string; description?: string };
type BodyConfig = { mode: string; template: string; editable: boolean; requiredFields: string[] | string; readOnlyFields: string[] | string };
type ResponseCodeField = { httpStatus: number | string | null; code: string; message: string; description?: string };
type ResponseConfig = {
  expectedHttpStatus: number | string | null;
  expectedResponseCode: string | null;
  requiredFields?: string[] | string;
  schema?: Record<string, unknown> | string | null;
  scenarios?: Scenario[];
  responseCodes?: ResponseCodeField[];
};
type ScriptField = { fn: string; header: string };
type DocumentedField = { path: string; type: string; required: boolean; description: string; example: string };

export type ApiServiceDocumentationData = {
  name: string;
  code: string;
  description?: string;
  category?: string;
  active?: boolean;
  method: string;
  endpoint: string;
  headers: RequestHeaderField[];
  parameters: ParameterField[];
  body: BodyConfig;
  authType: string;
  authHeader?: string;
  authIn?: "query" | "header";
  scripts: ScriptField[];
  response: ResponseConfig;
};

const functionNames: Record<string, string> = {
  timestamp: "Timestamp",
  uuid: "UUID",
  external_id: "External ID",
  hmac_sha256: "HMAC-SHA256",
  hmac_sha512: "HMAC-SHA512",
  snap_access_token: "SNAP Access Token",
  snap_service: "SNAP Service Signature",
};

function names(value: string[] | string | undefined) {
  return Array.isArray(value) ? value : String(value ?? "").split(",").map(item => item.trim()).filter(Boolean);
}

function bodyFields(template: string, required: Set<string>) {
  let parsed: unknown;
  try { parsed = JSON.parse(template); } catch { return [] as DocumentedField[]; }
  const rows: DocumentedField[] = [];
  const visit = (value: unknown, path: string) => {
    if (rows.length >= 80) return;
    if (Array.isArray(value)) {
      if (!value.length) rows.push({ path, type: "array", required: required.has(path), description: "", example: "[]" });
      else value.forEach((entry, index) => visit(entry, `${path}[${index}]`));
      return;
    }
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>);
      if (!entries.length) rows.push({ path, type: "object", required: required.has(path), description: "", example: "{}" });
      else entries.forEach(([key, entry]) => visit(entry, path ? `${path}.${key}` : key));
      return;
    }
    rows.push({ path, type: value === null ? "null" : typeof value, required: required.has(path), description: "", example: value == null ? "null" : String(value).slice(0, 80) });
  };
  visit(parsed, "");
  return rows.filter(row => row.path);
}

function schemaObject(value: ResponseConfig["schema"]) {
  if (!value) return null;
  if (typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function schemaFields(schema: Record<string, unknown> | null) {
  if (!schema) return [] as DocumentedField[];
  const rows: DocumentedField[] = [];
  const walk = (node: Record<string, unknown>, path: string, parentRequired: Set<string>) => {
    if (rows.length >= 100) return;
    const properties = node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties as Record<string, unknown> : {};
    const required = new Set(Array.isArray(node.required) ? node.required.map(String) : []);
    for (const [name, raw] of Object.entries(properties)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const field = raw as Record<string, unknown>;
      const fieldPath = path ? `${path}.${name}` : name;
      const exampleValue = field.example ?? field.default ?? (Array.isArray(field.enum) ? field.enum[0] : undefined);
      rows.push({
        path: fieldPath,
        type: String(field.type ?? (field.properties ? "object" : "unknown")),
        required: required.has(name) || parentRequired.has(fieldPath),
        description: String(field.description ?? "").slice(0, 300),
        example: exampleValue === undefined ? "—" : typeof exampleValue === "string" ? exampleValue.slice(0, 80) : JSON.stringify(exampleValue).slice(0, 80),
      });
      if (field.properties) walk(field, fieldPath, parentRequired);
    }
  };
  walk(schema, "", new Set());
  return rows;
}

function schemaExample(schema: Record<string, unknown> | null): unknown {
  if (!schema) return null;
  const build = (node: Record<string, unknown>, depth: number): unknown => {
    if (depth > 5) return null;
    if (node.example !== undefined) return node.example;
    if (node.default !== undefined) return node.default;
    if (Array.isArray(node.enum) && node.enum.length) return node.enum[0];
    if (node.type === "array" && node.items && typeof node.items === "object" && !Array.isArray(node.items)) return [build(node.items as Record<string, unknown>, depth + 1)];
    const properties = node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties as Record<string, unknown> : null;
    if (properties) return Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, value && typeof value === "object" && !Array.isArray(value) ? build(value as Record<string, unknown>, depth + 1) : null]));
    if (node.type === "boolean") return false;
    if (node.type === "integer" || node.type === "number") return 0;
    return `<${String(node.type ?? "value")}>`;
  };
  return build(schema, 0);
}

function endpointInfo(endpoint: string) {
  const version = endpoint.match(/\/v(\d+(?:\.\d+){1,2})(?:\/|$)/i)?.[1] ?? "—";
  try {
    const url = new URL(endpoint);
    return { version, path: `${url.pathname}${url.search}` };
  } catch { return { version, path: endpoint || "—" }; }
}

function requestSnippet(service: ApiServiceDocumentationData) {
  const lines = [`${service.method} ${service.endpoint || "<endpoint>"} HTTP/1.1`];
  const scripted = new Set(service.scripts.map(item => item.header.toLowerCase()));
  for (const header of service.headers) {
    const bearer = header.name.toLowerCase() === "authorization" && service.authType === "bearer";
    const example = bearer ? "Bearer <access token request>" : scripted.has(header.name.toLowerCase()) ? "<dibentuk otomatis>" : `<${header.name}>`;
    lines.push(`${header.name}: ${example}`);
  }
  for (const script of service.scripts) if (!service.headers.some(header => header.name.toLowerCase() === script.header.toLowerCase())) lines.push(`${script.header}: <dibentuk otomatis>`);
  if (service.body.mode === "json" && !service.headers.some(header => header.name.toLowerCase() === "content-type")) lines.push("Content-Type: application/json");
  if (service.body.mode !== "none" && service.body.template) lines.push("", service.body.template);
  return lines.join("\n");
}

function responseSnippet(service: ApiServiceDocumentationData, schema: Record<string, unknown> | null) {
  const generated = schemaExample(schema);
  if (generated !== null) return JSON.stringify(generated, null, 2);
  const required = names(service.response.requiredFields);
  const sample: Record<string, unknown> = {};
  for (const field of required) sample[field] = field === "responseCode" && service.response.expectedResponseCode ? service.response.expectedResponseCode : `<${field}>`;
  return Object.keys(sample).length ? JSON.stringify(sample, null, 2) : "Belum ada schema atau contoh response.";
}

function Access({ editable }: { editable: boolean }) {
  return <span className={`status-badge ${editable ? "running" : ""}`}>{editable ? "Diisi user" : "Dikelola Admin"}</span>;
}

export default function ApiServiceDocumentation({ service, onTryScenario, showSwagger = false }: { service: ApiServiceDocumentationData; onTryScenario?: (id: string) => void; showSwagger?: boolean }) {
  const tabs = ["Overview", "Request", "Response", "Contoh", ...(showSwagger ? ["Swagger UI"] : [])] as const;
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overview");
  const requiredBody = new Set(names(service.body.requiredFields));
  const requestFields = service.body.mode === "json" ? bodyFields(service.body.template, requiredBody) : [];
  const schema = schemaObject(service.response.schema);
  const responseFields = schemaFields(schema);
  const responseCodes = service.response.responseCodes ?? [];
  const endpoint = endpointInfo(service.endpoint);

  return <div className="service-docs">
    <div className="service-doc-overview">
      <div className="service-doc-heading">
        <span className={`method-label method-${service.method.toLowerCase()}`}>{service.method}</span>
        <div><strong>{service.name || "Service belum diberi nama"}</strong><small>{[service.code, service.category].filter(Boolean).join(" · ") || "Konfigurasi baru"}</small></div>
      </div>
      <div className="service-doc-badges">
        <span className="status-badge">{service.authType === "none" ? "No Auth" : service.authType}</span>
        {typeof service.active === "boolean" && <span className={`status-badge ${service.active ? "passed" : "skipped"}`}>{service.active ? "Aktif" : "Nonaktif"}</span>}
      </div>
      <div className="service-doc-endpoint"><span>Endpoint</span><code>{service.endpoint || "Endpoint belum diisi"}</code></div>
    </div>

    <div className="tabs service-doc-tabs" role="tablist" aria-label="Dokumentasi API Service">
      {tabs.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}
    </div>

    {tab === "Swagger UI" && <SwaggerOperation service={service} />}
    {tab === "Overview" && <>
      {service.description && <p className="service-doc-description">{service.description}</p>}
      <section className="service-doc-card">
        <h3>Informasi umum</h3>
        <dl className="service-spec-grid">
          <div><dt>Service code</dt><dd>{service.code || "—"}</dd></div>
          <div><dt>Version</dt><dd>{endpoint.version}</dd></div>
          <div><dt>HTTP method</dt><dd>{service.method}</dd></div>
          <div><dt>Auth</dt><dd>{service.authType === "none" ? "No Auth" : service.authType}</dd></div>
          <div className="wide"><dt>Path</dt><dd><code>{endpoint.path}</code></dd></div>
        </dl>
      </section>
      <section className="service-doc-card">
        <h3>Alur eksekusi</h3>
        <ol className="service-doc-flow"><li>Isi input wajib dan header yang ingin diganti.</li><li>Backend memakai nilai request saat menghitung signature otomatis.</li><li>Request dikirim ke endpoint service.</li><li>Hasil validasi masuk History.</li></ol>
      </section>
    </>}

    {tab === "Request" && <>
      {!!service.parameters.length && <DocTable title="Path & query parameter" headers={["Nama", "Lokasi / tipe", "Wajib", "Akses", "Default"]} rows={service.parameters.map(param => [
        <span key="name"><strong>{param.name}</strong>{param.description && <small>{param.description}</small>}</span>,
        `${param.in} / ${param.dataType}`,
        param.required ? "Ya" : "Tidak",
        <Access key="access" editable={param.editable} />,
        param.defaultValue || "—",
      ])} />}
      {!!service.headers.length && <DocTable title="Header" headers={["Nama", "Wajib", "Sumber nilai"]} rows={service.headers.map(header => [<strong key="name">{header.name}</strong>, header.required ? "Ya" : "Tidak", <Access key="access" editable={header.editable} />])} />}
      {service.body.mode !== "none" && <DocTable title={`Request body · ${service.body.mode.toUpperCase()}`} headers={["Field", "Tipe", "Wajib", "Akses", "Contoh"]} rows={requestFields.length ? requestFields.map(field => [
        <code key="field">{field.path}</code>, field.type, field.required ? "Ya" : "Tidak", <Access key="access" editable />, field.example,
      ]) : [[<span key="body">Body raw</span>, service.body.mode, requiredBody.size ? "Ya" : "Tidak", <Access key="access" editable />, "Lihat contoh"]]} />}
      {!service.parameters.length && !service.headers.length && service.body.mode === "none" && <p className="empty-note compact">Service ini tidak memiliki input request.</p>}
      {!!service.scripts.length && <section className="service-doc-card"><h3>Function otomatis</h3><div className="service-doc-functions">{service.scripts.map((script, index) => <span className="status-badge running" key={`${script.fn}-${script.header}-${index}`}>{functionNames[script.fn] ?? script.fn} → {script.header}</span>)}</div></section>}
    </>}

    {tab === "Response" && <>
      <section className="service-doc-card">
        <h3>Validasi response</h3>
        <div className="service-doc-functions">
          <span className="status-badge">HTTP {service.response.expectedHttpStatus || "apa pun"}</span>
          <span className="status-badge">Response code {service.response.expectedResponseCode || "apa pun"}</span>
          {names(service.response.requiredFields).map(field => <span className="status-badge" key={field}>{field} wajib ada</span>)}
        </div>
      </section>
      {!!service.response.scenarios?.length && <section className="service-doc-card"><h3>Skenario pengujian</h3><div className="scenario-cards">{service.response.scenarios.map(row => <article key={row.id} className="scenario-card"><header><strong>{row.name}</strong><span className={`status-badge ${row.kind === "negative" ? "failed" : "passed"}`}>{row.kind === "negative" ? "Negatif" : "Positif"}</span><span className="cell-caption">HTTP {row.httpStatus}</span></header><p>{row.description}</p><p className="helper">Response code {row.code || "—"} · {row.message || "—"}</p>{service.active && onTryScenario && <button type="button" className="text-button" onClick={() => onTryScenario(row.id)}>Gunakan skenario</button>}</article>)}</div></section>}
      {!!responseFields.length && <DocTable title="Response body" headers={["Field", "Tipe", "Wajib", "Deskripsi", "Contoh"]} rows={responseFields.map(field => [<code key="field">{field.path}</code>, field.type, field.required ? "Ya" : "Tidak", field.description || "—", field.example])} />}
      {!!responseCodes.length && <DocTable title="Daftar response code" headers={["HTTP", "Response code", "Message", "Keterangan"]} rows={responseCodes.map(item => [item.httpStatus || "—", <code key="code">{item.code}</code>, item.message, item.description || "—"])} />}
      {!responseFields.length && !responseCodes.length && <p className="empty-note compact">Schema dan daftar response code belum dikonfigurasi.</p>}
    </>}

    {tab === "Contoh" && <div className="service-doc-examples">
      <section className="service-doc-card"><h3>Sample request</h3><pre className="snippet-code">{requestSnippet(service)}</pre></section>
      <section className="service-doc-card"><h3>Sample response</h3><pre className="snippet-code">{responseSnippet(service, schema)}</pre></section>
    </div>}
  </div>;
}

function DocTable({ title, headers, rows }: { title: string; headers: string[]; rows: ReactNode[][] }) {
  return <section className="service-doc-card">
    <h3>{title}</h3>
    <div className="table-wrap service-doc-table"><table><thead><tr>{headers.map(header => <th key={header}>{header}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>
  </section>;
}
