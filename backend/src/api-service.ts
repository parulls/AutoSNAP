import { createHash, createHmac, randomUUID } from "node:crypto";
import { getXSignatureAccessTokenFunction, getXSignatureServiceFunction, normalizeRsaPem, toAspiPrivateKey } from "./simulator-signing";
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
export type StoredScript = { fn: ScriptFn; header: string; payload: string; variable?: string; basePath?: string; sealed: string };
export type StoredResponseCode = { httpStatus: number | null; code: string; message: string; description: string };
export type ServiceScenario = { id: string; name: string; kind: "positive" | "negative"; description: string; httpStatus: number; code: string; message: string };
export type StoredResponse = { scenarios?: ServiceScenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; schema: Record<string, unknown> | null; requiredFields: string[]; responseCodes: StoredResponseCode[] };
export type StoredConfig = { headers: StoredHeader[]; parameters: StoredParam[]; body: StoredBody; auth: StoredAuth; scripts: StoredScript[]; preRequest?: string; testScript?: string; response: StoredResponse };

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
    preRequest: "",
    testScript: "",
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
  const preRequest = source.preRequest === undefined ? prior.preRequest ?? "" : scriptSource(source.preRequest);
  const testScript = source.testScript === undefined ? prior.testScript ?? "" : scriptSource(source.testScript);
  const response = normalizeResponse(source.response);
  checkEndpoint(endpoint, parameters);
  return {
    code, name,
    description: clip(raw.description, 500),
    category: clip(raw.category, 80),
    method: method as ServiceMethod,
    endpoint,
    active: raw.active !== false,
    config: { headers, parameters, body, auth, scripts, preRequest, testScript, response },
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
    const sensitive = flag(item.sensitive) || /secret|token|password|authorization|signature|api.?key|cookie|private.?key/i.test(name);
    const prior = previous.find(row => row.name.toLowerCase() === key);
    return {
      name,
      value: sensitive ? "" : clip(item.value, 4000),
      required: flag(item.required),
      editable: true,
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
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw workspaceError("Nama parameter hanya boleh memuat huruf, angka, titik, garis bawah, atau tanda hubung.");
    const location = item.in === "path" ? "path" : "query";
    const key = `${location}:${name}`;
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
  const requiredFields = names(source.requiredFields, 40);
  const readOnlyFields = names(source.readOnlyFields, 40);
  for (const field of [...requiredFields, ...readOnlyFields]) jsonPathParts(field);
  return { mode, template, editable: true, requiredFields, readOnlyFields };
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
    tokenSealed: type === "apikey" && previous.type === "apikey" && !clip(source.token, 4000) ? previous.tokenSealed : "",
    headers,
  };
}

function scriptSource(value: unknown) {
  if (value == null) return "";
  const text = String(value).replace(/\u0000/g, "");
  if (text.length > 20000) throw workspaceError("Script maksimal 20.000 karakter.");
  return text;
}

function normalizeScripts(value: unknown, previous: StoredScript[]): StoredScript[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map(item => {
    if (!asObject(item) || !scriptFns.includes(item.fn as ScriptFn)) throw workspaceError("Function service tidak dikenal.");
    const header = headerName(item.header || defaultScriptHeader(item.fn as ScriptFn), "Header function");
    const prior = previous.find(row => row.fn === item.fn && row.header.toLowerCase() === header.toLowerCase());
    const payload = clip(item.payload, 4000);
    if (item.fn === "timestamp" && payload && (!/^-?\d+$/.test(payload) || Math.abs(Number(payload)) > 600)) throw workspaceError("Offset timestamp harus -600 sampai 600 detik.");
    return { fn: item.fn as ScriptFn, header, payload, basePath: clip(item.basePath ?? prior?.basePath, 1000), variable: clip(item.variable ?? prior?.variable, 80), sealed: clip(item.secret, 4000) ? "" : prior?.sealed ?? "" };
  });
}

