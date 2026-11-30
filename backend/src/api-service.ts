import { createHash, createHmac, createSign, randomUUID } from "node:crypto";
import { jsonDocumentError } from "./json-limit";
import { jakartaTimestamp, workspaceError, workspaceUrlIssue } from "./api-workspace-core";

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const scriptFns = ["timestamp", "uuid", "external_id", "hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"] as const;
const dataTypes = ["string", "number", "integer", "boolean"] as const;

export type ServiceMethod = typeof methods[number];
export type ScriptFn = typeof scriptFns[number];
type DataType = typeof dataTypes[number];

export type StoredHeader = { name: string; value: string; required: boolean; editable: boolean; sensitive: boolean; sealed: string };
export type StoredParam = { name: string; in: "query" | "path"; dataType: DataType; required: boolean; defaultValue: string; description: string; editable: boolean };
export type StoredBody = { mode: "none" | "json" | "raw"; template: string; editable: boolean; requiredFields: string[]; readOnlyFields: string[] };
export type StoredAuthHeader = { name: string; sealed: string };
export type StoredAuth = { type: "none" | "basic" | "bearer" | "apikey" | "custom"; username: string; header: string; in: "header" | "query"; passwordSealed: string; tokenSealed: string; headers: StoredAuthHeader[] };
export type StoredScript = { fn: ScriptFn; header: string; payload: string; sealed: string };
export type StoredResponseCode = { httpStatus: number | null; code: string; message: string; description: string };
export type StoredResponse = { expectedHttpStatus: number | null; expectedResponseCode: string | null; schema: Record<string, unknown> | null; requiredFields: string[]; responseCodes: StoredResponseCode[] };
export type StoredConfig = { headers: StoredHeader[]; parameters: StoredParam[]; body: StoredBody; auth: StoredAuth; scripts: StoredScript[]; response: StoredResponse };

export type ServiceDraft = {
  code: string;
  name: string;
  description: string;
  category: string;
  method: ServiceMethod;
  endpoint: string;
  active: boolean;
  config: StoredConfig;
};

type Raw = Record<string, unknown>;
const asObject = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const clip = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const flag = (value: unknown, fallback = false) => value === undefined ? fallback : value === true;
const names = (value: unknown, limit: number) => {
  const source = Array.isArray(value) ? value : String(value ?? "").split(",");
  const result: string[] = [];
  for (const item of source) {
    const name = clip(item, 80);
    if (name && !result.includes(name)) result.push(name);
    if (result.length >= limit) break;
  }
  return result;
};

function headerName(value: unknown, label: string) {
  const name = clip(value, 80);
  if (!/^[A-Za-z0-9-]+$/.test(name)) throw workspaceError(`${label} tidak valid.`);
  return name;
}

function emptyAuth(): StoredAuth {
  return { type: "none", username: "", header: "X-API-KEY", in: "header", passwordSealed: "", tokenSealed: "", headers: [] };
}

export function emptyServiceConfig(): StoredConfig {
  return {
    headers: [],
    parameters: [],
    body: { mode: "none", template: "", editable: true, requiredFields: [], readOnlyFields: [] },
    auth: emptyAuth(),
    scripts: [],
    response: { expectedHttpStatus: null, expectedResponseCode: null, schema: null, requiredFields: [], responseCodes: [] },
  };
}

function schemaOf(value: unknown) {
  if (value == null || value === "") return null;
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!asObject(parsed)) throw workspaceError("Response schema harus object JSON.");
  return parsed;
}

/** Turns the admin form into a stored config. Secret ciphertext is filled by sealServiceConfig. */
export function normalizeServiceDraft(raw: unknown, previous?: StoredConfig): ServiceDraft {
  if (!asObject(raw)) throw workspaceError("Data service tidak lengkap.");
  const code = clip(raw.code, 64);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(code)) throw workspaceError("Kode service harus 2–64 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.");
  const name = clip(raw.name, 120);
  if (!name) throw workspaceError("Nama service wajib diisi.");
  const method = clip(raw.method, 10).toUpperCase();
  if (!methods.includes(method as ServiceMethod)) throw workspaceError("Method harus GET, POST, PUT, PATCH, atau DELETE.");
  const endpoint = clip(raw.endpoint, 2000);
  if (!endpoint) throw workspaceError("Endpoint wajib diisi.");
  const source = asObject(raw.config) ? raw.config : {};
  const prior = previous ?? emptyServiceConfig();
  const headers = normalizeHeaders(source.headers, prior.headers);
  const parameters = normalizeParams(source.parameters);
  const body = normalizeBody(source.body);
  const auth = normalizeAuth(source.auth, prior.auth);
  const scripts = normalizeScripts(source.scripts, prior.scripts);
  const response = normalizeResponse(source.response);
  checkEndpoint(endpoint, parameters);
  return {
    code, name,
    description: clip(raw.description, 500),
    category: clip(raw.category, 80),
    method: method as ServiceMethod,
    endpoint,
    active: raw.active !== false,
    config: { headers, parameters, body, auth, scripts, response },
  };
}

