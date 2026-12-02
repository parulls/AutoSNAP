import { createHash, createHmac, randomUUID } from "node:crypto";
import { assertCredentialProfile, normalizeCredentialSecrets } from "./credential-profile";
import { getXSignatureAccessTokenFunction, getXSignatureServiceFunction, isoTimestamp, normalizeRsaPem, resolveSignerUrl, toAspiPrivateKey } from "./simulator-signing";
import { jsonDocumentError } from "./json-limit";
import { jakartaTimestamp, workspaceError, workspaceUrlIssue } from "./api-workspace-core";

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const scriptFns = ["timestamp", "uuid", "external_id", "hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"] as const;
const dataTypes = ["string", "number", "integer", "boolean"] as const;

export type ServiceMethod = typeof methods[number];
export type ScriptFn = typeof scriptFns[number];
type DataType = typeof dataTypes[number];

export type HeaderValueSource = "literal" | "profile" | "generator" | "runtime";
export type HeaderGenerator = "timestamp" | "external_id" | "uuid" | "signature";
export type StoredHeader = {
  id: string; name: string; description: string; value: string; required: boolean; editable: boolean; sensitive: boolean; sealed: string;
  source?: HeaderValueSource; variable?: string; generator?: HeaderGenerator;
};
export type StoredParam = { name: string; in: "query" | "path"; dataType: DataType; required: boolean; defaultValue: string; description: string; editable: boolean };
export type StoredBody = { mode: "none" | "json" | "raw"; template: string; editable: boolean };
export type StoredAuthHeader = { name: string; sealed: string };
export type StoredAuth = { type: "none" | "basic" | "bearer" | "apikey" | "custom"; username: string; header: string; in: "header" | "query"; passwordSealed: string; tokenSealed: string; headers: StoredAuthHeader[] };
export type StoredScript = { fn: ScriptFn; header: string; payload: string; variable?: string; basePath?: string; sealed: string; secretSource?: "profile"; encoding?: "base64" | "hex" };
export type StoredSignature = { fn: "none" | "snap_access_token" | "snap_service" | "hmac_sha256" | "hmac_sha512"; mode: "function" | "hit_api"; encoding: "base64" | "hex"; header: string; signerPath: string };
export type ProfileMaterial = {
  id: string; name: string; baseUrl: string; clientId: string; partnerId: string; channelId: string; deviceId: string;
  origin: string; ipAddress: string; latitude: string; longitude: string;
  clientSecret: string; privateKey: string; signatureAuthPrivateKey: string; apiKey: string;
  signatureAccessTokenMode: string; signatureServiceMode: string;
  signatureAccessTokenUrl: string; signatureServiceUrl: string;
  rsaEncoding: string; hmacEncoding: string;
  timestamp?: { offsetMinutes: number; includeMillis: boolean };
  variables: Record<string, string>; secrets: Record<string, string>;
};
export type StoredResponseCode = { httpStatus: number | null; code: string; message: string; description: string };
export type ServiceScenario = { id: string; name: string; httpStatus: number; description?: string; kind?: "positive" | "negative"; code?: string; message?: string; values?: Record<string, string>; sealedValues?: Record<string, string> };
export type StoredResponse = { scenarios?: ServiceScenario[]; expectedHttpStatus: number | null; expectedResponseCode: string | null; schema: Record<string, unknown> | null; requiredFields: string[]; responseCodes: StoredResponseCode[] };
export type StoredCredential = {
  baseUrl: string; clientId: string; partnerId: string; channelId: string; deviceId: string;
  origin: string; ipAddress: string; latitude: string; longitude: string;
  signatureAccessTokenMode: string; signatureServiceMode: string;
  signatureAccessTokenUrl: string; signatureServiceUrl: string; accessTokenUrl: string;
  rsaEncoding: string; hmacEncoding: string;
  timestampConfig: { offsetMinutes: number; includeMillis: boolean };
  clientSecret: string; privateKey: string; signatureAuthPrivateKey: string;
};
export type StoredConfig = { headers: StoredHeader[]; parameters: StoredParam[]; body: StoredBody; auth: StoredAuth; scripts: StoredScript[]; signature?: StoredSignature; credential?: StoredCredential; preRequest?: string; testScript?: string; response: StoredResponse };

export type ServiceDraft = {
  code: string;
  name: string;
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
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw workspaceError(`${label} tidak valid.`);
  return name;
}

function emptyAuth(): StoredAuth {
  return { type: "none", username: "", header: "X-API-KEY", in: "header", passwordSealed: "", tokenSealed: "", headers: [] };
}