function defaultScriptHeader(fn: ScriptFn) {
  if (fn === "timestamp") return "X-TIMESTAMP";
  if (fn === "external_id") return "X-EXTERNAL-ID";
  if (["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(fn)) return "X-SIGNATURE";
  return "X-REQUEST-ID";
}

function normalizeScenarios(value: unknown): ServiceScenario[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw workspaceError("Maksimal 100 skenario per service.");
  const ids = new Set<string>();
  return value.map((row, index) => {
    if (!asObject(row)) throw workspaceError("Skenario tidak valid.");
    const id = String(row.id ?? "");
    const name = clip(row.name, 120);
    const description = clip(row.description, 1000);
    const httpStatus = Number(row.httpStatus);
    const code = clip(row.code, 32);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || ids.has(id)) throw workspaceError("ID skenario harus unik dalam service.");
    ids.add(id);
    if (!name || !description || !["positive", "negative"].includes(String(row.kind))) throw workspaceError(`Lengkapi nama, jenis, dan deskripsi skenario baris ${index + 1}.`);
    if (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599) throw workspaceError("Expected HTTP skenario harus 100–599.");
    if (code && !/^\d{3}(?:\d{2}|xx)\d{2}$/.test(code)) throw workspaceError("Kode SNAP skenario harus 7 digit atau memakai xx di posisi kode layanan.");
    return { id, name, kind: row.kind as ServiceScenario["kind"], description, httpStatus, code, message: clip(row.message, 200) };
  });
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
  return { scenarios: normalizeScenarios(source.scenarios), expectedHttpStatus: status, expectedResponseCode: clip(source.expectedResponseCode, 32) || null, schema, requiredFields: names(source.requiredFields, 40), responseCodes };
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
  if (config.auth.type === "basic" && !config.auth.passwordSealed) throw workspaceError("Password wajib diisi.");
  if (config.auth.type === "apikey" && !config.auth.tokenSealed) throw workspaceError("API key wajib diisi.");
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
    headers: config.headers.filter(header => !(usesRequestBearer(config) && header.name.toLowerCase() === "authorization")).map(header => {
      if (!header.sensitive) return header;
      const typed = clip(headerInput.find(item => clip(item.name, 80).toLowerCase() === header.name.toLowerCase())?.value, 4000);
      return { ...header, value: "", sealed: typed ? crypto.encrypt(typed) : header.sealed };
    }),
    auth: {
      ...config.auth,
      passwordSealed: clip(authInput.password, 4000) ? crypto.encrypt(clip(authInput.password, 4000)) : config.auth.passwordSealed,
      tokenSealed: config.auth.type !== "apikey" ? "" : clip(authInput.token, 4000) ? crypto.encrypt(clip(authInput.token, 4000)) : config.auth.tokenSealed,
      headers: config.auth.headers.map(header => {
        const typed = clip(authHeaders.find(item => clip(item.name, 80).toLowerCase() === header.name.toLowerCase())?.value, 4000);
        return { ...header, sealed: typed ? crypto.encrypt(typed) : header.sealed };
      }),
    },
    scripts: config.scripts.map(script => {
      let typed = String(scriptInput.find(item => item.fn === script.fn && headerName(item.header || defaultScriptHeader(script.fn), "Header script").toLowerCase() === script.header.toLowerCase())?.secret ?? "").trim();
      if (typed.length > 16384) throw workspaceError("Kredensial script terlalu panjang.");
      if (typed && script.fn === "snap_access_token") typed = normalizeRsaPem(typed);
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
    requestHeaders: requestHeaderFields(config),
    headers: config.headers.map(header => ({ name: header.name, value: header.sensitive ? "" : header.value, required: header.required, editable: true, sensitive: header.sensitive, configured: header.sensitive && !!header.sealed })),
    parameters: config.parameters,
    body: config.body,
    auth: { type: config.auth.type, username: config.auth.username, header: config.auth.header, in: config.auth.in, password: "", token: "", passwordConfigured: !!config.auth.passwordSealed, tokenConfigured: !!config.auth.tokenSealed, headers: config.auth.headers.map(header => ({ name: header.name, value: "", configured: !!header.sealed })) },
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header, payload: script.payload, basePath: script.basePath, variable: script.variable, secret: "", secretConfigured: !!script.sealed })),
    preRequest: config.preRequest ?? "",
    testScript: config.testScript ?? "",
    response: { ...config.response, responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
  };
}