function normalizeHeaders(value: unknown, previous: StoredHeader[]): StoredHeader[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, 40).map(item => {
    if (!asObject(item)) throw workspaceError("Header service tidak valid.");
    const name = headerName(item.name, "Nama header");
    const key = name.toLowerCase();
    if (seen.has(key)) throw workspaceError(`Header ${name} dobel.`);
    seen.add(key);
    const sensitive = flag(item.sensitive) || /secret|token|password|authorization|signature|api.?key/i.test(name);
    const prior = previous.find(row => row.name.toLowerCase() === key);
    return {
      name,
      value: sensitive ? "" : clip(item.value, 4000),
      required: flag(item.required),
      editable: sensitive ? false : flag(item.editable, true),
      sensitive,
      sealed: sensitive && !clip(item.value, 4000) ? prior?.sealed ?? "" : "",
    };
  });
}

function normalizeParams(value: unknown): StoredParam[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, 40).map(item => {
    if (!asObject(item)) throw workspaceError("Parameter service tidak valid.");
    const name = clip(item.name, 80);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw workspaceError("Nama parameter harus huruf, angka, atau garis bawah.");
    const location = item.in === "path" ? "path" : "query";
    const key = `${location}:${name.toLowerCase()}`;
    if (seen.has(key)) throw workspaceError(`Parameter ${name} dobel.`);
    seen.add(key);
    const dataType = dataTypes.includes(item.dataType as DataType) ? item.dataType as DataType : "string";
    return { name, in: location, dataType, required: flag(item.required), defaultValue: clip(item.defaultValue, 2000), description: clip(item.description, 200), editable: flag(item.editable, true) };
  });
}

function normalizeBody(value: unknown): StoredBody {
  const source = asObject(value) ? value : {};
  const mode = source.mode === "json" || source.mode === "raw" ? source.mode : "none";
  const template = clip(source.template, 1_048_576);
  if (mode === "json" && template.trim()) {
    try { JSON.parse(template); } catch { throw workspaceError("Template body JSON tidak valid."); }
  }
  const tooLarge = jsonDocumentError(template, "Template body");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  return { mode, template, editable: flag(source.editable, true), requiredFields: names(source.requiredFields, 40), readOnlyFields: names(source.readOnlyFields, 40) };
}

function normalizeAuth(value: unknown, previous: StoredAuth): StoredAuth {
  const source = asObject(value) ? value : {};
  const allowed = ["none", "basic", "bearer", "apikey", "custom"];
  const type = allowed.includes(String(source.type)) ? source.type as StoredAuth["type"] : "none";
  const headers = Array.isArray(source.headers) ? source.headers.slice(0, 20).map(item => {
    if (!asObject(item)) throw workspaceError("Header auth tidak valid.");
    const name = headerName(item.name, "Nama header auth");
    const prior = previous.headers.find(row => row.name.toLowerCase() === name.toLowerCase());
    return { name, sealed: clip(item.value, 4000) ? "" : prior?.sealed ?? "" };
  }) : [];
  return {
    type,
    username: clip(source.username, 200),
    header: headerName(source.header || "X-API-KEY", "Nama header API key"),
    in: source.in === "query" ? "query" : "header",
    passwordSealed: clip(source.password, 4000) ? "" : previous.passwordSealed,
    tokenSealed: clip(source.token, 4000) ? "" : previous.tokenSealed,
    headers,
  };
}

