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

const generatedHeaders = new Set(["x-timestamp", "x-signature", "authorization", "content-length", "host"]);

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
  return value.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (token, key: string) => variables.get(key) ?? token);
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

function endpointOf(raw: string, script: string, base: string, plain: Map<string, string>) {
  const literal = script.match(/endPointUrl\s*=\s*["'](\/[^"']{1,300})["']/)?.[1];
  const value = literal ? `${base}${literal}` : fill(raw, plain);
  const schemeAt = value.indexOf("://");
  if (schemeAt < 0) return value;
  const prefix = value.slice(0, schemeAt + 3);
  return prefix + value.slice(schemeAt + 3).replace(/\/{2,}/g, "/");
}

/** Maps a Postman collection onto API Service drafts. Collection JavaScript is not executed. */
export function serviceDraftsFromPostman(source: string, baseUrl = "") {
  const imported = parsePostman(source);
  if (imported.kind !== "collection") throw workspaceError("File environment tidak berisi API service.");
  const warnings = [...imported.warnings];
  const plain = new Map<string, string>();
  const secrets = new Map<string, string>();
  let ignoredLibrary = false;
  for (const variable of imported.variables) {
    if (/pmlib|function/i.test(variable.key) || variable.value.length > 6000) {
      ignoredLibrary = true;
      continue;
    }
    if (/secret|private|token|password|signature/i.test(variable.key) || variable.value.includes("PRIVATE KEY")) secrets.set(variable.key, variable.value);
    else if (variable.value.length <= 500) plain.set(variable.key, variable.value);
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
    const names = new Set(headers.map(item => item.key.toLowerCase()));
    const scripts: Array<Record<string, unknown>> = [];
    if (names.has("x-timestamp")) scripts.push({ fn: "timestamp", header: "X-TIMESTAMP", payload: timestampOffset });
    const external = headers.find(item => item.key.toLowerCase() === "x-external-id");
    if (external && !plain.get("externalId") && /\{\{\s*externalId\s*\}\}/i.test(external.value)) scripts.push({ fn: "external_id", header: "X-EXTERNAL-ID" });
    const accessSign = /getXSignatureAccessToken\s*\(/.test(request.preRequest);
    const serviceSign = /getXSignatureService\s*\(/.test(request.preRequest);
    if (accessSign) scripts.push({ fn: "snap_access_token", header: "X-SIGNATURE", secret: secrets.get("privateKeyPem") || "", payload: "base64" });
    else if (serviceSign) scripts.push({ fn: "snap_service", header: "X-SIGNATURE", secret: secrets.get("clientSecret") || "", payload: "base64" });
    else if (names.has("x-signature")) warnings.push(`${request.name}: signature script tidak dikenali dan tidak disalin.`);

    const authorization = headers.find(item => item.key.toLowerCase() === "authorization");
    const bearer = authorization?.value.match(/^Bearer\s+(\S.*)$/i)?.[1] ?? "";
    const rawToken = bearer ? fill(bearer, new Map([...plain, ...secrets])) : request.draft.auth.type === "bearer" ? request.draft.auth.token ?? "" : "";
    const token = rawToken.includes("{{") ? "" : rawToken;
    const auth = authorization || request.draft.auth.type === "bearer"
      ? { type: "bearer", token }
      : request.draft.auth.type === "basic"
        ? { type: "basic", username: request.draft.auth.username ?? "", password: request.draft.auth.password ?? "" }
        : request.draft.auth.type === "apikey"
          ? { type: "apikey", header: request.draft.auth.header || "X-API-KEY", token: request.draft.auth.token ?? "", in: request.draft.auth.in === "query" ? "query" : "header" }
          : { type: "none" };

    const keptHeaders = headers.flatMap(item => {
      const key = item.key.toLowerCase();
      if (generatedHeaders.has(key)) return [];
      if (key === "x-external-id" && scripts.some(script => script.fn === "external_id")) return [];
      const value = fill(item.value, plain);
      if (!value || value.includes("{{")) return [{ name: item.key, value, required: false, editable: true, sensitive: false }];
      return [{ name: item.key, value, required: true, editable: false, sensitive: false }];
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
    const endpoint = endpointOf(request.draft.url, request.preRequest, base, plain);
    const missingSecret = scripts.some(script => (script.fn === "snap_access_token" || script.fn === "snap_service") && !script.secret);
    const missingToken = auth.type === "bearer" && !auth.token;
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
        parameters: request.draft.params.filter(item => item.enabled && /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.key)).map(item => ({ name: item.key, in: "query", dataType: "string", required: false, defaultValue: fill(item.value, plain), editable: true })),
        body: { mode: bodyMode, template, editable: true, requiredFields: [], readOnlyFields },
        auth,
        scripts,
        response: { expectedHttpStatus: status ? Number(status) : null, expectedResponseCode: "", requiredFields: [] },
      },
    };
    if (missingToken) warnings.push(`${request.name}: token Bearer kosong, service nonaktif.`);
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
