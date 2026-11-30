import { workspaceError, type KeyValue, type WorkspaceAuth, type WorkspaceDraft, type WorkspaceMethod } from "./api-workspace-core";
import { jsonDocumentError } from "./json-limit";

type JsonObject = Record<string, unknown>;

export type ImportedPostmanRequest = {
  name: string;
  description: string;
  folderPath: string;
  /** Stored for controlled pattern recognition only. The script is never executed. */
  preRequest: string;
  /** Stored for controlled expectation extraction only. The script is never executed. */
  testScript: string;
  draft: WorkspaceDraft;
};

export type ImportedPostmanCollection = {
  kind: "collection";
  name: string;
  description: string;
  preRequest: string;
  testScript: string;
  requests: ImportedPostmanRequest[];
  variables: Array<{ key: string; value: string; sensitive: boolean }>;
  warnings: string[];
};

export type ImportedPostmanEnvironment = {
  kind: "environment";
  name: string;
  variables: Array<{ key: string; value: string; sensitive: boolean }>;
  warnings: string[];
};

export type ImportedPostmanDocument = ImportedPostmanCollection | ImportedPostmanEnvironment;

const methods = new Set<WorkspaceMethod>(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const sensitiveKey = /secret|token|password|private|api.?key|authorization|credential/i;

function object(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, max = 4000) {
  return String(value ?? "").trim().slice(0, max);
}

function descriptionOf(value: unknown) {
  if (typeof value === "string") return value.slice(0, 2000);
  return object(value) ? text(value.content, 2000) : "";
}

function keyValues(value: unknown, limit = 100): KeyValue[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, limit).flatMap(item => {
    if (!object(item)) return [];
    const key = text(item.key, 200);
    if (!key) return [];
    return [{ key, value: String(item.value ?? "").slice(0, 4000), enabled: item.disabled !== true }];
  });
}

function authValue(auth: JsonObject, key: string) {
  const candidate = auth[String(auth.type ?? "")];
  const entries: unknown[] = Array.isArray(candidate) ? candidate : [];
  const entry = entries.find(item => object(item) && item.key === key);
  return object(entry) ? String(entry.value ?? "") : "";
}

function parseAuth(raw: unknown, inherited: WorkspaceAuth, warnings: string[], context: string): WorkspaceAuth {
  if (raw === undefined || raw === null) return inherited;
  if (!object(raw)) return inherited;
  const type = text(raw.type, 30).toLowerCase();
  if (!type || type === "inherit") return inherited;
  if (type === "noauth") return { type: "none" };
  if (type === "bearer") return { type: "bearer", token: authValue(raw, "token") };
  if (type === "basic") return { type: "basic", username: authValue(raw, "username"), password: authValue(raw, "password") };
  if (type === "apikey") {
    const location = authValue(raw, "in").toLowerCase() === "query" ? "query" : "header";
    return { type: "apikey", header: authValue(raw, "key") || "X-API-KEY", token: authValue(raw, "value"), in: location };
  }
  if (type === "oauth2") {
    warnings.push(`${context}: OAuth 2.0 diimpor sebagai Bearer Token; alur mendapatkan token tidak dijalankan.`);
    return { type: "bearer", token: authValue(raw, "accessToken") || authValue(raw, "token") };
  }
  warnings.push(`${context}: auth ${type || "tidak dikenal"} belum didukung dan diubah menjadi No Auth.`);
  return { type: "none" };
}

function urlParts(raw: unknown) {
  if (typeof raw === "string") {
    const queryAt = raw.indexOf("?");
    if (queryAt < 0) return { url: raw, params: [] as KeyValue[] };
    const params = new URLSearchParams(raw.slice(queryAt + 1));
    return { url: raw.slice(0, queryAt), params: [...params].map(([key, value]) => ({ key, value, enabled: true })) };
  }
  if (!object(raw)) return { url: "{{BASE_URL}}", params: [] as KeyValue[] };
  const params = keyValues(raw.query, 100);
  let url = text(raw.raw, 2000);
  if (params.length && url.includes("?")) url = url.slice(0, url.indexOf("?"));
  if (!url) {
    const protocol = text(raw.protocol, 20);
    const host = Array.isArray(raw.host) ? raw.host.map(String).join(".") : text(raw.host, 500);
    const path = Array.isArray(raw.path) ? raw.path.map(String).join("/") : text(raw.path, 1000);
    url = `${protocol ? `${protocol}://` : ""}${host}${path ? `/${path}` : ""}`;
  }
  return { url: url || "{{BASE_URL}}", params };
}