function usesRequestBearer(config: StoredConfig) {
  return config.auth.type === "bearer" || (config.auth.type === "none" && config.scripts.some(script => script.fn === "snap_service"));
}

// Routing and HTTP framing belong to the transport, even in older service definitions.
const transportHeader = /^(?:host|content-length|connection|transfer-encoding|upgrade|keep-alive|trailer|te|expect|forwarded|via|proxy-.*|x-forwarded-.*)$/i;

function requestHeaderFields(config: StoredConfig) {
  type Field = { name: string; value: string; required: boolean; editable: boolean; sensitive: boolean; source: "master" | "script" | "bearer"; hasDefault: boolean };
  const fields = new Map<string, Field>();
  function put(name: string, source: Field["source"], sensitive: boolean, required: boolean, hasDefault: boolean, value = "") {
    if (transportHeader.test(name)) return;
    const key = name.toLowerCase();
    const previous = fields.get(key);
    fields.set(key, { name, value, source, required: required || !!previous?.required, sensitive: sensitive || !!previous?.sensitive, hasDefault, editable: true });
  }
  if (config.body.mode === "json") put("Content-Type", "master", false, false, true, "application/json");
  for (const h of config.headers) put(h.name, "master", h.sensitive, h.required, !!(h.sensitive ? h.sealed : h.value), h.sensitive ? "" : h.value);
  const auth = config.auth;
  if (auth.type === "basic") put("Authorization", "master", true, true, !!auth.passwordSealed);
  if (auth.type === "apikey" && auth.in === "header") put(auth.header, "master", true, true, !!auth.tokenSealed);
  if (auth.type === "custom") for (const h of auth.headers) put(h.name, "master", true, true, !!h.sealed);
  for (const script of config.scripts) {
    if (["snap_service", "snap_access_token"].includes(script.fn) && !fields.has("x-timestamp")) put("X-TIMESTAMP", "script", false, false, true);
    put(script.header, "script", /hmac|^snap_/.test(script.fn), false, true);
  }
  if (usesRequestBearer(config)) put("Authorization", "bearer", true, true, false);
  return [...fields.values()];
}

export function userServiceView(config: StoredConfig) {
  return {
    headers: requestHeaderFields(config),
    parameters: config.parameters.map(param => ({ name: param.name, in: param.in, dataType: param.dataType, required: param.required, editable: param.editable, defaultValue: param.editable ? param.defaultValue : param.defaultValue, description: param.description })),
    body: { mode: config.body.mode, template: config.body.template, editable: true, requiredFields: config.body.requiredFields, readOnlyFields: config.body.readOnlyFields },
    authType: usesRequestBearer(config) ? "bearer" : config.auth.type,
    authHeader: config.auth.header, authIn: config.auth.in,
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header })),
    response: { scenarios: config.response.scenarios ?? [], expectedHttpStatus: config.response.expectedHttpStatus, expectedResponseCode: config.response.expectedResponseCode, requiredFields: config.response.requiredFields, responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
  };
}

export type ManagedInput = { headers?: unknown; params?: unknown; body?: unknown };

/** Accepts a raw token, a Bearer line, or the whole Access Token JSON response. */
function snapAccessToken(raw: string) {
  const text = raw.trim();
  const embedded = text.match(/"accessToken"\s*:\s*"([^"]+)"/i)?.[1] ?? text.match(/"access_token"\s*:\s*"([^"]+)"/i)?.[1];
  return (embedded ?? text.replace(/^Bearer(?:\s+|$)/i, "")).trim().replace(/^"+|"+$/g, "");
}