export function emptyServiceConfig(): StoredConfig {
  return {
    headers: [],
    parameters: [],
    body: { mode: "none", template: "", editable: true },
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
  const headers = source.headers === undefined ? prior.headers : normalizeHeaders(source.headers, prior.headers);
  const parameters = source.parameters === undefined ? prior.parameters : normalizeParams(source.parameters);
  const body = source.body === undefined ? prior.body : normalizeBody(source.body);
  let auth = source.auth === undefined ? prior.auth : normalizeAuth(source.auth, prior.auth);
  const signature = source.signature === undefined ? prior.signature : normalizeSignature(source.signature);
  const managed = Array.isArray(source.headers) && source.headers.some(item => asObject(item) && item.source !== undefined && item.source !== "" && item.source !== "literal");
  const scripts = managed ? compileManagedScripts(headers, signature, prior.scripts) : source.scripts === undefined ? prior.scripts : normalizeScripts(source.scripts, prior.scripts);
  const cleared = new Set((Array.isArray(source.headers) ? source.headers : []).filter(item => asObject(item) && (item.source === "" || item.source === "literal")).map(item => clip((item as Raw).name, 80).toLowerCase()));
  const keptScripts = scripts.filter(script => {
    if (!cleared.has(script.header.toLowerCase()) || script.sealed) return true;
    if ((script.fn === "timestamp" || script.fn === "uuid" || script.fn === "external_id") && (script.payload === "0" || script.payload === "")) return false;
    return !(script.secretSource === "profile" && !script.sealed);
  });
  if (managed) auth = authForManagedHeaders(headers, auth);
  const preRequest = source.preRequest === undefined ? prior.preRequest ?? "" : scriptSource(source.preRequest);
  const testScript = source.testScript === undefined ? prior.testScript ?? "" : scriptSource(source.testScript);
  const response = source.response === undefined ? prior.response : normalizeResponse(source.response, prior.response, headers);
  checkEndpoint(endpoint, parameters, "");
  return {
    code, name,
    method: method as ServiceMethod,
    endpoint,
    active: raw.active !== false,
    config: { headers, parameters, body, auth, scripts: keptScripts, ...(signature ? { signature } : {}), preRequest, testScript, response },
  };
}

export function storedHeaderId(header: { id?: string; name: string }) {
  const id = String(header.id ?? "").trim();
  if (/^(?:legacy:[a-z0-9-]{1,80}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(id)) return id;
  return `legacy:${header.name.toLowerCase()}`;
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
    const prior = previous.find(row => row.id && row.id === storedHeaderId({ id: String(item.id ?? ""), name })) ?? previous.find(row => row.name.toLowerCase() === key);
    const sensitive = flag(item.sensitive, prior?.sensitive ?? false) || /secret|token|password|authorization|signature|api.?key|cookie|private.?key/i.test(name);
    const typed = item.value === undefined ? undefined : clip(item.value, 4000);
    const origin = headerOrigin(item, name, sensitive, prior);
    return {
      id: storedHeaderId({ id: String(item.id ?? prior?.id ?? ""), name }),
      name,
      description: item.description === undefined ? prior?.description ?? "" : clip(item.description, 300),
      value: sensitive ? "" : typed === undefined ? (prior?.sensitive ? "" : prior?.value ?? "") : typed,
      required: item.required === undefined ? prior?.required === true : flag(item.required),
      editable: true,
      sensitive,
      sealed: sensitive && !typed ? prior?.sealed ?? "" : "",
      ...origin,
    };
  });
}

const headerSources = ["literal", "profile", "generator", "runtime"] as const;
const headerGenerators = ["timestamp", "external_id", "uuid", "signature"] as const;
const profileSecretNames = new Set(["clientSecret", "privateKey", "apiKey"]);

function headerOrigin(item: Raw, name: string, sensitive: boolean, prior?: StoredHeader): Pick<StoredHeader, "source" | "variable" | "generator"> {
  if (item.source === undefined) {
    return { ...(prior?.source ? { source: prior.source } : {}), ...(prior?.variable ? { variable: prior.variable } : {}), ...(prior?.generator ? { generator: prior.generator } : {}) };
  }
  if (item.source === "" || item.source === "literal") return {};
  const source = String(item.source);
  if (!headerSources.includes(source as HeaderValueSource)) throw workspaceError(`Sumber nilai header ${name} tidak valid.`);
  if (source === "profile") {
    const variable = clip(item.variable, 41);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(variable)) throw workspaceError(`Variabel header ${name} tidak valid.`);
    if (profileSecretNames.has(variable) && !sensitive) throw workspaceError(`Variabel ${variable} hanya boleh dipakai pada header sensitif.`);
    return { source: "profile", variable };
  }
  if (source === "generator") {
    const generator = String(item.generator ?? "");
    if (!headerGenerators.includes(generator as HeaderGenerator)) throw workspaceError(`Generator header ${name} tidak valid.`);
    return { source: "generator", generator: generator as HeaderGenerator };
  }
  return { source: source as HeaderValueSource };
}

function normalizeSignature(value: unknown): StoredSignature {
  const source = asObject(value) ? value : {};
  const fns = ["none", "snap_access_token", "snap_service", "hmac_sha256", "hmac_sha512"] as const;
  const fn = fns.includes(source.fn as StoredSignature["fn"]) ? source.fn as StoredSignature["fn"] : "none";
  const mode = source.mode === "hit_api" ? "hit_api" : "function";
  const encoding = source.encoding === "hex" ? "hex" : "base64";
  const header = headerName(source.header || "X-SIGNATURE", "Header signature");
  const signerPath = clip(source.signerPath, 300);
  if (fn !== "none" && (fn === "hmac_sha256" || fn === "hmac_sha512") && mode === "hit_api") throw workspaceError("HMAC umum tidak memakai mode Hit API.");
  if (fn !== "none" && mode === "hit_api" && (!signerPath.startsWith("/") || signerPath.startsWith("//"))) throw workspaceError("Path signature HIT API wajib berupa path pada host service.");
  return { fn, mode, encoding, header, signerPath };
}

function compileManagedScripts(headers: StoredHeader[], signature: StoredSignature | undefined, previous: StoredScript[]): StoredScript[] {
  const scripts: StoredScript[] = [];
  for (const header of headers) {
    if (header.source !== "generator" || !header.generator || header.generator === "signature") continue;
    const fn = header.generator;
    scripts.push({ fn, header: header.name, payload: fn === "timestamp" ? "0" : "", sealed: "" });
  }
  const signHeader = headers.find(header => header.source === "generator" && header.generator === "signature");
  const fn = signature?.fn ?? "none";
  if (signHeader && fn === "none") throw workspaceError("Pilih function signature atau ubah sumber header signature.");
  if (fn !== "none") {
    if (!signHeader) throw workspaceError("Header signature harus memakai generator Signature.");
    if (signature?.header && signHeader.name.toLowerCase() !== signature.header.toLowerCase()) throw workspaceError("Header signature harus memakai generator Signature.");
    const mode = signature?.mode ?? "function";
    const encoding = signature?.encoding ?? "base64";
    const prior = previous.find(script => script.fn === fn && script.header.toLowerCase() === signHeader.name.toLowerCase());
    scripts.push({
      fn, header: signHeader.name,
      payload: mode === "hit_api" ? "hit_api" : encoding,
      variable: mode === "hit_api" ? signature?.signerPath ?? "" : "",
      sealed: prior?.sealed ?? "",
      ...(prior?.sealed ? {} : { secretSource: "profile" as const }),
      encoding,
    });
  }
  if (scripts.length > 10) throw workspaceError("Function service terlalu banyak.");
  return scripts;
}