function normalizeScripts(value: unknown, previous: StoredScript[]): StoredScript[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map(item => {
    if (!asObject(item) || !scriptFns.includes(item.fn as ScriptFn)) throw workspaceError("Function service tidak dikenal.");
    const header = headerName(item.header || defaultScriptHeader(item.fn as ScriptFn), "Header function");
    const prior = previous.find(row => row.fn === item.fn && row.header.toLowerCase() === header.toLowerCase());
    const payload = clip(item.payload, 4000);
    if (item.fn === "timestamp" && payload && (!/^-?\d+$/.test(payload) || Math.abs(Number(payload)) > 600)) throw workspaceError("Offset timestamp harus -600 sampai 600 detik.");
    return { fn: item.fn as ScriptFn, header, payload, sealed: clip(item.secret, 4000) ? "" : prior?.sealed ?? "" };
  });
}

function defaultScriptHeader(fn: ScriptFn) {
  if (fn === "timestamp") return "X-TIMESTAMP";
  if (fn === "external_id") return "X-EXTERNAL-ID";
  if (["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(fn)) return "X-SIGNATURE";
  return "X-REQUEST-ID";
}

function normalizeResponse(value: unknown): StoredResponse {
  const source = asObject(value) ? value : {};
  const status = source.expectedHttpStatus == null || source.expectedHttpStatus === "" ? null : Number(source.expectedHttpStatus);
  if (status !== null && (!Number.isInteger(status) || status < 100 || status > 599)) throw workspaceError("Expected HTTP status tidak valid.");
  let schema: Record<string, unknown> | null = null;
  try { schema = schemaOf(source.schema); } catch (error) { if (error && typeof error === "object" && "error" in error) throw error; throw workspaceError("Response schema harus object JSON."); }
  const responseCodes = Array.isArray(source.responseCodes) ? source.responseCodes.slice(0, 80).map((item, index) => {
    if (!asObject(item)) throw workspaceError(`Response code baris ${index + 1} tidak valid.`);
    const httpStatus = item.httpStatus == null || item.httpStatus === "" ? null : Number(item.httpStatus);
    if (httpStatus !== null && (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)) throw workspaceError(`HTTP status response code baris ${index + 1} tidak valid.`);
    const code = clip(item.code, 32);
    const message = clip(item.message, 150);
    if (!code) throw workspaceError(`Response code baris ${index + 1} wajib diisi.`);
    if (!message) throw workspaceError(`Response message baris ${index + 1} wajib diisi.`);
    return { httpStatus, code, message, description: clip(item.description, 300) };
  }) : [];
  return { expectedHttpStatus: status, expectedResponseCode: clip(source.expectedResponseCode, 32) || null, schema, requiredFields: names(source.requiredFields, 40), responseCodes };
}

function checkEndpoint(endpoint: string, parameters: StoredParam[]) {
  let probe = endpoint;
  for (const param of parameters.filter(item => item.in === "path")) {
    if (!endpoint.includes(`{${param.name}}`) && !endpoint.includes(`:${param.name}`)) throw workspaceError(`Path parameter ${param.name} tidak ada di endpoint.`);
    probe = probe.split(`{${param.name}}`).join("x").split(`:${param.name}`).join("x");
  }
  if (/\{[^}]+\}/.test(probe)) throw workspaceError("Endpoint berisi path parameter yang belum didefinisikan.");
  const issue = workspaceUrlIssue(probe);
  if (issue) throw workspaceError(issue);
}

type Crypto = { encrypt: (value: string) => string; decrypt: (value: string) => string };

export function assertServiceSecrets(config: StoredConfig) {
  const missing = config.headers.find(header => header.sensitive && header.required && !header.sealed);
  if (missing) throw workspaceError(`Nilai header ${missing.name} wajib diisi.`);
  if (config.auth.type === "basic" && !config.auth.passwordSealed) throw workspaceError("Password wajib diisi.");
  if ((config.auth.type === "bearer" || config.auth.type === "apikey") && !config.auth.tokenSealed) throw workspaceError("Token wajib diisi.");
  if (config.auth.type === "custom" && config.auth.headers.some(header => !header.sealed)) throw workspaceError("Nilai header auth wajib diisi.");
  if (config.scripts.some(script => ["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(script.fn) && !script.sealed)) throw workspaceError("Kredensial function wajib diisi.");
}

/** Encrypts newly typed secrets. A blank secret keeps the previous ciphertext. */
export function sealServiceConfig(config: StoredConfig, raw: unknown, crypto: Crypto): StoredConfig {
  const source = asObject(raw) && asObject((raw as Raw).config) ? (raw as Raw).config as Raw : {};
  const headerInput = Array.isArray(source.headers) ? source.headers.filter(asObject) : [];
  const authInput = asObject(source.auth) ? source.auth : {};
  const authHeaders = Array.isArray(authInput.headers) ? authInput.headers.filter(asObject) : [];
  const scriptInput = Array.isArray(source.scripts) ? source.scripts.filter(asObject) : [];
  return {
    ...config,
    headers: config.headers.map(header => {
      if (!header.sensitive) return header;
      const typed = clip(headerInput.find(item => clip(item.name, 80).toLowerCase() === header.name.toLowerCase())?.value, 4000);
      return { ...header, value: "", sealed: typed ? crypto.encrypt(typed) : header.sealed };
    }),
    auth: {
      ...config.auth,
      passwordSealed: clip(authInput.password, 4000) ? crypto.encrypt(clip(authInput.password, 4000)) : config.auth.passwordSealed,
      tokenSealed: clip(authInput.token, 4000) ? crypto.encrypt(clip(authInput.token, 4000)) : config.auth.tokenSealed,
      headers: config.auth.headers.map(header => {
        const typed = clip(authHeaders.find(item => clip(item.name, 80).toLowerCase() === header.name.toLowerCase())?.value, 4000);
        return { ...header, sealed: typed ? crypto.encrypt(typed) : header.sealed };
      }),
    },
    scripts: config.scripts.map(script => {
      const typed = clip(scriptInput.find(item => item.fn === script.fn && clip(item.header, 80).toLowerCase() === script.header.toLowerCase())?.secret, 4000);
      return { ...script, sealed: typed ? crypto.encrypt(typed) : script.sealed };
    }),
  };
}

function openSecret(sealed: string, crypto: Crypto) {
  if (!sealed) return "";
  try { return crypto.decrypt(sealed); } catch { throw workspaceError("Kredensial service tidak dapat dibaca."); }
}

export function adminServiceView(config: StoredConfig) {
  return {
    headers: config.headers.map(header => ({ name: header.name, value: header.sensitive ? "" : header.value, required: header.required, editable: header.editable, sensitive: header.sensitive, configured: header.sensitive && !!header.sealed })),
    parameters: config.parameters,
    body: config.body,
    auth: { type: config.auth.type, username: config.auth.username, header: config.auth.header, in: config.auth.in, password: "", token: "", passwordConfigured: !!config.auth.passwordSealed, tokenConfigured: !!config.auth.tokenSealed, headers: config.auth.headers.map(header => ({ name: header.name, value: "", configured: !!header.sealed })) },
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header, payload: script.payload, secret: "", secretConfigured: !!script.sealed })),
    response: { ...config.response, responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
  };
}

export function userServiceView(config: StoredConfig) {
  return {
    headers: config.headers.filter(header => !header.sensitive).map(header => ({ name: header.name, value: header.editable ? header.value : header.value, required: header.required, editable: header.editable, sensitive: false })),
    parameters: config.parameters.map(param => ({ name: param.name, in: param.in, dataType: param.dataType, required: param.required, editable: param.editable, defaultValue: param.editable ? param.defaultValue : param.defaultValue, description: param.description })),
    body: { mode: config.body.mode, template: config.body.editable ? config.body.template : config.body.template, editable: config.body.editable, requiredFields: config.body.requiredFields, readOnlyFields: config.body.readOnlyFields },
    authType: config.auth.type,
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header })),
    response: { expectedHttpStatus: config.response.expectedHttpStatus, expectedResponseCode: config.response.expectedResponseCode, requiredFields: config.response.requiredFields, responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
  };
}