function submittedMap(value: unknown, caseInsensitive = true) {
  const result = new Map<string, string>();
  if (!asObject(value)) return result;
  for (const [key, entry] of Object.entries(value)) result.set(caseInsensitive ? key.toLowerCase() : key, clip(entry, 4000));
  return result;
}

function checkType(param: StoredParam, value: string) {
  if (!value) return;
  if (param.dataType === "integer" && !/^-?\d+$/.test(value)) throw workspaceError(`Parameter ${param.name} harus bilangan bulat.`);
  if (param.dataType === "number" && !/^-?\d+(\.\d+)?$/.test(value)) throw workspaceError(`Parameter ${param.name} harus angka.`);
  if (param.dataType === "boolean" && value !== "true" && value !== "false") throw workspaceError(`Parameter ${param.name} harus true atau false.`);
}

function paramValue(param: StoredParam, input: Map<string, string>) {
  const submitted = param.editable ? input.get(param.name) : undefined;
  const value = submitted !== undefined && submitted !== "" ? submitted : param.defaultValue;
  if (param.required && !value) throw workspaceError(`Parameter ${param.name} wajib diisi.`);
  checkType(param, value);
  return value;
}

function requestBody(config: StoredConfig, method: string, input: ManagedInput) {
  if (config.body.mode === "none" || method === "GET" || method === "DELETE") return undefined;
  // A tester may change any field, including identity fields, for a negative case. Send that text.
  const raw = typeof input.body === "string" ? input.body : config.body.template;
  const tooLarge = jsonDocumentError(raw, "Body JSON");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  if (config.body.mode === "raw") return raw;
  let parsed: unknown;
  try { parsed = raw.trim() ? JSON.parse(raw) : {}; } catch { throw workspaceError("Body JSON tidak valid. Perbaiki tanda kutip atau koma sebelum kirim."); }
  if (!asObject(parsed)) throw workspaceError("Body JSON harus berupa object.");
  return JSON.stringify(parsed);
}

function jsonPathParts(path: string) {
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").map(part => part.trim()).filter(Boolean);
  if (parts.length > 20 || parts.some(part => ["__proto__", "prototype", "constructor"].includes(part))) throw workspaceError("Path field JSON tidak valid.");
  return parts;
}

function applyAuth(headers: Headers, url: URL, auth: StoredAuth, crypto: Crypto, overrides: Headers) {
  if (auth.type === "basic" && !overrides.has("Authorization")) {
    const password = openSecret(auth.passwordSealed, crypto);
    headers.set("Authorization", `Basic ${Buffer.from(`${auth.username}:${password}`).toString("base64")}`);
  }
  if (auth.type === "apikey" && auth.tokenSealed && (auth.in === "query" || !overrides.has(auth.header))) {
    const token = openSecret(auth.tokenSealed, crypto);
    if (auth.in === "query") url.searchParams.set(auth.header || "api_key", token);
    else headers.set(auth.header || "X-API-KEY", token);
  }
  if (auth.type === "custom") for (const header of auth.headers) if (header.sealed && !overrides.has(header.name)) headers.set(header.name, openSecret(header.sealed, crypto));
}