function authForManagedHeaders(headers: StoredHeader[], auth: StoredAuth): StoredAuth {
  const authorization = headers.find(header => header.name.toLowerCase() === "authorization");
  if (!authorization) return auth;
  if (authorization.source === "runtime" && (auth.type === "none" || auth.type === "bearer")) return { ...emptyAuth(), type: "bearer" };
  if (authorization.source !== "runtime" && auth.type === "bearer") return { ...emptyAuth(), type: "none" };
  return auth;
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
  const template = String(source.template ?? "").slice(0, 1_048_576);
  if (mode === "json" && template.trim()) {
    try { JSON.parse(template); } catch { throw workspaceError("Template body JSON tidak valid."); }
  }
  const tooLarge = jsonDocumentError(template, "Template body");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  return { mode, template, editable: true };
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
    return {
      fn: item.fn as ScriptFn, header, payload, basePath: clip(item.basePath ?? prior?.basePath, 1000), variable: clip(item.variable ?? prior?.variable, 80), sealed: clip(item.secret, 4000) ? "" : prior?.sealed ?? "",
      ...(prior?.secretSource === "profile" || item.secretSource === "profile" ? { secretSource: "profile" as const } : {}),
      ...(prior?.encoding === "hex" || item.encoding === "hex" ? { encoding: "hex" as const } : prior?.encoding === "base64" || item.encoding === "base64" ? { encoding: "base64" as const } : {}),
    };
  });
}