function parseBody(raw: unknown, headers: KeyValue[], warnings: string[], context: string) {
  if (!object(raw) || !raw.mode) return { bodyMode: "none" as const, body: "" };
  const mode = text(raw.mode, 30).toLowerCase();
  if (mode === "raw") {
    const language = object(raw.options) && object(raw.options.raw) ? text(raw.options.raw.language, 30).toLowerCase() : "";
    const contentType = headers.find(item => item.key.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
    const body = String(raw.raw ?? "");
    const tooLarge = jsonDocumentError(body, "Body JSON");
    if (tooLarge) throw workspaceError(tooLarge, 413);
    return { bodyMode: language === "json" || contentType.includes("json") ? "json" as const : "raw" as const, body };
  }
  if (mode === "urlencoded") return { bodyMode: "urlencoded" as const, body: JSON.stringify(keyValues(raw.urlencoded, 100)) };
  if (mode === "formdata") {
    const entries = Array.isArray(raw.formdata) ? raw.formdata : [];
    const files = entries.filter(item => object(item) && item.type === "file");
    if (files.length) warnings.push(`${context}: ${files.length} field file form-data tidak diimpor karena browser tidak dapat menyimpan file lokal di collection.`);
    const rows = entries.filter(item => !object(item) || item.type !== "file");
    return { bodyMode: "form" as const, body: JSON.stringify(keyValues(rows, 100)) };
  }
  if (mode === "graphql" && object(raw.graphql)) {
    return { bodyMode: "json" as const, body: JSON.stringify({ query: raw.graphql.query ?? "", variables: raw.graphql.variables ?? "" }, null, 2) };
  }
  if (mode === "file") warnings.push(`${context}: body file/binary tidak diimpor.`);
  else warnings.push(`${context}: body mode ${mode} belum didukung.`);
  return { bodyMode: "none" as const, body: "" };
}

function variableRows(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap(item => {
    if (!object(item) || item.disabled === true) return [];
    const key = text(item.key, 80);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return [];
    return [{ key, value: String(item.value ?? "").slice(0, 8000), sensitive: sensitiveKey.test(key) || item.type === "secret" }];
  });
}

function eventScript(value: unknown, listen: "prerequest" | "test") {
  if (!Array.isArray(value)) return "";
  const lines: string[] = [];
  for (const event of value) {
    if (!object(event) || event.listen !== listen || !object(event.script)) continue;
    const exec = event.script.exec;
    if (Array.isArray(exec)) lines.push(exec.map(String).join("\n"));
    else if (typeof exec === "string") lines.push(exec);
  }
  return lines.join("\n").slice(0, 100_000);
}

function parseRequest(item: JsonObject, folders: string[], inheritedAuth: WorkspaceAuth, warnings: string[]): ImportedPostmanRequest | null {
  const request = typeof item.request === "string" ? { url: item.request } : object(item.request) ? item.request : null;
  if (!request) return null;
  const name = text(item.name, 120) || "Request tanpa nama";
  const context = [...folders, name].join(" / ");
  const method = text(request.method || "GET", 10).toUpperCase() as WorkspaceMethod;
  if (!methods.has(method)) {
    warnings.push(`${context}: method ${method || "kosong"} dilewati karena belum didukung API Workspace.`);
    return null;
  }
  const headers = keyValues(request.header, 100);
  const url = urlParts(request.url);
  const body = parseBody(request.body, headers, warnings, context);
  return {
    name,
    description: descriptionOf(request.description ?? item.description),
    folderPath: folders.join(" / ").slice(0, 500),
    preRequest: eventScript(item.event, "prerequest"),
    testScript: eventScript(item.event, "test"),
    draft: {
      method,
      url: url.url,
      params: url.params,
      headers,
      auth: parseAuth(request.auth, inheritedAuth, warnings, context),
      signature: { algorithm: "none", header: "X-SIGNATURE", secret: "", payload: "" },
      bodyMode: body.bodyMode,
      body: body.body,
      expectedHttpStatus: null,
      expectedResponseCode: null,
      maxDurationMs: null,
    },
  };
}

export function parsePostman(source: string): ImportedPostmanDocument {
  const tooLarge = jsonDocumentError(source, "File Postman");
  if (tooLarge) throw workspaceError(tooLarge, 413);
  let document: unknown;
  try { document = JSON.parse(source); }
  catch { throw workspaceError("File Postman bukan JSON yang valid."); }
  if (!object(document)) throw workspaceError("Isi file Postman tidak valid.");
  const warnings: string[] = [];
  const scope = text(document._postman_variable_scope, 30).toLowerCase();
  if (scope === "environment" || (Array.isArray(document.values) && !Array.isArray(document.item))) {
    const variables = variableRows(document.values);
    if (!variables.length) throw workspaceError("Postman Environment tidak memiliki variable aktif yang valid.");
    return { kind: "environment", name: text(document.name, 120) || "Postman Environment", variables, warnings };
  }
  if (!Array.isArray(document.item)) throw workspaceError("File bukan Postman Collection v2.0/v2.1 atau Postman Environment.");
  const info = object(document.info) ? document.info : {};
  const schema = text(info.schema, 300);
  if (schema && !/collection\/v2\.(0|1)\./i.test(schema)) warnings.push("Schema collection bukan v2.0/v2.1; field yang kompatibel tetap dicoba.");
  const collectionAuth = parseAuth(document.auth, { type: "none" }, warnings, "Collection");
  const requests: ImportedPostmanRequest[] = [];
  const walk = (items: unknown[], folders: string[], inheritedAuth: WorkspaceAuth) => {
    for (const raw of items) {
      if (!object(raw)) continue;
      if (Array.isArray(raw.item)) {
        const folderName = text(raw.name, 120) || "Folder tanpa nama";
        walk(raw.item, [...folders, folderName].slice(0, 12), parseAuth(raw.auth, inheritedAuth, warnings, [...folders, folderName].join(" / ")));
      } else {
        const parsed = parseRequest(raw, folders, inheritedAuth, warnings);
        if (parsed) requests.push(parsed);
      }
      if (requests.length > 200) throw workspaceError("Collection Postman maksimal 200 request.");
    }
  };
  walk(document.item, [], collectionAuth);
  if (!requests.length) throw workspaceError("Collection Postman tidak memiliki request GET, POST, PUT, PATCH, atau DELETE yang dapat diimpor.");
  return {
    kind: "collection",
    name: text(info.name, 120) || "Postman Collection",
    description: descriptionOf(info.description),
    preRequest: eventScript(document.event, "prerequest"),
    testScript: eventScript(document.event, "test"),
    requests,
    variables: variableRows(document.variable),
    warnings: warnings.slice(0, 30),
  };
}