function applyScripts(headers: Headers, url: URL, body: string | undefined, method: string, scripts: StoredScript[], crypto: Crypto, overrides: Headers) {
  for (const script of scripts.filter(item => item.fn === "timestamp")) {
    if (overrides.has(script.header)) continue;
    const offsetSeconds = Math.min(600, Math.max(-600, Number(script.payload) || 0));
    const timestamp = offsetSeconds === 0 ? jakartaTimestamp() : new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600000).toISOString().replace(/\.\d{3}Z$/, "+07:00");
    headers.set(script.header, timestamp);
  }
  for (const script of scripts) {
    if (overrides.has(script.header)) continue;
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
      if (script.payload === "hit_api") continue;
      const privateKey = openSecret(script.sealed, crypto);
      const clientId = headers.get("X-CLIENT-KEY") || headers.get("X-CLIENT-ID") || headers.get("X-PARTNER-ID") || "";
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      headers.set("X-TIMESTAMP", timestamp);
      if (!clientId) throw workspaceError("Header client ID untuk signature access token belum diisi.");
      headers.set(script.header, getXSignatureAccessTokenFunction(privateKey, clientId, timestamp));
    }
    if (script.fn === "snap_service") {
      if (script.payload === "hit_api") continue;
      const secret = openSecret(script.sealed, crypto);
      const authorization = headers.get("Authorization") ?? "";
      const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
      if (!accessToken) throw workspaceError("Bearer token untuk signature service belum diisi.");
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      const bodyHash = createHash("sha256").update(body ?? "").digest("hex").toLowerCase();
      headers.set("X-TIMESTAMP", timestamp);
      const signingPath = script.basePath && url.pathname.startsWith(script.basePath + "/") ? url.pathname.slice(script.basePath.length) : url.pathname;
      const payload = `${method}:${signingPath}:${accessToken}:${bodyHash}:${timestamp}`;
      headers.set(script.header, createHmac("sha512", secret).update(payload).digest("base64"));
    }
  }
}

function signatureFromUtility(body: unknown) {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  for (const key of ["signature", "xSignature", "X-SIGNATURE"]) if (typeof record[key] === "string" && record[key]) return record[key];
  if (record.data && typeof record.data === "object") {
    const nested = record.data as Record<string, unknown>;
    if (typeof nested.signature === "string" && nested.signature) return nested.signature;
  }
  return "";
}

function utilityMessage(body: unknown) {
  if (!body || typeof body !== "object") return "";
  const message = (body as Record<string, unknown>).responseMessage;
  return typeof message === "string" ? message.replace(/\s+/g, " ").slice(0, 180) : "";
}

/** Bank Sumut menolak RSA lokal untuk access token. Signature diambil dari utility di host service yang sama. */
export async function applyRemoteSnapSignatures(request: { url: URL; method: string; headers: Headers; body?: string; sensitiveValues: string[] }, scripts: StoredScript[], crypto: Crypto) {
  for (const script of scripts) {
    if (script.payload !== "hit_api" || (script.fn !== "snap_access_token" && script.fn !== "snap_service")) continue;
    const secret = openSecret(script.sealed, crypto);
    if (!secret) throw workspaceError(script.fn === "snap_access_token" ? "Private key untuk signature access token belum diisi." : "Client secret untuk signature service belum diisi.");
    request.sensitiveValues.push(secret);
    const signerPath = script.variable?.trim() ?? "";
    if (!signerPath.startsWith("/") || signerPath.startsWith("//")) throw workspaceError("Path signature HIT API wajib berupa path pada host service.");
    const signer = new URL(signerPath, request.url.origin);
    if (signer.origin !== request.url.origin) throw workspaceError("URL signature harus berada di host yang sama dengan service.");
    const issue = workspaceUrlIssue(signer.toString());
    if (issue) throw workspaceError(issue);
    const timestamp = request.headers.get("X-TIMESTAMP") || jakartaTimestamp();
    request.headers.set("X-TIMESTAMP", timestamp);
    const headers: Record<string, string> = { "X-TIMESTAMP": timestamp };
    let body: string | undefined;
    let serviceEndpoint = "";
    let serviceToken = "";
    if (script.fn === "snap_access_token") {
      const clientId = request.headers.get("X-CLIENT-KEY") || "";
      if (!clientId) throw workspaceError("Header X-CLIENT-KEY untuk signature access token belum diisi.");
      headers["X-CLIENT-KEY"] = clientId;
      headers.Private_Key = toAspiPrivateKey(secret);
    } else {
      serviceToken = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!serviceToken) throw workspaceError("Bearer token untuk signature service belum diisi.");
      const prefix = script.basePath && request.url.pathname.startsWith(`${script.basePath}/`) ? script.basePath : "";
      serviceEndpoint = prefix ? request.url.pathname.slice(prefix.length) : request.url.pathname;
      headers["Content-Type"] = "application/json";
      headers["X-CLIENT-SECRET"] = secret;
      headers.HttpMethod = request.method.toUpperCase();
      headers.EndpoinUrl = serviceEndpoint;
      headers.EndpointUrl = serviceEndpoint;
      headers.AccessToken = serviceToken;
      body = request.body ?? "";
    }
    let response: Response;
    try {
      response = await fetch(signer, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(15_000) });
    } catch {
      throw workspaceError("Layanan signature bank tidak dapat dihubungi.", 502);
    }
    const text = await response.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* utility may answer with plain text */ }
    const signature = signatureFromUtility(parsed);
    if (!response.ok || !signature) {
      const message = utilityMessage(parsed);
      // A negative scenario may send an access token the bank will reject. Keep going and let that API answer.
      if (script.fn === "snap_service" && response.status === 401 && /access token invalid/i.test(message)) {
        const local = getXSignatureServiceFunction(secret, request.method, serviceEndpoint, serviceToken, body ?? "", timestamp, "base64");
        request.sensitiveValues.push(local);
        request.headers.set(script.header, local);
        continue;
      }
      throw workspaceError(`Layanan signature menolak permintaan (HTTP ${response.status}${message ? `: ${message}` : ""}).`, 502);
    }
    request.sensitiveValues.push(signature);
    request.headers.set(script.header, signature);
  }
}