export type ManagedInput = { headers?: unknown; params?: unknown; body?: unknown };

function submittedMap(value: unknown) {
  const result = new Map<string, string>();
  if (!asObject(value)) return result;
  for (const [key, entry] of Object.entries(value)) result.set(key.toLowerCase(), clip(entry, 4000));
  return result;
}

function checkType(param: StoredParam, value: string) {
  if (!value) return;
  if (param.dataType === "integer" && !/^-?\d+$/.test(value)) throw workspaceError(`Parameter ${param.name} harus bilangan bulat.`);
  if (param.dataType === "number" && !/^-?\d+(\.\d+)?$/.test(value)) throw workspaceError(`Parameter ${param.name} harus angka.`);
  if (param.dataType === "boolean" && value !== "true" && value !== "false") throw workspaceError(`Parameter ${param.name} harus true atau false.`);
}

function paramValue(param: StoredParam, input: Map<string, string>) {
  const submitted = param.editable ? input.get(param.name.toLowerCase()) : undefined;
  const value = submitted !== undefined && submitted !== "" ? submitted : param.defaultValue;
  if (param.required && !value) throw workspaceError(`Parameter ${param.name} wajib diisi.`);
  checkType(param, value);
  return value;
}

function requestBody(config: StoredConfig, method: string, input: ManagedInput) {
  if (config.body.mode === "none" || method === "GET" || method === "DELETE") return undefined;
  const raw = config.body.editable && input.body !== undefined ? String(input.body) : config.body.template;
  const tooLarge = jsonDocumentError(raw, "Body JSON");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  if (config.body.mode === "raw") return raw;
  let parsed: unknown;
  try { parsed = raw.trim() ? JSON.parse(raw) : {}; } catch { throw workspaceError("Body JSON tidak valid."); }
  if (!asObject(parsed)) throw workspaceError("Body JSON harus berupa object.");
  if (config.body.readOnlyFields.length && config.body.template.trim()) {
    let template: Raw = {};
    try {
      const value = JSON.parse(config.body.template);
      if (asObject(value)) template = value;
    } catch { throw workspaceError("Template body JSON tidak valid."); }
    for (const field of config.body.readOnlyFields) copyJsonPath(template, parsed, field);
  }
  for (const field of config.body.requiredFields) {
    const value = jsonPathValue(parsed, field);
    if (value === undefined || value === null || value === "") throw workspaceError(`Field ${field} wajib diisi.`);
  }
  return JSON.stringify(parsed);
}