function defaultScriptHeader(fn: ScriptFn) {
  if (fn === "timestamp") return "X-TIMESTAMP";
  if (fn === "external_id") return "X-EXTERNAL-ID";
  if (["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(fn)) return "X-SIGNATURE";
  return "X-REQUEST-ID";
}

function normalizeScenarioValues(value: unknown, headerIds: Set<string>, previous?: Record<string, string>) {
  if (value === undefined) return previous;
  if (!asObject(value)) throw workspaceError("Nilai bawaan header skenario tidak valid.");
  const values: Record<string, string> = {};
  for (const [id, entry] of Object.entries(value)) {
    if (!headerIds.has(id)) continue;
    if (typeof entry !== "string") throw workspaceError("Nilai bawaan header skenario harus teks.");
    const text = entry.slice(0, 4000);
    if (text.trim()) values[id] = text;
  }
  return values;
}

function normalizeScenarios(value: unknown, previous: ServiceScenario[] = [], headers: StoredHeader[] = []): ServiceScenario[] {
  if (value === undefined) return previous;
  if (!Array.isArray(value) || value.length > 100) throw workspaceError("Maksimal 100 skenario per service.");
  const headerIds = new Set(headers.map(storedHeaderId));
  const ids = new Set<string>();
  return value.map((row, index) => {
    if (!asObject(row)) throw workspaceError("Skenario tidak valid.");
    const id = String(row.id ?? "");
    const name = clip(row.name, 120);
    const httpStatus = Number(row.httpStatus);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ids.has(id)) throw workspaceError("ID skenario harus unik dalam service.");
    ids.add(id);
    if (!name) throw workspaceError(`Nama skenario baris ${index + 1} wajib diisi.`);
    if (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599) throw workspaceError("Expected HTTP skenario harus 100–599.");
    const prior = previous.find(item => item.id === id);
    const code = row.code === undefined ? prior?.code ?? "" : clip(row.code, 32);
    if (code && !/^\d{3}(?:\d{2}|xx)\d{2}$/.test(code)) throw workspaceError("Kode SNAP skenario harus 7 digit atau memakai xx di posisi kode layanan.");
    const values = normalizeScenarioValues(row.values, headerIds, prior?.values);
    const keepIds = row.values === undefined ? [...headerIds] : Array.isArray(row.configuredValueIds) ? row.configuredValueIds : [];
    const sealedValues: Record<string, string> = {};
    for (const header of headers.filter(item => item.sensitive)) {
      const key = storedHeaderId(header);
      if (!keepIds.includes(key) || values?.[key]) continue;
      if (prior?.sealedValues?.[key]) sealedValues[key] = prior.sealedValues[key];
      else if (prior?.values?.[key] && values) values[key] = prior.values[key];
    }
    const kind = row.kind === "positive" || row.kind === "negative" ? row.kind : prior?.kind;
    return {
      id, name, httpStatus,
      description: row.description === undefined ? prior?.description ?? "" : clip(row.description, 1000),
      ...(kind ? { kind } : {}),
      code, message: row.message === undefined ? prior?.message ?? "" : clip(row.message, 200),
      values, ...(Object.keys(sealedValues).length ? { sealedValues } : {}),
    };
  });
}

function normalizeResponse(value: unknown, previous: StoredResponse = emptyServiceConfig().response, headers: StoredHeader[] = []): StoredResponse {
  const source = asObject(value) ? value : {};
  const status = source.expectedHttpStatus === undefined ? previous.expectedHttpStatus : source.expectedHttpStatus == null || source.expectedHttpStatus === "" ? null : Number(source.expectedHttpStatus);
  if (status !== null && (!Number.isInteger(status) || status < 100 || status > 599)) throw workspaceError("Expected HTTP status tidak valid.");
  let schema = previous.schema;
  if (source.schema !== undefined) {
    try { schema = schemaOf(source.schema); } catch (error) { if (error && typeof error === "object" && "error" in error) throw error; throw workspaceError("Response schema harus object JSON."); }
  }
  const responseCodes = source.responseCodes === undefined ? previous.responseCodes ?? [] : Array.isArray(source.responseCodes) ? source.responseCodes.slice(0, 80).map((item, index) => {
    if (!asObject(item)) throw workspaceError(`Response code baris ${index + 1} tidak valid.`);
    const httpStatus = item.httpStatus == null || item.httpStatus === "" ? null : Number(item.httpStatus);
    if (httpStatus !== null && (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)) throw workspaceError(`HTTP status response code baris ${index + 1} tidak valid.`);
    const code = clip(item.code, 32);
    const message = clip(item.message, 150);
    if (!code) throw workspaceError(`Response code baris ${index + 1} wajib diisi.`);
    if (!message) throw workspaceError(`Response message baris ${index + 1} wajib diisi.`);
    return { httpStatus, code, message, description: clip(item.description, 300) };
  }) : [];
  return {
    scenarios: normalizeScenarios(source.scenarios, previous.scenarios ?? [], headers),
    expectedHttpStatus: status,
    expectedResponseCode: source.expectedResponseCode === undefined ? previous.expectedResponseCode : clip(source.expectedResponseCode, 32) || null,
    schema,
    requiredFields: source.requiredFields === undefined ? previous.requiredFields : names(source.requiredFields, 40),
    responseCodes,
  };
}

function checkEndpoint(endpoint: string, parameters: StoredParam[], baseUrl = "") {
  let probe = endpoint;
  for (const param of parameters.filter(item => item.in === "path")) {
    if (!endpoint.includes(`{${param.name}}`) && !endpoint.includes(`:${param.name}`)) throw workspaceError(`Path parameter ${param.name} tidak ada di endpoint.`);
    probe = probe.split(`{${param.name}}`).join("x").split(`:${param.name}`).join("x");
  }
  if (/\{[^}]+\}/.test(probe)) throw workspaceError("Endpoint berisi path parameter yang belum didefinisikan.");
  if (endpoint.startsWith("/") && !endpoint.startsWith("//")) {
    if (!/^https:\/\//i.test(baseUrl)) throw workspaceError("Endpoint relatif membutuhkan Base URL HTTPS pada kredensial service.");
    const issue = workspaceUrlIssue(new URL(endpoint, baseUrl).toString());
    if (issue) throw workspaceError(issue);
    return;
  }
  const issue = workspaceUrlIssue(probe);
  if (issue) throw workspaceError(issue);
}

type Crypto = { encrypt: (value: string) => string; decrypt: (value: string) => string };

export function assertServiceSecrets(config: StoredConfig) {
  if (config.auth.type === "basic" && !config.auth.passwordSealed) throw workspaceError("Password wajib diisi.");
  if (config.auth.type === "apikey" && !config.auth.tokenSealed) throw workspaceError("API key wajib diisi.");
  if (config.auth.type === "custom" && config.auth.headers.some(header => !header.sealed)) throw workspaceError("Nilai header auth wajib diisi.");
  if (config.scripts.some(script => ["hmac_sha256", "hmac_sha512", "snap_access_token", "snap_service"].includes(script.fn) && !script.sealed && script.secretSource !== "profile")) throw workspaceError("Kredensial function wajib diisi.");
}

/** Reuse the same format for edited defaults and rows written before scenario encryption. */
export function sealScenarioDefaults(config: StoredConfig, encrypt: Crypto["encrypt"]) {
  const sensitive = config.headers.filter(header => header.sensitive).map(storedHeaderId);
  return config.response.scenarios?.map(scenario => {
    if (!scenario.values || !sensitive.some(key => scenario.values?.[key])) return scenario;
    const values = { ...scenario.values };
    const sealedValues = { ...scenario.sealedValues };
    for (const id of sensitive) {
      if (values[id]) sealedValues[id] = encrypt(values[id]);
      delete values[id];
    }
    return { ...scenario, values, sealedValues };
  });
}

/** Encrypts newly typed secrets. A blank secret keeps the previous ciphertext. */
export function sealServiceConfig(config: StoredConfig, raw: unknown, crypto: Crypto): StoredConfig {
  const source = asObject(raw) && asObject((raw as Raw).config) ? (raw as Raw).config as Raw : {};
  const headerInput = Array.isArray(source.headers) ? source.headers.filter(asObject) : [];
  const authInput = asObject(source.auth) ? source.auth : {};
  const authHeaders = Array.isArray(authInput.headers) ? authInput.headers.filter(asObject) : [];
  const scriptInput = Array.isArray(source.scripts) ? source.scripts.filter(asObject) : [];
  const credentialInput = asObject(source.credential) ? { ...source.credential } : null;
  if (credentialInput && config.credential) {
    try { normalizeCredentialSecrets(credentialInput, config.credential); }
    catch (error) {
      const message = error && typeof error === "object" && "error" in error ? String((error as { error: unknown }).error) : "Kunci service tidak valid.";
      throw workspaceError(message);
    }
    const seal = (typed: unknown, previous: string) => {
      const text = clip(typed, 8000);
      if (!text || text === "••••••••") return previous;
      return crypto.encrypt(text);
    };
    config.credential = {
      ...config.credential,
      clientSecret: seal(credentialInput.clientSecret, config.credential.clientSecret),
      privateKey: seal(credentialInput.privateKey, config.credential.privateKey),
      signatureAuthPrivateKey: seal(credentialInput.signatureAuthPrivateKey, config.credential.signatureAuthPrivateKey),
    };
    if (config.signature && config.signature.fn !== "none") {
      const checked = { ...config.credential } as Record<string, unknown>;
      try { assertCredentialProfile(checked, "service", () => false); }
      catch (error) {
        const message = error && typeof error === "object" && "error" in error ? String((error as { error: unknown }).error) : "Kredensial service tidak valid.";
        const status = error && typeof error === "object" && "status" in error ? Number((error as { status: unknown }).status) : 400;
        throw workspaceError(message, Number.isFinite(status) ? status : 400);
      }
      const timestamp = checked.timestampConfig && typeof checked.timestampConfig === "object" && !Array.isArray(checked.timestampConfig) ? checked.timestampConfig as StoredCredential["timestampConfig"] : config.credential.timestampConfig;
      config.credential = {
        ...config.credential,
        baseUrl: String(checked.baseUrl ?? config.credential.baseUrl),
        clientId: String(checked.clientId ?? ""),
        partnerId: String(checked.partnerId ?? ""),
        channelId: String(checked.channelId ?? ""),
        deviceId: String(checked.deviceId ?? ""),
        origin: String(checked.origin ?? ""),
        ipAddress: String(checked.ipAddress ?? ""),
        latitude: String(checked.latitude ?? ""),
        longitude: String(checked.longitude ?? ""),
        signatureAccessTokenMode: String(checked.signatureAccessTokenMode ?? "FUNCTION"),
        signatureServiceMode: String(checked.signatureServiceMode ?? "FUNCTION"),
        signatureAccessTokenUrl: String(checked.signatureAccessTokenUrl ?? ""),
        signatureServiceUrl: String(checked.signatureServiceUrl ?? ""),
        accessTokenUrl: String(checked.accessTokenUrl ?? ""),
        rsaEncoding: checked.rsaEncoding === "hex" ? "hex" : "base64",
        hmacEncoding: checked.hmacEncoding === "hex" ? "hex" : "base64",
        timestampConfig: timestamp,
        clientSecret: config.credential.clientSecret,
        privateKey: config.credential.privateKey,
        signatureAuthPrivateKey: config.credential.signatureAuthPrivateKey,
      };
    }
  }
  return {
    ...config,
    response: { ...config.response, scenarios: sealScenarioDefaults(config, crypto.encrypt) },
    headers: config.headers.map(header => {
      if (usesRequestBearer(config) && header.name.toLowerCase() === "authorization") return { ...header, value: "", sealed: "" };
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

function scenarioView(scenario: ServiceScenario, headers: StoredHeader[]) {
  const { sealedValues, values, ...metadata } = scenario;
  if (!values) return metadata;
  const visible: Record<string, string> = {};
  const configuredValueIds: string[] = [];
  for (const header of headers) {
    const id = storedHeaderId(header);
    if (header.sensitive) {
      if (sealedValues?.[id] || values[id]) configuredValueIds.push(id);
    } else if (values[id]) visible[id] = values[id];
  }
  return { ...metadata, values: visible, configuredValueIds };
}

export function signatureView(config: StoredConfig): StoredSignature {
  if (config.signature) return config.signature;
  const script = config.scripts.find(item => item.fn === "snap_access_token" || item.fn === "snap_service" || item.fn === "hmac_sha256" || item.fn === "hmac_sha512");
  if (!script) return { fn: "none", mode: "function", encoding: "base64", header: "X-SIGNATURE", signerPath: "" };
  return {
    fn: script.fn as StoredSignature["fn"],
    mode: script.payload === "hit_api" ? "hit_api" : "function",
    encoding: script.encoding === "hex" || script.payload === "hex" ? "hex" : "base64",
    header: script.header,
    signerPath: script.payload === "hit_api" ? script.variable ?? "" : "",
  };
}

export function adminServiceView(config: StoredConfig) {
  return {
    authType: usesRequestBearer(config) ? "bearer" : config.auth.type,
    requestHeaders: workspaceHeaderDefinitions(config),
    headers: config.headers.map(header => ({ id: storedHeaderId(header), name: header.name, description: header.description ?? "", value: header.sensitive ? "" : header.value, required: header.required, editable: true, sensitive: header.sensitive, configured: header.sensitive && !!header.sealed, source: header.source ?? "", variable: header.variable ?? "", generator: header.generator ?? "" })),
    signature: signatureView(config),
    parameters: config.parameters,
    body: config.body,
    auth: { type: config.auth.type, username: config.auth.username, header: config.auth.header, in: config.auth.in, password: "", token: "", passwordConfigured: !!config.auth.passwordSealed, tokenConfigured: !!config.auth.tokenSealed, headers: config.auth.headers.map(header => ({ name: header.name, value: "", configured: !!header.sealed })) },
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header, payload: script.payload, basePath: script.basePath, variable: script.variable, secret: "", secretConfigured: !!script.sealed })),
    preRequest: config.preRequest ?? "",
    testScript: config.testScript ?? "",
    response: { ...config.response, scenarios: config.response.scenarios?.map(row => scenarioView(row, config.headers)), responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
    credential: credentialView(config.credential),
  };
}

function credentialView(credential: StoredCredential | undefined) {
  if (!credential) return undefined;
  return {
    baseUrl: credential.baseUrl, clientId: credential.clientId, partnerId: credential.partnerId, channelId: credential.channelId, deviceId: credential.deviceId,
    origin: credential.origin, ipAddress: credential.ipAddress, latitude: credential.latitude, longitude: credential.longitude,
    signatureAccessTokenMode: credential.signatureAccessTokenMode, signatureServiceMode: credential.signatureServiceMode,
    signatureAccessTokenUrl: credential.signatureAccessTokenUrl, signatureServiceUrl: credential.signatureServiceUrl, accessTokenUrl: credential.accessTokenUrl,
    rsaEncoding: credential.rsaEncoding, hmacEncoding: credential.hmacEncoding, timestampConfig: credential.timestampConfig,
    clientSecret: "", privateKey: "", signatureAuthPrivateKey: "",
    clientSecretConfigured: !!credential.clientSecret, privateKeyConfigured: !!credential.privateKey, signatureAuthPrivateKeyConfigured: !!credential.signatureAuthPrivateKey,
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

function workspaceHeaderDefinitions(config: StoredConfig) {
  const effective = new Map(requestHeaderFields(config).map(field => [field.name.toLowerCase(), field]));
  return config.headers.map(header => {
    const field = effective.get(header.name.toLowerCase());
    const sensitive = header.sensitive || !!field?.sensitive;
    return { id: storedHeaderId(header), name: header.name, description: header.description ?? "",
      required: header.required, editable: !!field, sensitive, configured: sensitive && !!header.sealed,
      source: field?.source ?? "master", hasDefault: !!field?.hasDefault, value: sensitive ? "" : header.value,
      valueSource: header.source === "generator" || header.source === "runtime" || header.source === "profile" ? header.source : "", variable: header.variable ?? "", generator: header.generator ?? "" };
  });
}

export function userServiceView(config: StoredConfig) {
  return {
    headers: workspaceHeaderDefinitions(config),
    parameters: config.parameters.map(param => ({ name: param.name, in: param.in, dataType: param.dataType, required: param.required, editable: param.editable, defaultValue: param.editable ? param.defaultValue : param.defaultValue, description: param.description })),
    body: { mode: config.body.mode, template: config.body.template, editable: true },
    authType: usesRequestBearer(config) ? "bearer" : config.auth.type,
    authHeader: config.auth.header, authIn: config.auth.in,
    scripts: config.scripts.map(script => ({ fn: script.fn, header: script.header })),
    headerDefinitions: workspaceHeaderDefinitions(config),
    signature: signatureView(config),
    credential: credentialView(config.credential),
    response: { scenarios: (config.response.scenarios ?? []).map(scenario => scenarioView(scenario, config.headers)), expectedHttpStatus: config.response.expectedHttpStatus, expectedResponseCode: config.response.expectedResponseCode, requiredFields: config.response.requiredFields, responseCodes: config.response.responseCodes ?? [], schema: config.response.schema ? JSON.stringify(config.response.schema, null, 2) : "" },
  };
}

export type ManagedInput = { headers?: unknown; headerOverrides?: unknown; disabledHeaderIds?: unknown; params?: unknown; body?: unknown; scenario?: ServiceScenario | null; profile?: ProfileMaterial | null };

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
  if (!raw.trim()) return raw;
  try { JSON.parse(raw); } catch { throw workspaceError("Body JSON tidak valid. Perbaiki tanda kutip atau koma sebelum kirim."); }
  return raw;
}

function headerHeld(name: string, explicit: Headers, blocked: Set<string>) {
  return blocked.has(name.toLowerCase()) || explicit.has(name);
}

function applyAuth(headers: Headers, url: URL, auth: StoredAuth, crypto: Crypto, explicit: Headers, blocked: Set<string>, controlled: boolean) {
  if (auth.type === "basic" && !headerHeld("Authorization", explicit, blocked) && !controlled) {
    const password = openSecret(auth.passwordSealed, crypto);
    headers.set("Authorization", `Basic ${Buffer.from(`${auth.username}:${password}`).toString("base64")}`);
  }
  if (auth.type === "apikey" && auth.tokenSealed && (auth.in === "query" || !headerHeld(auth.header, explicit, blocked) && !controlled)) {
    const token = openSecret(auth.tokenSealed, crypto);
    if (auth.in === "query") url.searchParams.set(auth.header || "api_key", token);
    else headers.set(auth.header || "X-API-KEY", token);
  }
  if (auth.type === "custom") for (const header of auth.headers) if (header.sealed && !headerHeld(header.name, explicit, blocked) && !controlled) headers.set(header.name, openSecret(header.sealed, crypto));
}

function scriptEncoding(script: StoredScript): "base64" | "hex" {
  if (script.encoding === "hex" || script.payload === "hex") return "hex";
  return "base64";
}

function profileMode(profile: ProfileMaterial | null, fn: string): "FUNCTION" | "HIT_API" | "" {
  if (!profile) return "";
  const mode = fn === "snap_access_token" ? profile.signatureAccessTokenMode : fn === "snap_service" ? profile.signatureServiceMode : "";
  return mode === "HIT_API" || mode === "FUNCTION" ? mode : "";
}

function profileSignsRemotely(script: StoredScript, profile: ProfileMaterial | null) {
  const mode = profileMode(profile, script.fn);
  if (mode === "HIT_API") return true;
  if (mode === "FUNCTION") return false;
  return script.payload === "hit_api";
}

function profileClock(profile: ProfileMaterial | null) {
  if (!profile?.timestamp) return jakartaTimestamp();
  try { return isoTimestamp(profile.timestamp); } catch { return jakartaTimestamp(); }
}

function profileDigest(script: StoredScript, profile: ProfileMaterial | null): "base64" | "hex" {
  const chosen = script.fn === "snap_access_token" ? profile?.rsaEncoding : profile?.hmacEncoding;
  if (chosen === "hex" || chosen === "base64") return chosen;
  return scriptEncoding(script);
}

function signingMaterial(script: StoredScript, profile: ProfileMaterial | null, crypto: Crypto) {
  if (profile && (script.secretSource === "profile" || script.fn === "snap_access_token" || script.fn === "snap_service" || script.fn === "hmac_sha256" || script.fn === "hmac_sha512")) {
    const hitAuth = script.fn === "snap_access_token" && profile.signatureAccessTokenMode === "HIT_API";
    const value = script.fn === "snap_access_token" ? (hitAuth ? profile.signatureAuthPrivateKey : profile.privateKey) : profile.clientSecret;
    if (value) return value;
    const place = profile.id === "service" ? `service ${profile.name}` : `profil ${profile.name}`;
    if (script.secretSource === "profile" || !script.sealed) throw workspaceError(script.fn === "snap_access_token" ? (hitAuth ? `Private Key Signature Authentication belum diisi pada ${place}.` : `Private Key belum tersedia pada ${place}.`) : `Client Secret belum tersedia pada ${place}.`);
  }
  const secret = openSecret(script.sealed, crypto);
  if (!secret) throw workspaceError(script.secretSource === "profile" ? "Isi kredensial pada Master Data service ini." : `Secret untuk ${script.header} belum diisi.`);
  return secret;
}

function applyScripts(headers: Headers, url: URL, body: string | undefined, method: string, scripts: StoredScript[], crypto: Crypto, explicit: Headers, blocked: Set<string>, controlled: boolean, profile: ProfileMaterial | null) {
  const skip = (name: string) => headerHeld(name, explicit, blocked);
  for (const script of scripts.filter(item => item.fn === "timestamp")) {
    if (skip(script.header)) continue;
    const offsetSeconds = Math.min(600, Math.max(-600, Number(script.payload) || 0));
    const timestamp = offsetSeconds === 0 ? profileClock(profile) : new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600000).toISOString().replace(/\.\d{3}Z$/, "+07:00");
    headers.set(script.header, timestamp);
  }
  for (const script of scripts) {
    if (skip(script.header)) continue;
    if (script.fn === "uuid") headers.set(script.header, randomUUID());
    if (script.fn === "external_id") headers.set(script.header, randomUUID().replace(/-/g, ""));
    if (script.fn === "hmac_sha256" || script.fn === "hmac_sha512") {
      const secret = signingMaterial(script, profile, crypto);
      const timestamp = headers.get("X-TIMESTAMP") || jakartaTimestamp();
      const template = script.payload === "base64" || script.payload === "hex" || script.payload === "hit_api" ? "{{body}}" : (script.payload || "{{body}}");
      const payload = template
        .replaceAll("{{body}}", body ?? "")
        .replaceAll("{{method}}", method)
        .replaceAll("{{pathname}}", url.pathname)
        .replaceAll("{{timestamp}}", timestamp);
      headers.set(script.header, createHmac(script.fn === "hmac_sha256" ? "sha256" : "sha512", secret).update(payload).digest(profileDigest(script, profile)));
    }
    if (script.fn === "snap_access_token") {
      if (profileSignsRemotely(script, profile)) continue;
      const privateKey = signingMaterial(script, profile, crypto);
      const clientId = headers.get("X-CLIENT-KEY") || headers.get("X-CLIENT-ID") || (profile?.clientId ?? "") || headers.get("X-PARTNER-ID") || "";
      const timestamp = headers.get("X-TIMESTAMP") || profileClock(profile);
      if (!skip("X-TIMESTAMP")) headers.set("X-TIMESTAMP", timestamp);
      if (!clientId) throw workspaceError("Header client ID untuk signature access token belum diisi.");
      headers.set(script.header, getXSignatureAccessTokenFunction(privateKey, clientId, timestamp, profileDigest(script, profile)));
    }
    if (script.fn === "snap_service") {
      if (profileSignsRemotely(script, profile)) continue;
      const secret = signingMaterial(script, profile, crypto);
      const authorization = headers.get("Authorization") ?? "";
      const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
      if (!accessToken) {
        if (blocked.has("authorization") || controlled) continue;
        throw workspaceError("Bearer token untuk signature service belum diisi.");
      }
      const timestamp = headers.get("X-TIMESTAMP") || profileClock(profile);
      const bodyHash = createHash("sha256").update(body ?? "").digest("hex").toLowerCase();
      if (!skip("X-TIMESTAMP")) headers.set("X-TIMESTAMP", timestamp);
      const signingPath = script.basePath && url.pathname.startsWith(script.basePath + "/") ? url.pathname.slice(script.basePath.length) : url.pathname;
      const payload = `${method}:${signingPath}:${accessToken}:${bodyHash}:${timestamp}`;
      headers.set(script.header, createHmac("sha512", secret).update(payload).digest(profileDigest(script, profile)));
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

/** Utility signature follows the selected profile base URL. Without a profile mode, it stays on the service host. */
function signatureEndpoint(script: StoredScript, serviceUrl: URL, profile: ProfileMaterial | null) {
  if (profile && profileMode(profile, script.fn) === "HIT_API") {
    const raw = script.fn === "snap_access_token" ? profile.signatureAccessTokenUrl : profile.signatureServiceUrl;
    let absolute = "";
    try { absolute = resolveSignerUrl(raw, profile.baseUrl); }
    catch (error) {
      const message = error && typeof error === "object" && "error" in error ? String((error as { error: unknown }).error) : "Endpoint signature profil tidak valid.";
      throw workspaceError(message);
    }
    if (!absolute) throw workspaceError(script.fn === "snap_access_token" ? "Endpoint Signature Authentication wajib untuk mode HIT_API." : "Endpoint Signature Service wajib untuk mode HIT_API.");
    const issue = workspaceUrlIssue(absolute);
    if (issue) throw workspaceError(issue);
    return new URL(absolute);
  }
  const signerPath = script.variable?.trim() ?? "";
  if (!signerPath.startsWith("/") || signerPath.startsWith("//")) throw workspaceError("Path signature HIT API wajib berupa path pada host service.");
  const signer = new URL(signerPath, serviceUrl.origin);
  if (signer.origin !== serviceUrl.origin) throw workspaceError("URL signature harus berada di host yang sama dengan service.");
  const issue = workspaceUrlIssue(signer.toString());
  if (issue) throw workspaceError(issue);
  return signer;
}

/** Bank Sumut menolak RSA lokal untuk access token. Signature diambil dari utility di host service yang sama. */
export async function applyRemoteSnapSignatures(request: { url: URL; method: string; headers: Headers; body?: string; sensitiveValues: string[] }, scripts: StoredScript[], crypto: Crypto, guard?: { blocked: Set<string>; explicit: Set<string> }, profile: ProfileMaterial | null = null) {
  const blocked = guard?.blocked ?? new Set<string>();
  const explicit = guard?.explicit ?? new Set<string>();
  for (const script of scripts) {
    if (!profileSignsRemotely(script, profile) || (script.fn !== "snap_access_token" && script.fn !== "snap_service")) continue;
    if (blocked.has(script.header.toLowerCase()) || explicit.has(script.header.toLowerCase())) continue;
    if (script.fn === "snap_service" && blocked.has("authorization")) continue;
    const secret = signingMaterial(script, profile, crypto);
    if (!secret) throw workspaceError(script.fn === "snap_access_token" ? "Private key untuk signature access token belum diisi." : "Client secret untuk signature service belum diisi.");
    request.sensitiveValues.push(secret);
    const signer = signatureEndpoint(script, request.url, profile);
    const timestamp = request.headers.get("X-TIMESTAMP") || profileClock(profile);
    if (!blocked.has("x-timestamp")) request.headers.set("X-TIMESTAMP", timestamp);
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
      if (!serviceToken) {
        if (blocked.has("authorization")) continue;
        throw workspaceError("Bearer token untuk signature service belum diisi.");
      }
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
function headerText(name: string, raw: string) {
  if (raw.length > 16384 || /[^\t\x20-\x7e\x80-\xff]/.test(raw)) throw workspaceError(`Nilai header ${name} tidak valid.`);
  return raw.trim();
}

export function buildManagedRequest(endpoint: string, method: string, config: StoredConfig, input: ManagedInput, crypto: Crypto) {
  const headers = new Headers();
  const explicit = new Headers();
  const blocked = new Set<string>();
  const fields = requestHeaderFields(config);
  const allowed = new Set(fields.map(field => field.name.toLowerCase()));
  const requestBearer = usesRequestBearer(config);
  const scenario = input.scenario ?? null;
  const controlled = !!scenario?.values;
  const overridden = new Set<string>();
  const overrideInput = asObject(input.headerOverrides) ? input.headerOverrides : {};
  const profile = input.profile ?? null;
  if (Array.isArray(input.disabledHeaderIds)) {
    for (const header of config.headers) {
      if (!input.disabledHeaderIds.map(String).includes(storedHeaderId(header))) continue;
      blocked.add(header.name.toLowerCase());
      overridden.add(header.name.toLowerCase());
    }
  }
  for (const field of fields) {
    const header = config.headers.find(item => item.name.toLowerCase() === field.name.toLowerCase()) ?? field;
    const id = storedHeaderId(header);
    if (blocked.has(field.name.toLowerCase()) || !Object.prototype.hasOwnProperty.call(overrideInput, id)) continue;
    overridden.add(header.name.toLowerCase());
    const raw = overrideInput[id];
    if (typeof raw !== "string") throw workspaceError(`Nilai header ${header.name} tidak valid.`);
    const value = headerText(header.name, raw);
    if (!value) blocked.add(header.name.toLowerCase());
    else explicit.set(header.name, value);
  }
  if (controlled && scenario?.values) {
    for (const header of config.headers) {
      const id = storedHeaderId(header);
      if (header.source === "runtime" || blocked.has(header.name.toLowerCase()) || explicit.has(header.name)) continue;
      const value = headerText(header.name, scenario.sealedValues?.[id] ? openSecret(scenario.sealedValues[id], crypto) : scenario.values[id] ?? "");
      if (value) explicit.set(header.name, value);
    }
  }
  for (const [name, raw] of Object.entries(asObject(input.headers) ? input.headers : {})) {
    if (!allowed.has(name.toLowerCase()) || overridden.has(name.toLowerCase())) continue;
    const declared = config.headers.find(header => header.name.toLowerCase() === name.toLowerCase());
    if (declared?.sensitive && declared.sealed && !(requestBearer && name.toLowerCase() === "authorization")) continue;
    if (typeof raw !== "string") throw workspaceError(`Nilai header ${name} tidak valid.`);
    const value = headerText(name, raw);
    if (value) explicit.set(declared?.name || name, value);
  }
  const runtimeAuth = config.headers.some(header => header.name.toLowerCase() === "authorization" && header.source === "runtime");
  if (requestBearer && !blocked.has("authorization")) {
    const token = snapAccessToken(explicit.get("Authorization") ?? "");
    if (token && !/\s/.test(token)) explicit.set("Authorization", `Bearer ${token}`);
    else if (!controlled || runtimeAuth) throw workspaceError("Tempel access token dari response Access Token. Response JSON utuh juga bisa ditempel.");
  }
  for (const header of config.headers) {
    if (explicit.has(header.name) || blocked.has(header.name.toLowerCase()) || controlled || header.source === "profile" || header.source === "generator" || header.source === "runtime") continue;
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
  if (config.body.mode === "json" && body !== undefined && !headers.has("Content-Type") && !blocked.has("content-type")) headers.set("Content-Type", "application/json");
  applyAuth(headers, url, config.auth, crypto, explicit, blocked, controlled);
  explicit.forEach((value, name) => { if (!blocked.has(name.toLowerCase())) headers.set(name, value); });
  for (const name of blocked) headers.delete(name);
  if (profile) applyProfileHeaders(headers, config, profile, explicit, blocked);
  if (config.headers.some(header => header.name.toLowerCase() === "x-timestamp" && header.source === "generator" && header.generator === "timestamp") && !headerHeld("X-TIMESTAMP", explicit, blocked)) {
    headers.set("X-TIMESTAMP", profileClock(profile));
  }
  applyScripts(headers, url, body, method, config.scripts, crypto, explicit, blocked, controlled, profile);
  for (const name of blocked) headers.delete(name);
  for (const header of config.headers) {
    if (header.required && !headers.get(header.name) && !blocked.has(header.name.toLowerCase()) && !controlled) throw workspaceError(`Header ${header.name} wajib diisi.`);
  }
  const issue = workspaceUrlIssue(url.toString());
  if (issue) throw workspaceError(issue);
  const sensitiveValues = fields.filter(field => field.sensitive && headers.has(field.name)).map(field => headers.get(field.name)!);
  const bearer = headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (bearer) sensitiveValues.push(bearer);
  if (profile) for (const secret of [profile.clientSecret, profile.privateKey, profile.signatureAuthPrivateKey, profile.apiKey, ...Object.values(profile.secrets)]) if (secret && !sensitiveValues.includes(secret)) sensitiveValues.push(secret);
  return { url, headers, body, sensitiveValues, blocked, explicitNames: new Set([...explicit.keys()].map(name => name.toLowerCase())) };
}

const profileHeaderAlias: Record<string, string> = {
  "x-partner-id": "partnerId", "channel-id": "channelId", "x-device-id": "deviceId",
  "x-client-key": "clientId", "x-client-id": "clientId", origin: "origin",
  "x-ip-address": "ipAddress", "x-latitude": "latitude", "x-longitude": "longitude",
};

function profileLookup(profile: ProfileMaterial, name: string) {
  if (name === "clientId") return { value: profile.clientId, secret: false };
  if (name === "partnerId") return { value: profile.partnerId, secret: false };
  if (name === "channelId") return { value: profile.channelId, secret: false };
  if (name === "deviceId") return { value: profile.deviceId, secret: false };
  if (name === "origin") return { value: profile.origin, secret: false };
  if (name === "ipAddress") return { value: profile.ipAddress, secret: false };
  if (name === "latitude") return { value: profile.latitude, secret: false };
  if (name === "longitude") return { value: profile.longitude, secret: false };
  if (name === "clientSecret") return { value: profile.clientSecret, secret: true };
  if (name === "privateKey") return { value: profile.privateKey, secret: true };
  if (name === "signatureAuthPrivateKey") return { value: profile.signatureAuthPrivateKey, secret: true };
  if (name === "apiKey") return { value: profile.apiKey, secret: true };
  if (Object.prototype.hasOwnProperty.call(profile.secrets, name)) return { value: profile.secrets[name] ?? "", secret: true };
  if (Object.prototype.hasOwnProperty.call(profile.variables, name)) return { value: profile.variables[name] ?? "", secret: false };
  return null;
}

function applyProfileHeaders(headers: Headers, config: StoredConfig, profile: ProfileMaterial, explicit: Headers, blocked: Set<string>) {
  for (const header of config.headers) {
    if (header.source !== "profile") continue;
    if (headerHeld(header.name, explicit, blocked)) continue;
    const variable = header.variable || profileHeaderAlias[header.name.toLowerCase()] || "";
    const found = profileLookup(profile, variable);
    if (!found?.value) throw workspaceError(`Variabel ${variable || header.name} belum tersedia pada ${profile.id === "service" ? "service" : "profil"} ${profile.name}.`);
    if (found.secret && !header.sensitive) throw workspaceError(`Variabel ${variable} hanya boleh dipakai pada header sensitif.`);
    headers.set(header.name, headerText(header.name, found.value));
  }
}