/** Only declared application headers may be overridden for this execution. */
export function buildManagedRequest(endpoint: string, method: string, config: StoredConfig, input: ManagedInput, crypto: Crypto) {
  const headers = new Headers();
  const overrides = new Headers();
  const fields = requestHeaderFields(config);
  const allowed = new Set(fields.map(field => field.name.toLowerCase()));
  const requestBearer = usesRequestBearer(config);
  for (const [name, raw] of Object.entries(asObject(input.headers) ? input.headers : {})) {
    if (!allowed.has(name.toLowerCase())) continue;
    const declared = config.headers.find(header => header.name.toLowerCase() === name.toLowerCase());
    if (declared?.sensitive && declared.sealed && !(requestBearer && name.toLowerCase() === "authorization")) continue;
    if (typeof raw !== "string" || raw.length > 16384 || /[^\t\x20-\x7e\x80-\xff]/.test(raw)) throw workspaceError(`Nilai header ${name} tidak valid.`);
    if (raw.trim()) overrides.set(name, raw.trim());
  }
  if (requestBearer) {
    const token = snapAccessToken(overrides.get("Authorization") ?? "");
    if (!token || /\s/.test(token)) throw workspaceError("Tempel access token dari response Access Token. Response JSON utuh juga bisa ditempel.");
    overrides.set("Authorization", `Bearer ${token}`);
  }
  for (const header of config.headers) {
    if (overrides.has(header.name)) continue;
    const value = header.sensitive ? openSecret(header.sealed, crypto) : header.value;
    if (value) headers.set(header.name, value);
  }
  const paramInput = submittedMap(input.params, false);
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
  applyAuth(headers, url, config.auth, crypto, overrides);
  overrides.forEach((value, name) => headers.set(name, value));
  applyScripts(headers, url, body, method, config.scripts, crypto, overrides);
  for (const header of config.headers) {
    if (header.required && !headers.get(header.name)) throw workspaceError(`Header ${header.name} wajib diisi.`);
  }
  const issue = workspaceUrlIssue(url.toString());
  if (issue) throw workspaceError(issue);
  const sensitiveValues = fields.filter(field => field.sensitive && overrides.has(field.name)).map(field => overrides.get(field.name)!);
  const bearer = headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (bearer) sensitiveValues.push(bearer);
  return { url, headers, body, sensitiveValues };
}