function jsonPathParts(path: string) {
  return path.replace(/\[(\d+)\]/g, ".$1").split(".").map(part => part.trim()).filter(Boolean).slice(0, 20);
}

function jsonPathValue(source: unknown, path: string): unknown {
  let value = source;
  for (const part of jsonPathParts(path)) {
    if (Array.isArray(value) && /^\d+$/.test(part)) value = value[Number(part)];
    else if (asObject(value)) value = value[part];
    else return undefined;
  }
  return value;
}

function copyJsonPath(source: Raw, target: Raw, path: string) {
  const parts = jsonPathParts(path);
  if (!parts.length) return;
  const sourceValue = jsonPathValue(source, path);
  if (sourceValue === undefined) return;
  let cursor: unknown = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    const nextIsIndex = /^\d+$/.test(parts[index + 1]);
    if (Array.isArray(cursor) && /^\d+$/.test(part)) {
      const position = Number(part);
      if (!cursor[position] || typeof cursor[position] !== "object") cursor[position] = nextIsIndex ? [] : {};
      cursor = cursor[position];
    } else if (asObject(cursor)) {
      if (!cursor[part] || typeof cursor[part] !== "object") cursor[part] = nextIsIndex ? [] : {};
      cursor = cursor[part];
    } else return;
  }
  const last = parts.at(-1)!;
  if (Array.isArray(cursor) && /^\d+$/.test(last)) cursor[Number(last)] = sourceValue;
  else if (asObject(cursor)) cursor[last] = sourceValue;
}

function applyAuth(headers: Headers, url: URL, auth: StoredAuth, crypto: Crypto) {
  if (auth.type === "basic") {
    const password = openSecret(auth.passwordSealed, crypto);
    headers.set("Authorization", `Basic ${Buffer.from(`${auth.username}:${password}`).toString("base64")}`);
  }
  if (auth.type === "bearer" && auth.tokenSealed) headers.set("Authorization", `Bearer ${openSecret(auth.tokenSealed, crypto)}`);
  if (auth.type === "apikey" && auth.tokenSealed) {
    const token = openSecret(auth.tokenSealed, crypto);
    if (auth.in === "query") url.searchParams.set(auth.header || "api_key", token);
    else headers.set(auth.header || "X-API-KEY", token);
  }
  if (auth.type === "custom") for (const header of auth.headers) if (header.sealed) headers.set(header.name, openSecret(header.sealed, crypto));
}

