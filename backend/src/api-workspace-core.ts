import { createHmac } from "node:crypto";
import Ajv from "ajv";
import { parse as parseYaml } from "yaml";
import { redact } from "./security";
import { JSON_DOCUMENT_BYTES, jsonDocumentError } from "./json-limit";

export const workspaceMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type WorkspaceMethod = typeof workspaceMethods[number];
export type CheckStatus = "passed" | "failed" | "warning" | "not_executed";
export type WorkspaceCheck = { name: string; status: CheckStatus; detail: string };
export type KeyValue = { key: string; value: string; enabled: boolean };
export type WorkspaceSignature = {
  algorithm: "none" | "hmac-sha256" | "hmac-sha512" | "manual";
  header: string;
  secret: string;
  payload: string;
};
export type WorkspaceAuth = {
  type: "none" | "basic" | "bearer" | "apikey" | "custom";
  username?: string;
  password?: string;
  token?: string;
  header?: string;
  in?: "header" | "query";
  headers?: KeyValue[];
};
export type WorkspaceDraft = {
  method: WorkspaceMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  auth: WorkspaceAuth;
  signature: WorkspaceSignature;
  bodyMode: "none" | "json" | "raw" | "form" | "urlencoded";
  body: string;
  expectedHttpStatus: number | null;
  expectedResponseCode: string | null;
  maxDurationMs: number | null;
};

const ajv = new Ajv({ allErrors: true, strict: false, validateSchema: false });
const sensitiveKey = /secret|token|password|private|api.?key|authorization|credential/i;

export function workspaceError(message: string, status = 400) {
  return { error: message, status };
}

export function isWorkspaceMethod(value: string): value is WorkspaceMethod {
  return (workspaceMethods as readonly string[]).includes(value);
}

function asObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, max: number) {
  return String(value ?? "").slice(0, max);
}

function pairs(value: unknown, limit: number): KeyValue[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, limit).flatMap(item => {
    if (!asObject(item)) return [];
    const key = text(item.key, 200).trim();
    if (!key) return [];
    return [{ key, value: text(item.value, 4000), enabled: item.enabled !== false }];
  });
}

function signatureOf(raw: unknown): WorkspaceSignature {
  const source = asObject(raw) ? raw : {};
  const algorithm = text(source.algorithm ?? "none", 20);
  const allowed = ["none", "hmac-sha256", "hmac-sha512", "manual"];
  return {
    algorithm: allowed.includes(algorithm) ? algorithm as WorkspaceSignature["algorithm"] : "none",
    header: text(source.header ?? "X-SIGNATURE", 80).trim() || "X-SIGNATURE",
    secret: text(source.secret, 4000).trim(),
    payload: documentText(source.payload, "String tanda tangan"),
  };
}

export function normalizeDraft(raw: unknown): WorkspaceDraft {
  if (!asObject(raw)) throw workspaceError("Request tidak lengkap.");
  const method = text(raw.method, 10).toUpperCase();
  if (!isWorkspaceMethod(method)) throw workspaceError("Method harus GET, POST, PUT, PATCH, atau DELETE.");
  const authRaw = asObject(raw.auth) ? raw.auth : {};
  const requested = text(authRaw.type ?? "none", 20);
  const type = requested === "oauth2" ? "bearer" : requested;
  const allowed = ["none", "basic", "bearer", "apikey", "custom"];
  if (!allowed.includes(type)) throw workspaceError("Jenis otorisasi tidak dikenal. Gunakan No Auth, Basic, Bearer, API Key, atau Custom header.");
  const expectedHttp = raw.expectedHttpStatus == null || raw.expectedHttpStatus === "" ? null : Number(raw.expectedHttpStatus);
  if (expectedHttp !== null && (!Number.isInteger(expectedHttp) || expectedHttp < 100 || expectedHttp > 599)) throw workspaceError("Expected HTTP status tidak valid.");
  const expectedCode = text(raw.expectedResponseCode, 32).trim();
  const maxDuration = raw.maxDurationMs == null || raw.maxDurationMs === "" ? null : Number(raw.maxDurationMs);
  if (maxDuration !== null && (!Number.isInteger(maxDuration) || maxDuration < 1 || maxDuration > 30000)) throw workspaceError("Ambang waktu response harus 1–30000 ms.");
  const bodyMode = text(raw.bodyMode ?? "none", 20);
  if (!["none", "json", "raw", "form", "urlencoded"].includes(bodyMode)) throw workspaceError("Jenis body tidak dikenal.");
  const auth: WorkspaceAuth = {
    type: type as WorkspaceAuth["type"],
    username: text(authRaw.username, 200).trim(),
    password: text(authRaw.password, 4000).trim(),
    token: text(authRaw.token, 4000).trim(),
    header: text(authRaw.header ?? "X-API-KEY", 80).trim(),
    in: authRaw.in === "query" ? "query" : "header",
    headers: pairs(authRaw.headers, 30),
  };
  return {
    method,
    url: text(raw.url, 2000).trim(),
    params: pairs(raw.params, 50),
    headers: pairs(raw.headers, 50),
    auth,
    signature: signatureOf(raw.signature),
    bodyMode: bodyMode as WorkspaceDraft["bodyMode"],
    body: documentText(raw.body, "Body JSON"),
    expectedHttpStatus: expectedHttp,
    expectedResponseCode: expectedCode || null,
    maxDurationMs: maxDuration,
  };
}

