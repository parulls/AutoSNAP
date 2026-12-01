import { emptyServiceConfig, normalizeServiceDraft } from "./api-service";
import { workspaceError } from "./api-workspace-core";
import { parsePostman } from "./postman-import";

type Payload = {
  code: string;
  name: string;
  description: string;
  category: string;
  method: string;
  endpoint: string;
  active: boolean;
  config: Record<string, unknown>;
};

const generatedHeaders = new Set(["content-length", "host"]);

function messageOf(error: unknown) {
  return error && typeof error === "object" && "error" in error ? String(error.error) : "Request tidak dapat diimpor.";
}

function codeOf(name: string, used: Set<string>) {
  let code = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  if (!/^[a-z0-9]/.test(code) || code.length < 2) code = "service";
  let next = code;
  for (let attempt = 2; used.has(next); attempt += 1) next = `${code}-${attempt}`.slice(0, 64);
  used.add(next);
  return next;
}

function fill(value: string, variables: Map<string, string>) {
  return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (token, key: string) => variables.get(key) ?? token);
}

function assignments(script: string) {
  const mapped = new Map<string, string>();
  for (const match of script.matchAll(/requestBody((?:\.[A-Za-z_][A-Za-z0-9_]*)+)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    mapped.set(match[1].slice(1), match[2]);
  }
  return mapped;
}

function hasPath(value: unknown, path: string) {
  let current = value;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current) || !(part in current)) return false;
    current = (current as Record<string, unknown>)[part];
  }
  return true;
}

function applyAssignments(value: unknown, mapped: Map<string, string>, variables: Map<string, string>, path = ""): unknown {
  if (Array.isArray(value)) return value.map((item, index) => applyAssignments(item, mapped, variables, path ? `${path}.${index}` : String(index)));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    const fieldPath = path ? `${path}.${key}` : key;
    if (typeof entry === "string" && entry === "replaced_in_prescript" && mapped.has(fieldPath)) return [key, variables.get(mapped.get(fieldPath) ?? "") ?? entry];
    return [key, applyAssignments(entry, mapped, variables, fieldPath)];
  }));
}

function scriptEndpoint(script: string) {
  return script.match(/endPointUrl\s*=\s*["'](\/[^"']{1,300})["']/)?.[1];
}

function endpointOf(raw: string, script: string, base: string, plain: Map<string, string>) {
  const literal = scriptEndpoint(script);
  const requestVariables = new Map(plain);
  if (literal) requestVariables.set("endPointUrl", literal);
  const resolved = fill(raw, requestVariables);
  const value = literal && base ? `${base}${literal}` : resolved;
  const schemeAt = value.indexOf("://");
  if (schemeAt < 0) return value;
  const prefix = value.slice(0, schemeAt + 3);
  return prefix + value.slice(schemeAt + 3).replace(/\/{2,}/g, "/");
}