function applyScripts(headers: Headers, url: URL, body: string | undefined, method: string, scripts: StoredScript[], crypto: Crypto) {
  for (const script of scripts) {
    if (script.fn === "timestamp") {
      const offsetSeconds = Math.min(600, Math.max(-600, Number(script.payload) || 0));
      const timestamp = offsetSeconds === 0 ? jakartaTimestamp() : new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600000).toISOString().replace(/\.\d{3}Z$/, "+07:00");
      headers.set(script.header, timestamp);
    }
    if (script.fn === "uuid") headers.set(script.header, randomUUID());
    if (script.fn === "external_id") headers.set(script.header, randomUUID().replace(/-/g, ""));
    if (script.fn === "hmac_sha256" || script.fn === "hmac_sha512") {
      const secret = openSecret(script.sealed, crypto);
      if (!secret) throw workspaceError(`Secret untuk ${script.header} belum diisi.`);
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      const payload = (script.payload || "{{body}}")
        .replaceAll("{{body}}", body ?? "")
        .replaceAll("{{method}}", method)
        .replaceAll("{{pathname}}", url.pathname)
        .replaceAll("{{timestamp}}", timestamp);
      headers.set(script.header, createHmac(script.fn === "hmac_sha256" ? "sha256" : "sha512", secret).update(payload).digest("base64"));
    }
    if (script.fn === "snap_access_token") {
      const privateKey = openSecret(script.sealed, crypto);
      const clientId = headers.get("X-CLIENT-KEY") || headers.get("X-CLIENT-ID") || headers.get("X-PARTNER-ID") || "";
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      if (!clientId) throw workspaceError("Header client ID untuk signature access token belum diisi.");
      try {
        const signer = createSign("RSA-SHA256");
        signer.update(`${clientId}|${timestamp}`);
        signer.end();
        headers.set(script.header, signer.sign(privateKey, "base64"));
      } catch { throw workspaceError("Private Key PEM untuk signature access token tidak valid."); }
    }
    if (script.fn === "snap_service") {
      const secret = openSecret(script.sealed, crypto);
      const authorization = headers.get("Authorization") ?? "";
      const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
      if (!accessToken) throw workspaceError("Bearer token untuk signature service belum diisi.");
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      const bodyHash = createHash("sha256").update(body ?? "").digest("hex").toLowerCase();
      const payload = `${method}:${url.pathname}:${accessToken}:${bodyHash}:${timestamp}`;
      headers.set(script.header, createHmac("sha512", secret).update(payload).digest("base64"));
    }
  }
}

/** Builds the outbound request from the stored service. Client endpoint and secret values are ignored. */
export function buildManagedRequest(endpoint: string, method: string, config: StoredConfig, input: ManagedInput, crypto: Crypto) {
  const headers = new Headers();
  const headerInput = submittedMap(input.headers);
  for (const header of config.headers) {
    const secret = header.sensitive ? openSecret(header.sealed, crypto) : header.value;
    const submitted = header.editable && !header.sensitive ? headerInput.get(header.name.toLowerCase()) : undefined;
    const value = submitted !== undefined && submitted !== "" ? submitted : secret;
    if (header.required && !value) throw workspaceError(`Header ${header.name} wajib diisi.`);
    if (value) headers.set(header.name, value);
  }
  const paramInput = submittedMap(input.params);
  let urlText = endpoint;
  for (const param of config.parameters.filter(item => item.in === "path")) {
    const value = paramValue(param, paramInput);
    urlText = urlText.split(`{${param.name}}`).join(encodeURIComponent(value)).split(`:${param.name}`).join(encodeURIComponent(value));
  }
  if (/\{[^}]+\}/.test(urlText)) throw workspaceError("Path parameter belum lengkap.");
  let url: URL;
  try { url = new URL(urlText); } catch { throw workspaceError("Endpoint service tidak valid."); }
  for (const param of config.parameters.filter(item => item.in === "query")) {
    const value = paramValue(param, paramInput);
    if (value) url.searchParams.set(param.name, value);
  }
  const body = requestBody(config, method, input);
  if (config.body.mode === "json" && body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  applyAuth(headers, url, config.auth, crypto);
  applyScripts(headers, url, body, method, config.scripts, crypto);
  const issue = workspaceUrlIssue(url.toString());
  if (issue) throw workspaceError(issue);
  return { url, headers, body };
}