const AUTOMATIC_TIMESTAMPS = new Set(["TIMESTAMP", "X_TIMESTAMP"]);

/** SNAP header clock: yyyy-MM-ddTHH:mm:ss+07:00, without milliseconds. */
export function jakartaTimestamp() {
  return new Date(Date.now() + 7 * 3600000).toISOString().replace(/\.\d{3}Z$/, "+07:00");
}

export function applyVariables(value: string, variables: Map<string, string>) {
  const missing: string[] = [];
  const applied = value.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_match, name: string) => {
    if (AUTOMATIC_TIMESTAMPS.has(name)) return jakartaTimestamp();
    if (!variables.has(name)) { missing.push(name); return ""; }
    return variables.get(name) ?? "";
  });
  if (missing.length) throw workspaceError(`Variable belum ada di environment: ${[...new Set(missing)].join(", ")}.`);
  return applied;
}

function hostEntry(value: string) {
  const raw = value.trim().toLowerCase().replace(/\.$/, "");
  if (!raw) return "";
  if (raw.startsWith("*.")) {
    const suffix = raw.slice(2).split("/")[0].replace(/:\d+$/, "");
    return suffix && !suffix.includes("*") && !suffix.includes("/") ? `*.${suffix}` : "";
  }
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
  try { return new URL(candidate).hostname; } catch { return ""; }
}

/** Empty means public HTTPS is allowed. A configured list restricts destinations. Private networks stay blocked either way. */
export function allowedWorkspaceHosts() {
  const raw = [process.env.AUTOSNAP_WORKSPACE_ALLOWED_HOSTS, process.env.AUTOSNAP_ALLOWED_HOSTS].filter(Boolean).join(",");
  return [...new Set(raw.split(",").map(hostEntry).filter(Boolean))];
}

function hostListed(host: string, allowed: string[]) {
  if (!allowed.length) return true;
  return allowed.some(entry => entry.startsWith("*.") ? host.endsWith(entry.slice(1)) && host.length > entry.length - 1 : host === entry);
}

function normalizeIpAddress(address: string) {
  const raw = address.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(raw);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(raw);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return raw;
}

function isLoopbackIp(ip: string) {
  return ip === "localhost" || ip === "::1" || ip === "0.0.0.0" || ip === "::" || ip.startsWith("127.");
}

export function privateAddress(address: string) {
  const ip = normalizeIpAddress(address);
  if (isLoopbackIp(ip)) return process.env.NODE_ENV === "production";
  if (ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("169.254.") || ip.startsWith("0.")) return true;
  const parts = ip.split(".").map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80")) return true;
  return false;
}

export function metadataAddress(address: string) {
  const ip = normalizeIpAddress(address);
  return ip === "169.254.169.254" || ip === "fd00:ec2::254" || ip.startsWith("169.254.");
}