/** Maps a Postman collection onto API Service drafts. Collection JavaScript is not executed. */
export function serviceDraftsFromPostman(source: string, baseUrl = "", environmentSource = "") {
  const imported = parsePostman(source);
  if (imported.kind !== "collection") throw workspaceError("File environment tidak berisi API service.");
  const warnings = [...imported.warnings];
  const plain = new Map<string, string>();
  const secrets = new Map<string, string>();
  let ignoredLibrary = false;
  const environment = environmentSource ? parsePostman(environmentSource) : null;
  if (environment && environment.kind !== "environment") throw workspaceError("File kedua harus berupa Postman Environment.");
  const collectionVars = new Map(imported.variables.map(row => [row.key, row]));
  const envVars = new Map(environment?.variables.map(row => [row.key, row]));
  for (const variable of new Map([...collectionVars, ...envVars]).values()) {
    if (/pmlib|function/i.test(variable.key)) {
      ignoredLibrary = true;
      continue;
    }
    if (variable.sensitive || /signature/i.test(variable.key) || variable.value.includes("PRIVATE KEY")) secrets.set(variable.key, variable.value);
    else plain.set(variable.key, variable.value);
  }
  const variables = new Map([...plain, ...secrets]);
  function signingSecret(script: string, fallback: string) {
    const binding = script.match(/(?:const|let|var)\s+(?:privateKeyPem|clientSecret)\s*=\s*pm\.(collectionVariables|environment|variables)\.get\(\s*["']([^"']+)["']\s*\)/g);
    const assignment = binding?.find(item => new RegExp("\\b" + fallback + "\\s*=").test(item));
    const reference = assignment?.match(/pm\.(collectionVariables|environment|variables)\.get\(\s*["']([^"']+)["']/);
    const key = reference?.[2] ?? fallback;
    const value = reference?.[1] === "collectionVariables" ? collectionVars.get(key)?.value
      : reference?.[1] === "environment" ? envVars.get(key)?.value : variables.get(key);
    return { secret: value ?? "", variable: key };
  }
  const override = baseUrl.trim().replace(/\/$/, "");
  if (override) plain.set("base_url", override);
  const base = (plain.get("base_url") || "").replace(/\/$/, "");
  const timestampMinutes = Number(imported.preRequest.match(/\.add\(\s*(-?\d+)\s*,\s*["']minutes?["']\s*\)/i)?.[1] ?? 0);
  const timestampOffset = Number.isFinite(timestampMinutes) && Math.abs(timestampMinutes) <= 10 ? String(timestampMinutes * 60) : "";
  if (imported.requests.some(request => /eval\s*\(|pm\./.test(request.preRequest) || /pm\./.test(request.testScript))) warnings.push("Script Postman tidak dijalankan; pola SNAP yang dikenali diganti function aman.");
  if (ignoredLibrary) warnings.push("Library script tidak diimpor.");

  const used = new Set<string>();
  const drafts: Payload[] = [];
  for (const request of imported.requests.slice(0, 40)) {
    const headers = request.draft.headers.filter(item => item.enabled);
    const scripts: Array<Record<string, unknown>> = [];
    if (headers.some(item => item.key.toLowerCase() === "x-timestamp" && (!item.value || item.value.includes("{{")))) scripts.push({ fn: "timestamp", header: "X-TIMESTAMP", payload: timestampOffset });
    const external = headers.find(item => item.key.toLowerCase() === "x-external-id");
    if (external && !plain.get("externalId") && /\{\{\s*externalId\s*\}\}/i.test(external.value)) scripts.push({ fn: "external_id", header: "X-EXTERNAL-ID" });
    const endpoint = endpointOf(request.draft.url, request.preRequest, base, plain);
    const literalPath = scriptEndpoint(request.preRequest);
    const accessSign = /getXSignatureAccessToken\s*\(/.test(request.preRequest);
    const serviceSign = /getXSignatureService\s*\(/.test(request.preRequest);
    if (accessSign) scripts.push({ fn: "snap_access_token", header: "X-SIGNATURE", ...signingSecret(request.preRequest + "\n" + imported.preRequest, "privateKeyPem"), payload: "base64" });
    else if (serviceSign) {
      const basePath = literalPath && URL.canParse(endpoint) && new URL(endpoint).pathname.endsWith(literalPath)
        ? new URL(endpoint).pathname.slice(0, -literalPath.length) : "";
      scripts.push({ fn: "snap_service", header: "X-SIGNATURE", ...signingSecret(request.preRequest + "\n" + imported.preRequest, "clientSecret"), basePath, payload: "base64" });
    }
    else if (headers.some(item => item.key.toLowerCase() === "x-signature" && item.value.includes("{{") && !fill(item.value, variables).replace(/\{\{[^}]+\}\}/g, ""))) warnings.push(`${request.name}: signature script tidak dikenali dan tidak disalin.`);

    const authorization = headers.find(item => item.key.toLowerCase() === "authorization");
    const bearer = /^Bearer(?:\s|$)/i.test(authorization?.value.trim() ?? "");
    const credential = (value = "") => {
      const resolved = fill(value, variables);
      return resolved.includes("{{") ? "" : resolved;
    };
    const auth = bearer || request.draft.auth.type === "bearer"
      ? { type: "bearer" }
      : request.draft.auth.type === "basic"
        ? { type: "basic", username: fill(request.draft.auth.username ?? "", plain), password: credential(request.draft.auth.password) }
        : request.draft.auth.type === "apikey"
          ? { type: "apikey", header: fill(request.draft.auth.header || "X-API-KEY", plain), token: credential(request.draft.auth.token), in: request.draft.auth.in === "query" ? "query" : "header" }
          : { type: "none" };

    const keptHeaders = headers.flatMap(item => {
      const key = item.key.toLowerCase();
      if (generatedHeaders.has(key)) return [];
      if ((key === "authorization" && auth.type === "bearer") || scripts.some(script => String(script.header).toLowerCase() === key)) return [];
      const sensitive = /secret|token|password|authorization|signature|api.?key|cookie|private.?key/i.test(item.key) || [...item.value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].some(match => secrets.has(match[1]));
      if (sensitive) return [{ name: item.key, value: credential(item.value), required: true, editable: true, sensitive: true }];
      const value = fill(item.value, plain);
      if (!value || value.includes("{{")) return [{ name: item.key, value, required: false, editable: true, sensitive: false }];
      return [{ name: item.key, value, required: true, editable: true, sensitive: false }];
    });

    let bodyMode = request.draft.bodyMode === "json" || request.draft.bodyMode === "raw" ? request.draft.bodyMode : "none";
    let template = "";
    let readOnlyFields: string[] = [];
    if (bodyMode !== "none" && request.draft.body) {
      try {
        const parsed = JSON.parse(fill(request.draft.body, plain));
        const mapped = assignments(request.preRequest);
        const replaced = applyAssignments(parsed, mapped, plain);
        template = JSON.stringify(replaced, null, 2);
        bodyMode = "json";
        if (replaced && typeof replaced === "object" && !Array.isArray(replaced)) readOnlyFields = [...mapped.keys()].filter(path => hasPath(replaced, path));
      } catch {
        template = request.draft.body.slice(0, 1_048_576);
      }
    }
    const status = request.testScript.match(/have\.status\(\s*(\d{3})\s*\)/)?.[1];
    const missingSecret = scripts.some(script => (script.fn === "snap_access_token" || script.fn === "snap_service") && !script.secret);
    const missingToken = (auth.type === "apikey" && !auth.token) || (auth.type === "basic" && !auth.password);
    const unresolved = endpoint.includes("{{") || keptHeaders.some(item => String(item.value).includes("{{"));
    const payload: Payload = {
      code: codeOf(request.name, used),
      name: request.name,
      description: request.description.slice(0, 500),
      category: (request.folderPath || imported.name).slice(0, 80),
      method: request.draft.method,
      endpoint,
      active: !missingSecret && !missingToken && !unresolved,
      config: {
        headers: keptHeaders,
        parameters: request.draft.params.filter(item => item.enabled).map(item => ({ name: item.key, in: "query", dataType: "string", required: false, defaultValue: fill(item.value, plain), editable: true })),
        body: { mode: bodyMode, template, editable: true, requiredFields: [], readOnlyFields },
        auth,
        scripts,
        preRequest: request.preRequest.slice(0, 20000),
        testScript: request.testScript.slice(0, 20000),
        response: { expectedHttpStatus: status ? Number(status) : null, expectedResponseCode: "", requiredFields: [] },
      },
    };
    if (missingToken) warnings.push(`${request.name}: credential Authorization kosong, service nonaktif.`);
    if (missingSecret) warnings.push(`${request.name}: secret signature kosong, service nonaktif.`);
    try {
      normalizeServiceDraft(payload, emptyServiceConfig());
      drafts.push(payload);
    } catch (error) { warnings.push(`${request.name}: ${messageOf(error)}`); }
  }
  if (imported.requests.length > 40) warnings.push("Hanya 40 request pertama yang diimpor.");
  if (!drafts.length) throw workspaceError(warnings.find(item => item.includes(":")) || "Tidak ada request yang dapat diimpor.");
  return { name: imported.name, drafts, warnings: [...new Set(warnings)].slice(0, 30) };
}