/** Host and scheme checks before DNS. Returns an error message, or null when the URL may be resolved. */
export function workspaceUrlIssue(raw: string, allowedHosts = allowedWorkspaceHosts()) {
  const allowed = allowedHosts.map(hostEntry).filter(Boolean);
  let url: URL;
  try { url = new URL(raw); } catch { return "URL tidak valid."; }
  if (url.username || url.password) return "URL tidak boleh berisi username atau password.";
  const host = normalizeIpAddress(url.hostname);
  const loopback = isLoopbackIp(host);
  const allowLoopback = loopback && (process.env.NODE_ENV !== "production" || process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE === "true");
  if (url.protocol === "http:" && !allowLoopback) return "HTTP hanya diizinkan ke localhost pada mode pengembangan. Gunakan HTTPS.";
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Protokol URL tidak diizinkan.";
  if (metadataAddress(host)) return "Alamat metadata cloud ditolak.";
  if (loopback && !allowLoopback) return "Alamat loopback tidak diizinkan pada lingkungan produksi.";
  if (!loopback && !hostListed(host, allowed)) return `Host ${host} tidak ada di daftar host yang diizinkan.`;
  if (!allowLoopback && privateAddress(host) && process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE !== "true") return "Alamat jaringan privat ditolak.";
  return null;
}

export function workspaceAddressIssue(address: string) {
  if (metadataAddress(address)) return "Alamat metadata cloud ditolak.";
  if (privateAddress(address) && process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE !== "true") return "DNS host mengarah ke alamat privat. Request dibatalkan.";
  return null;
}

export function buildRequestUrl(draft: WorkspaceDraft, variables: Map<string, string>) {
  const base = applyVariables(draft.url, variables);
  const url = new URL(base);
  for (const param of draft.params) if (param.enabled) url.searchParams.append(param.key, applyVariables(param.value, variables));
  if (draft.auth.type === "apikey" && draft.auth.in === "query" && draft.auth.token) {
    url.searchParams.set(draft.auth.header || "api_key", applyVariables(draft.auth.token, variables));
  }
  return url;
}

export function buildRequestHeaders(draft: WorkspaceDraft, variables: Map<string, string>) {
  const headers = new Headers();
  for (const header of draft.headers) if (header.enabled) headers.set(header.key, applyVariables(header.value, variables));
  if (draft.auth.type === "basic") {
    const username = applyVariables(draft.auth.username ?? "", variables);
    const password = applyVariables(draft.auth.password ?? "", variables);
    headers.set("Authorization", `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  }
  if (draft.auth.type === "bearer" && draft.auth.token) {
    headers.set("Authorization", `Bearer ${applyVariables(draft.auth.token, variables)}`);
  }
  if (draft.auth.type === "apikey" && draft.auth.in !== "query" && draft.auth.token) {
    headers.set(draft.auth.header || "X-API-KEY", applyVariables(draft.auth.token, variables));
  }
  for (const header of draft.auth.headers ?? []) if (header.enabled && draft.auth.type === "custom") headers.set(header.key, applyVariables(header.value, variables));
  if (draft.bodyMode === "json" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (draft.bodyMode === "urlencoded" && !headers.has("Content-Type")) headers.set("Content-Type", "application/x-www-form-urlencoded");
  return headers;
}

/** Optional per-request signature. This is not an OAuth flow and does not call a bank login portal. */
export function applySignature(headers: Headers, draft: WorkspaceDraft, variables: Map<string, string>, body: string | undefined) {
  const signature = draft.signature;
  if (!signature || signature.algorithm === "none" || !signature.secret) return;
  const secret = applyVariables(signature.secret, variables);
  const name = signature.header || "X-SIGNATURE";
  if (signature.algorithm === "manual") {
    headers.set(name, secret);
    return;
  }
  const source = signature.payload.trim() ? applyVariables(signature.payload, variables) : body ?? "";
  const algorithm = signature.algorithm === "hmac-sha512" ? "sha512" : "sha256";
  headers.set(name, createHmac(algorithm, secret).update(source).digest("base64"));
}

function documentText(value: unknown, label: string) {
  const textValue = String(value ?? "");
  const tooLarge = jsonDocumentError(textValue, label);
  if (tooLarge) throw workspaceError(tooLarge, 413);
  return textValue;
}

export function buildRequestBody(draft: WorkspaceDraft, variables: Map<string, string>): string | undefined {
  if (draft.method === "GET" || draft.method === "DELETE" || draft.bodyMode === "none") return undefined;
  const body = applyVariables(draft.body, variables);
  const tooLarge = jsonDocumentError(body, "Body JSON");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  if (draft.bodyMode === "json" || draft.bodyMode === "raw") return body;
  let rows: KeyValue[] = [];
  try {
    const parsed = JSON.parse(draft.body || "[]") as unknown;
    rows = pairs(parsed, 50);
  } catch { throw workspaceError("Body form harus berupa daftar key dan value."); }
  const params = new URLSearchParams();
  for (const row of rows) if (row.enabled) params.append(row.key, applyVariables(row.value, variables));
  return params.toString();
}

function resolveNode(root: unknown, value: unknown, seen = new Set<string>(), depth = 0): unknown {
  if (depth > 20) return {};
  if (Array.isArray(value)) return value.map(item => resolveNode(root, item, seen, depth + 1));
  if (!asObject(value)) return value;
  if (typeof value.$ref === "string") {
    if (!value.$ref.startsWith("#/") || seen.has(value.$ref)) return {};
    let target: unknown = root;
    for (const key of value.$ref.slice(2).split("/")) {
      const decoded = key.replace(/~1/g, "/").replace(/~0/g, "~");
      target = asObject(target) ? target[decoded] : undefined;
    }
    return resolveNode(root, target, new Set([...seen, value.$ref]), depth + 1);
  }
  return Object.fromEntries(Object.entries(value).filter(([key]) => !["__proto__", "constructor", "prototype"].includes(key)).map(([key, item]) => [key, resolveNode(root, item, seen, depth + 1)]));
}

export type SpecOperation = {
  method: string;
  path: string;
  summary: string;
  description: string;
  parameters: Array<{ name: string; in: string; required: boolean; type: string; description: string }>;
  requestSchema: unknown;
  responseSchema: unknown;
  expectedHttpStatus: number | null;
  expectedResponseCode: string | null;
  requiredHeaders: string[];
  statuses: number[];
};

function schemaResponseCode(schema: unknown): string | null {
  if (!asObject(schema) || !asObject(schema.properties) || !asObject(schema.properties.responseCode)) return null;
  const field = schema.properties.responseCode;
  if (typeof field.const === "string") return field.const;
  if (Array.isArray(field.enum) && field.enum.length === 1 && typeof field.enum[0] === "string") return field.enum[0];
  return null;
}

function operationFromPath(root: unknown, path: string, method: string, operation: Record<string, unknown>, pathItem: Record<string, unknown>): SpecOperation {
  const parameters = [...(Array.isArray(pathItem.parameters) ? pathItem.parameters : []), ...(Array.isArray(operation.parameters) ? operation.parameters : [])]
    .map(item => resolveNode(root, item)).filter(asObject);
  const requestBody = resolveNode(root, operation.requestBody);
  const requestContent = asObject(requestBody) && asObject(requestBody.content) ? requestBody.content : {};
  const requestSchema = asObject(requestContent["application/json"]) ? requestContent["application/json"].schema ?? null : null;
  const responses = asObject(operation.responses) ? operation.responses : {};
  const statuses = Object.keys(responses).map(Number).filter(item => Number.isInteger(item));
  const success = statuses.find(item => item >= 200 && item < 300) ?? null;
  const responseEntry = success != null && asObject(responses[String(success)]) ? responses[String(success)] : asObject(responses.default) ? responses.default : {};
  const resolvedResponse = asObject(resolveNode(root, responseEntry)) ? resolveNode(root, responseEntry) as Record<string, unknown> : {};
  const content = asObject(resolvedResponse.content) ? resolvedResponse.content : {};
  const responseSchema = asObject(content["application/json"]) ? content["application/json"].schema ?? null : null;
  const headerMap = asObject(resolvedResponse.headers) ? resolvedResponse.headers : {};
  const requiredHeaders = Object.entries(headerMap).flatMap(([name, value]) => asObject(value) && value.required === true ? [name] : []);
  return {
    method,
    path,
    summary: text(operation.summary ?? operation.operationId ?? path, 180),
    description: text(operation.description, 4000),
    parameters: parameters.map(item => ({
      name: text(item.name, 120),
      in: text(item.in, 20),
      required: item.required === true,
      type: text(asObject(item.schema) ? item.schema.type : item.type, 40),
      description: text(item.description, 500),
    })).filter(item => item.name),
    requestSchema: requestSchema ? resolveNode(root, requestSchema) : null,
    responseSchema: responseSchema ? resolveNode(root, responseSchema) : null,
    expectedHttpStatus: success,
    expectedResponseCode: schemaResponseCode(responseSchema ? resolveNode(root, responseSchema) : null),
    requiredHeaders,
    statuses,
  };
}

export function parseOpenApi(source: string, format: "json" | "yaml") {
  if (Buffer.byteLength(source, "utf8") > JSON_DOCUMENT_BYTES) throw workspaceError("Dokumen OpenAPI maksimal 1 MB.", 413);
  let document: unknown;
  try { document = format === "json" ? JSON.parse(source) : parseYaml(source); }
  catch { throw workspaceError(format === "json" ? "OpenAPI JSON tidak valid." : "OpenAPI YAML tidak valid."); }
  if (!asObject(document) || !asObject(document.paths)) throw workspaceError("Dokumen bukan OpenAPI: paths tidak ditemukan. PDF tidak diubah menjadi endpoint.");
  const info = asObject(document.info) ? document.info : {};
  const operations: SpecOperation[] = [];
  for (const [path, entry] of Object.entries(document.paths)) {
    if (!asObject(entry)) continue;
    for (const [method, operation] of Object.entries(entry)) {
      if (!isWorkspaceMethod(method.toUpperCase()) || !asObject(operation)) continue;
      operations.push(operationFromPath(document, path, method.toUpperCase(), operation, entry));
      if (operations.length >= 200) break;
    }
    if (operations.length >= 200) break;
  }
  if (!operations.length) throw workspaceError("OpenAPI tidak berisi endpoint GET, POST, PUT, PATCH, atau DELETE.");
  return { name: text(info.title ?? "OpenAPI", 120) || "OpenAPI", version: text(info.version ?? "1", 40) || "1", operations };
}

export function manualOperation(raw: unknown): { name: string; version: string; operation: SpecOperation } {
  if (!asObject(raw)) throw workspaceError("Spesifikasi manual tidak lengkap.");
  const method = text(raw.method, 10).toUpperCase();
  if (!isWorkspaceMethod(method)) throw workspaceError("Method spesifikasi tidak valid.");
  const path = text(raw.path, 500).trim();
  if (!path.startsWith("/")) throw workspaceError("Path spesifikasi harus diawali /.");
  const expectedHttp = raw.expectedHttpStatus == null || raw.expectedHttpStatus === "" ? null : Number(raw.expectedHttpStatus);
  if (expectedHttp !== null && (!Number.isInteger(expectedHttp) || expectedHttp < 100 || expectedHttp > 599)) throw workspaceError("Expected HTTP spesifikasi tidak valid.");
  const requestSchema = raw.requestSchema == null || raw.requestSchema === "" ? null : raw.requestSchema;
  const responseSchema = raw.responseSchema == null || raw.responseSchema === "" ? null : raw.responseSchema;
  for (const schema of [requestSchema, responseSchema]) if (schema != null && !asObject(schema)) throw workspaceError("Schema harus object JSON.");
  return {
    name: text(raw.name, 120).trim() || "Spesifikasi manual",
    version: text(raw.version, 40).trim() || "1",
    operation: {
      method, path,
      summary: text(raw.summary ?? raw.name, 180),
      description: text(raw.description, 4000),
      parameters: pairs(raw.parameters, 40).map(item => ({ name: item.key, in: "query", required: item.enabled, type: "string", description: item.value })),
      requestSchema, responseSchema, expectedHttpStatus: expectedHttp,
      expectedResponseCode: text(raw.expectedResponseCode, 32).trim() || schemaResponseCode(responseSchema),
      requiredHeaders: pairs(raw.headers, 20).filter(item => item.enabled).map(item => item.key),
      statuses: expectedHttp == null ? [] : [expectedHttp],
    },
  };
}

export function validateApiResponse(input: {
  httpStatus: number | null;
  headers: Record<string, string>;
  bodyText: string;
  durationMs: number;
  expectedHttpStatus: number | null;
  scenarioExpectation?: boolean;
  expectedResponseCode: string | null;
  responseSchema: unknown;
  requestSchema?: unknown;
  requestBodyText?: string | null;
  requiredHeaders: string[];
  maxDurationMs: number | null;
  transportError: string | null;
}): WorkspaceCheck[] {
  if (input.transportError) {
    return [
      { name: "Koneksi", status: "failed", detail: input.transportError },
      { name: "HTTP status", status: "not_executed", detail: "Request tidak sampai ke server." },
      { name: "Response code bisnis", status: "not_executed", detail: "Tidak ada body untuk diperiksa." },
      { name: "JSON Schema", status: "not_executed", detail: "Tidak ada body untuk diperiksa." },
    ];
  }
  const checks: WorkspaceCheck[] = [];
  if (input.expectedHttpStatus == null) checks.push({ name: "HTTP status", status: "not_executed", detail: "Expected HTTP belum diisi pada request atau spesifikasi." });
  else checks.push({ name: "HTTP status", status: input.httpStatus === input.expectedHttpStatus ? "passed" : "failed", detail: `Expected HTTP ${input.expectedHttpStatus}; actual ${input.httpStatus ?? "tidak ada"}.` });
  let body: unknown = input.bodyText;
  let json = false;
  try { body = input.bodyText ? JSON.parse(input.bodyText) : null; json = true; } catch { json = false; }
  const actualCode = asObject(body) && body.responseCode != null ? String(body.responseCode) : "";
  if (input.expectedResponseCode) {
    const expected = input.expectedResponseCode;
    const matches = input.scenarioExpectation && /^\d{3}xx\d{2}$/.test(expected)
      ? /^\d{7}$/.test(actualCode) && actualCode.startsWith(expected.slice(0, 3)) && actualCode.endsWith(expected.slice(-2))
      : actualCode === expected;
    checks.push({ name: "Response code bisnis", status: matches ? "passed" : "failed", detail: actualCode ? `Expected ${input.expectedResponseCode}; actual ${actualCode}.` : "responseCode tidak ada di body. HTTP status tidak menggantikan kode bisnis." });
  } else if (actualCode && !input.scenarioExpectation) {
    const success = actualCode.startsWith("2");
    checks.push({ name: "Response code bisnis", status: success ? "warning" : "failed", detail: success ? `Body berisi responseCode ${actualCode}, tetapi spesifikasi tidak menetapkan kode yang diharapkan.` : `HTTP ${input.httpStatus ?? "-"} tidak berarti transaksi berhasil. responseCode ${actualCode} bukan kode sukses.` });
  } else checks.push({ name: "Response code bisnis", status: "not_executed", detail: "Spesifikasi tidak menetapkan responseCode." });
  if (input.requestSchema !== undefined) {
    if (!input.requestSchema || !asObject(input.requestSchema)) checks.push({ name: "Request schema", status: "not_executed", detail: "Spesifikasi tidak memiliki request schema." });
    else if (input.requestBodyText == null) checks.push({ name: "Request schema", status: "not_executed", detail: "Request tidak mengirim body JSON." });
    else {
      let parsed: unknown = null;
      let requestJson = false;
      try { parsed = input.requestBodyText ? JSON.parse(input.requestBodyText) : null; requestJson = true; } catch { requestJson = false; }
      if (!requestJson) checks.push({ name: "Request schema", status: "failed", detail: "Body request bukan JSON, schema tidak dapat diperiksa." });
      else {
        try {
          const validateRequest = ajv.compile(input.requestSchema);
          const requestOk = validateRequest(parsed);
          const requestDetails = requestOk ? "Body request sesuai schema." : (validateRequest.errors ?? []).slice(0, 8).map(item => `${item.instancePath || "/"} ${item.message ?? "tidak sesuai"}`).join("; ");
          checks.push({ name: "Request schema", status: requestOk ? "passed" : "failed", detail: requestDetails });
        } catch (error) { checks.push({ name: "Request schema", status: "failed", detail: `Schema request tidak dapat dipakai: ${error instanceof Error ? error.message : "tidak valid"}.` }); }
      }
    }
  }
  if (input.responseSchema && asObject(input.responseSchema)) {
    if (!json) checks.push({ name: "JSON Schema", status: "failed", detail: "Response bukan JSON, schema tidak dapat diperiksa." });
    else {
      let validate: ReturnType<typeof ajv.compile> | null = null;
      try { validate = ajv.compile(input.responseSchema); }
      catch (error) { checks.push({ name: "JSON Schema", status: "failed", detail: `Schema spesifikasi tidak dapat dipakai: ${error instanceof Error ? error.message : "tidak valid"}.` }); }
      if (validate) {
        const ok = validate(body);
        const details = ok ? "Struktur response sesuai schema." : (validate.errors ?? []).slice(0, 8).map(item => `${item.instancePath || "/"} ${item.message ?? "tidak sesuai"}`).join("; ");
        checks.push({ name: "JSON Schema", status: ok ? "passed" : "failed", detail: details });
        const required = Array.isArray(input.responseSchema.required) ? input.responseSchema.required.filter((item): item is string => typeof item === "string") : [];
        const missing = asObject(body) ? required.filter(key => body[key] === undefined) : required;
        checks.push({ name: "Field wajib", status: missing.length ? "failed" : "passed", detail: missing.length ? `Field wajib tidak ada: ${missing.join(", ")}.` : "Field wajib pada schema ada." });
      }
    }
  } else checks.push({ name: "JSON Schema", status: "not_executed", detail: "Spesifikasi tidak memiliki response schema." });
  const lower = Object.fromEntries(Object.entries(input.headers).map(([key, value]) => [key.toLowerCase(), value]));
  if (input.requiredHeaders.length) {
    const missing = input.requiredHeaders.filter(name => !lower[name.toLowerCase()]);
    checks.push({ name: "Response header", status: missing.length ? "failed" : "passed", detail: missing.length ? `Header wajib tidak ada: ${missing.join(", ")}.` : "Header wajib ada." });
  } else checks.push({ name: "Response header", status: "not_executed", detail: "Spesifikasi tidak mewajibkan response header." });
  if (input.maxDurationMs == null) checks.push({ name: "Waktu response", status: "not_executed", detail: "Ambang waktu belum diisi." });
  else checks.push({ name: "Waktu response", status: input.durationMs <= input.maxDurationMs ? "passed" : "failed", detail: `${input.durationMs} ms; ambang ${input.maxDurationMs} ms.` });
  return checks;
}

/** Scenario runs compare HTTP status only. A transport failure is not an HTTP result. */
export function scenarioHttpChecks(expected: number | null, actual: number | null, transportError: string | null): WorkspaceCheck[] {
  if (transportError || actual == null) return [
    { name: "Koneksi", status: "failed", detail: transportError || "Request tidak menerima HTTP status." },
    { name: "HTTP status", status: "not_executed", detail: "Tidak ada actual HTTP status, sehingga skenario tidak dapat dibandingkan." },
  ];
  if (expected == null) return [{ name: "HTTP status", status: "failed", detail: "Expected HTTP skenario tidak tersedia." }];
  const passed = actual === expected;
  return [{ name: "HTTP status", status: passed ? "passed" : "failed", detail: `Expected HTTP ${expected}; actual HTTP ${actual}.` }];
}

export function validationOutcome(checks: WorkspaceCheck[]): CheckStatus {
  if (checks.some(item => item.status === "failed")) return "failed";
  if (checks.some(item => item.status === "warning")) return "warning";
  if (checks.some(item => item.status === "passed")) return "passed";
  return "not_executed";
}

export function redactExchange(value: unknown, sensitiveValues: readonly string[] = []) {
  return redact(value, sensitiveValues);
}

export function sensitiveVariable(key: string, marked: boolean) {
  return marked || sensitiveKey.test(key);
}

export function publicEndpoint(url: URL) {
  return `${url.origin}${url.pathname}`;
}
