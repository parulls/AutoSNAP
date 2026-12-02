import { lookup } from "node:dns/promises";
import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import type { DatabaseService, DbSession, QueryRows } from "./database.service";
import { decrypt, encrypt } from "./security";
import { normalizeRole, normalizedPrivileges } from "./privileges";
import { writeAudit } from "./audit-log";
import { beginWorkspaceCall } from "./active-work";
import { publicEndpoint, redactExchange, scenarioHttpChecks, validateApiResponse, validationOutcome, workspaceAddressIssue, workspaceError } from "./api-workspace-core";
import { JSON_DOCUMENT_BYTES } from "./json-limit";
import {
  adminServiceView, applyRemoteSnapSignatures, assertServiceSecrets, buildManagedRequest, emptyServiceConfig, normalizeServiceDraft, sealServiceConfig, userServiceView,
  type StoredConfig, type ServiceDraft,
} from "./api-service";
import { serviceDraftsFromPostman } from "./api-service-import";
import { classifyApiTransportError, transportFailureText, type ApiTransportFailure } from "./api-transport-error";

type Actor = { id: string; role: string; privileges?: unknown };
type Input = Record<string, unknown>;
type ServiceRow = {
  id: string; code: string; name: string; method: string; endpoint: string;
  active: boolean; config: StoredConfig | string; created_at: string; updated_at: string;
};

const crypto = { encrypt, decrypt };
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

function configOf(value: StoredConfig | string): StoredConfig {
  const parsed = typeof value === "string" ? JSON.parse(value) as StoredConfig : value;
  if (!parsed || typeof parsed !== "object") throw workspaceError("Konfigurasi service rusak.");
  return { ...parsed, body: { mode: parsed.body.mode, template: parsed.body.template, editable: true } };
}

async function insertService(query: QueryRows, draft: ServiceDraft, config: StoredConfig, savedId: string, userId: string, now: string) {
  await query("INSERT INTO autosnap_api_services (id,code,name,method,endpoint,active,config,created_by,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$9)", [savedId, draft.code, draft.name, draft.method, draft.endpoint, draft.active, JSON.stringify(config), userId, now]);
}

function jsonPathValue(source: unknown, path: string): unknown {
  let value = source;
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  for (const part of parts) {
    if (Array.isArray(value) && /^\d+$/.test(part)) value = value[Number(part)];
    else if (value && typeof value === "object" && !Array.isArray(value)) value = (value as Record<string, unknown>)[part];
    else return undefined;
  }
  return value;
}

function summary(row: ServiceRow) {
  return { id: row.id, code: row.code, name: row.name, method: row.method, endpoint: row.endpoint, active: row.active, updatedAt: row.updated_at };
}

export async function replaceServiceGrants(db: DbSession, userId: string, serviceIds: unknown, grantedBy: string) {
  if (!Array.isArray(serviceIds)) return;
  const ids = serviceIds.map(id => String(id ?? "").trim()).filter(Boolean);
  if (ids.length > 200) throw workspaceError("Jumlah API Service terlalu banyak.");
  if (ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) throw workspaceError("API Service tidak ditemukan.");
  const unique = [...new Set(ids)];
  await db.transaction(async query => {
    const [account] = await query<{ role: string; privileges: unknown }>("SELECT role,privileges FROM autosnap_users WHERE id=$1 FOR UPDATE", [userId]);
    const role = normalizeRole(account?.role);
    if (!account || !role) throw workspaceError("Pengguna API Workspace tidak ditemukan.", 404);
    if (unique.length && role !== "admin" && !normalizedPrivileges(account.privileges, role).includes("api_workspace")) {
      throw workspaceError("Aktifkan privilege API Workspace sebelum menetapkan API Service.");
    }
    if (unique.length) {
      const found = await query<{ id: string }>("SELECT id FROM autosnap_api_services WHERE id = ANY($1::text[])", [unique]);
      if (found.length !== unique.length) throw workspaceError("API Service tidak ditemukan.");
    }
    const now = new Date().toISOString();
    await query("DELETE FROM autosnap_api_service_grants WHERE user_id=$1", [userId]);
    for (const id of unique) await query("INSERT INTO autosnap_api_service_grants (user_id,service_id,granted_by,created_at) VALUES ($1,$2,$3,$4)", [userId, id, grantedBy, now]);
  });
}

export class ApiServiceStore {
  private readonly logger = new Logger(ApiServiceStore.name);

  constructor(private readonly db: DatabaseService, private readonly http: typeof fetch = globalThis.fetch) {}

  async catalog(user: Actor) {
    // Assigned inactive services remain visible for documentation and troubleshooting.
    // execute() still rejects inactive services, so visibility never grants execution.
    const rows = user.role === "admin"
      ? await this.db.query<ServiceRow>("SELECT * FROM autosnap_api_services ORDER BY active DESC,name")
      : await this.db.query<ServiceRow>("SELECT s.* FROM autosnap_api_services s WHERE EXISTS (SELECT 1 FROM autosnap_api_service_grants g WHERE g.service_id=s.id AND g.user_id=$1) OR EXISTS (SELECT 1 FROM autosnap_role_services rs JOIN autosnap_users u ON u.role=rs.role_id WHERE rs.service_id=s.id AND u.id=$1) ORDER BY s.active DESC,s.name", [user.id]);
    return { services: rows.map(row => ({ ...summary(row), ...userServiceView(configOf(row.config)) })) };
  }

  private async servicePage<R extends object>(input: Input, columns: "*" | "id,name,method,active") {
    const search = text(input.search, 80);
    const status = text(input.status, 10);
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(input.pageSize) || 20)));
    const requested = Math.max(1, Math.floor(Number(input.page) || 1));
    const where = "WHERE strpos(lower(concat_ws(' ',name,code,method,endpoint)),lower($1)) > 0 AND ($2::text = '' OR active = ($2 = 'active'))";
    const args = [search, status === "active" || status === "inactive" ? status : ""];
    return this.db.transaction(async query => {
      await query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      const [count] = await query<{total:number}>("SELECT count(*)::int AS total FROM autosnap_api_services "+where,args);
      const total = count.total;
      const page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)));
      const rows = await query<R>("SELECT "+columns+" FROM autosnap_api_services "+where+" ORDER BY name,id LIMIT $3 OFFSET $4", [...args,pageSize,(page-1)*pageSize]);
      return { rows,total,page,pageSize };
    });
  }

  async adminList(input: Input) {
    const {rows,...pagination} = await this.servicePage<ServiceRow>(input,"*");
    return {...pagination,services:rows.map(row=>({...summary(row),config:adminServiceView(configOf(row.config))}))};
  }

  async grantState(input: Input) {
    type Option = Pick<ServiceRow,"id"|"name"|"method"|"active">;
    const {rows:services,...pagination} = await this.servicePage<Option>(input,"id,name,method,active");
    const userId = text(input.userId,80);
    const grants = userId ? await this.db.query<{service_id:string}>("SELECT service_id FROM autosnap_api_service_grants WHERE user_id=$1",[userId]) : [];
    const grantedIds = grants.map(item=>item.service_id);
    const ids = Array.isArray(input.selectedIds) ? input.selectedIds.slice(0,200).map(String) : grantedIds;
    const selectedServices = ids.length ? await this.db.query<Option>("SELECT id,name,method,active FROM autosnap_api_services WHERE id=ANY($1::text[]) ORDER BY name,id",[ids]) : [];
    return {...pagination,services,grantedIds,selectedServices};
  }

  async save(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const existing = id ? await this.db.one<ServiceRow>("SELECT * FROM autosnap_api_services WHERE id=$1", [id]) : null;
    if (id && !existing) throw workspaceError("API Service tidak ditemukan.", 404);
    if (existing && input.expectedVersion !== existing.updated_at) {
      throw workspaceError("Versi service sudah berubah atau belum dimuat. Muat ulang sebelum menyimpan.", 409);
    }
    const draft = normalizeServiceDraft(input, existing ? configOf(existing.config) : emptyServiceConfig());
    const config = sealServiceConfig(draft.config, input, crypto);
    if (draft.active) assertServiceSecrets(config);
    const now = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updated_at) + 1 : 0)).toISOString();
    const savedId = existing?.id ?? randomUUID();
    try {
      if (existing) {
        const updated = await this.db.query("UPDATE autosnap_api_services SET code=$1,name=$2,method=$3,endpoint=$4,active=$5,config=$6::jsonb,updated_at=$7 WHERE id=$8 AND updated_at=$9 RETURNING id", [draft.code, draft.name, draft.method, draft.endpoint, draft.active, JSON.stringify(config), now, savedId, existing.updated_at]);
        if (!updated.length) throw workspaceError("Service telah diubah. Tutup editor dan muat ulang sebelum menyimpan.", 409);
      } else {
        await insertService(this.db.query.bind(this.db), draft, config, savedId, user.id, now);
      }
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505") throw workspaceError("Kode service sudah digunakan.", 409);
      throw error;
    }
    await writeAudit(this.db, user.id, existing ? "api_service_update" : "api_service_create", "api_service", savedId, { code: draft.code, active: draft.active });
    return { ok: true, id: savedId, updatedAt: now };
  }

  async importPostman(input: Input, user: Actor) {
    const document = String(input.document ?? "");
    if (!document.trim()) throw workspaceError("Pilih file Postman JSON terlebih dahulu.");
    const imported = serviceDraftsFromPostman(document, text(input.baseUrl, 2000));
    const names = await this.db.transaction(async query => {
      const rows = await query<{ code: string }>("SELECT code FROM autosnap_api_services");
      const used = new Set(rows.map(row => row.code.toLowerCase()));
      const added: string[] = [];
      const now = new Date().toISOString();
      for (const source of imported.drafts) {
        let code = source.code;
        for (let attempt = 2; used.has(code.toLowerCase()); attempt += 1) code = `${source.code}-${attempt}`;
        used.add(code.toLowerCase());
        const draft = normalizeServiceDraft({ ...source, code });
        const config = sealServiceConfig(draft.config, source, crypto);
        if (draft.active) assertServiceSecrets(config);
        const id = randomUUID();
        await insertService(query, draft, config, id, user.id, now);
        await writeAudit({ query }, user.id, "api_service_create", "api_service", id, { code, active: draft.active });
        added.push(draft.name);
      }
      await writeAudit({ query }, user.id, "api_service_import", "api_service", "postman", { count: added.length, source: imported.name });
      return added;
    });
    return { ok: true, imported: names.length, names, warnings: imported.warnings };
  }

  async remove(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const existing = await this.db.one("SELECT id FROM autosnap_api_services WHERE id=$1", [id]);
    if (!existing) throw workspaceError("API Service tidak ditemukan.", 404);
    await this.db.query("DELETE FROM autosnap_api_services WHERE id=$1", [id]);
    await writeAudit(this.db, user.id, "api_service_delete", "api_service", id, {});
    return { ok: true };
  }

  async execute(input: Input, user: Actor) {
    const serviceId = text(input.serviceId, 80);
    const row = user.role === "admin"
      ? await this.db.one<ServiceRow>("SELECT * FROM autosnap_api_services WHERE id=$1", [serviceId])
      : await this.db.one<ServiceRow>("SELECT s.* FROM autosnap_api_services s WHERE s.id=$1 AND (EXISTS (SELECT 1 FROM autosnap_api_service_grants g WHERE g.service_id=s.id AND g.user_id=$2) OR EXISTS (SELECT 1 FROM autosnap_role_services rs JOIN autosnap_users u ON u.role=rs.role_id WHERE rs.service_id=s.id AND u.id=$2))", [serviceId, user.id]);
    if (!row) throw workspaceError("Anda tidak memiliki akses ke API Service ini.", 403);
    if (!row.active) throw workspaceError("API Service tidak aktif.", 403);
    const config = configOf(row.config);
    const profile = null;
    const endpointSource = row.endpoint;
    const scenarioId = input.scenarioId;
    const scenarios = config.response.scenarios ?? [];
    const scenario = scenarios.find(item => item.id === scenarioId);
    if ((scenarios.length || scenarioId) && !scenario) throw workspaceError("Pilih skenario yang tersedia untuk service ini.");
    const expectedHttpStatus = scenario?.httpStatus ?? config.response.expectedHttpStatus;
    const expectedResponseCode = scenario ? scenario.code || null : config.response.expectedResponseCode;
    const built = buildManagedRequest(endpointSource, row.method, config, { headers: input.headers, headerOverrides: input.headerOverrides, disabledHeaderIds: input.disabledHeaderIds, params: input.params, body: input.body, scenario: scenario ?? null, profile }, crypto);

    let resolved: { address: string }[] = [];
    const endpoint = publicEndpoint(built.url);
    if (input.executionId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(input.executionId))) throw workspaceError("ID eksekusi tidak valid.");
    const historyId = input.executionId === undefined ? randomUUID() : String(input.executionId);
    const createdAt = new Date().toISOString();
    const pending = await this.db.query(
      "INSERT INTO autosnap_runs (id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,scenario_id,mode,status,request_json,response_json,notes,created_at) VALUES ($1,$2,'api-workspace','api-workspace','api-workspace',$2,$3,'api-workspace',$4,'api_workspace','UNCONFIRMED',$5::jsonb,'{}'::jsonb,$6,$7) ON CONFLICT (id) DO NOTHING RETURNING id",
      [historyId, user.id, row.id, scenario?.id ?? null, JSON.stringify({ context: { service: row.name, serviceId: row.id, method: row.method, endpoint: publicEndpoint(new URL(endpointSource)), scenarioName: scenario?.name } }),
        "Hasil pengiriman belum terkonfirmasi. Periksa History dan catatan penerima sebelum mengulang.", createdAt],
    );
    if (!pending.length) throw workspaceError("ID eksekusi telah digunakan. Periksa History untuk hasil pengiriman sebelumnya.", 409);
    try {
      await applyRemoteSnapSignatures({ url: built.url, method: row.method, headers: built.headers, body: built.body, sensitiveValues: built.sensitiveValues }, config.scripts, crypto, { blocked: built.blocked, explicit: built.explicitNames }, profile);
    } catch (error) {
      await this.db.query("UPDATE autosnap_runs SET status='AUTOMATION_ERROR',notes=$2 WHERE id=$1", [historyId, "Persiapan signature gagal sebelum pengiriman ke endpoint service."]);
      throw error;
    }
    let transportFailure: ApiTransportFailure | null = null;
    let httpStatus: number | null = null;
    let durationMs = 0;
    let responseBytes = 0;
    let bodyText = "";
    const responseHeaders: Record<string, string> = {};
    const headerRows: { key: string; value: string }[] = [];
    const started = Date.now();
    const call = beginWorkspaceCall(user.id);
    let cancelled = false;
    try {
      resolved = await lookup(built.url.hostname, { all: true });
      for (const address of resolved) {
        const blocked = workspaceAddressIssue(address.address);
        if (blocked) throw workspaceError(blocked);
      }
      const response = await this.http(built.url, { method: row.method, headers: built.headers, body: built.body, redirect: "manual", signal: joinAbort(call.signal, AbortSignal.timeout(15_000)) });
      if (response.status >= 300 && response.status < 400) throw workspaceError(`Redirect HTTP ${response.status} ditolak. API Workspace tidak mengikuti lokasi lain.`);
      httpStatus = response.status;
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
        if (key.toLowerCase() !== "set-cookie") headerRows.push({ key, value });
      });
      const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      if (cookies.length) for (const value of cookies) headerRows.push({ key: "set-cookie", value });
      else if (responseHeaders["set-cookie"]) headerRows.push({ key: "set-cookie", value: responseHeaders["set-cookie"] });
      const reader = response.body?.getReader();
      const chunks: Buffer[] = [];
      if (reader) {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const remaining = JSON_DOCUMENT_BYTES - responseBytes;
            if (remaining > 0) chunks.push(Buffer.from(value.subarray(0, remaining)));
            responseBytes += value.byteLength;
          }
        } finally { reader.releaseLock(); }
      }
      durationMs = Date.now() - started;
      bodyText = Buffer.concat(chunks).toString("utf8");
      if (responseBytes > JSON_DOCUMENT_BYTES) bodyText += "\n… response dipotong karena melebihi 1 MB.";
    } catch (error) {
      durationMs = Date.now() - started;
      if (error && typeof error === "object" && "status" in error && (error as { status: number }).status === 400) {
        await this.db.query("UPDATE autosnap_runs SET status='AUTOMATION_ERROR',notes=$2 WHERE id=$1", [historyId, "Eksekusi dihentikan oleh validasi kebijakan HTTP."]);
        throw error;
      }
      cancelled = call.cancelled;
      if (!cancelled) transportFailure = classifyApiTransportError(error);
    } finally {
      call.finish();
    }
    const transportError = transportFailure ? transportFailureText(transportFailure) : null;
    if (transportFailure) this.logger.warn(JSON.stringify({
      event: "api_workspace_transport_error",
      historyId,
      userId: user.id,
      serviceId: row.id,
      serviceCode: row.code,
      host: built.url.host,
      resolvedAddresses: resolved.map(item => item.address),
      durationMs,
      kind: transportFailure.kind,
      code: transportFailure.code,
    }));
    const checks = scenario ? scenarioHttpChecks(scenario.httpStatus, httpStatus, transportError) : validateApiResponse({
      httpStatus, headers: responseHeaders, bodyText, durationMs,
      expectedHttpStatus, expectedResponseCode, scenarioExpectation: false,
      responseSchema: config.response.schema,
      requiredHeaders: [],
      requestSchema: undefined,
      requestBodyText: null,
      maxDurationMs: null,
      transportError,
    });
    if (!scenario && config.response.requiredFields.length) {
    for (const field of config.response.requiredFields) {
      let present = false;
      try {
        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        const value = jsonPathValue(parsed, field);
        present = value !== undefined && value !== null && value !== "";
      } catch { present = false; }
      checks.push({ name: `Field ${field}`, status: transportError ? "not_executed" : present ? "passed" : "failed", detail: present ? "Ada." : "Tidak ada di response." });
    }
    }
    const outcome = validationOutcome(checks);
    const sensitiveValues = built.sensitiveValues;
    let storedBody: unknown;
    let visibleBody: string;
    if (responseBytes > JSON_DOCUMENT_BYTES) {
      visibleBody = "[Response melebihi 1 MB]";
      storedBody = visibleBody;
    } else {
      try {
        const parsed: unknown = JSON.parse(bodyText);
        // Protect copies of token values in ordinary messages, headers and validation details.
        collectCredentialValues(parsed, sensitiveValues);
        storedBody = typeof parsed === "string" && parsed ? "[REDACTED]" : redactExchange(parsed, sensitiveValues);
        const safeJson = JSON.stringify(storedBody);
        visibleBody = safeJson === JSON.stringify(parsed) ? bodyText : safeJson;
      } catch {
        visibleBody = bodyText ? "[Response teks disamarkan]" : "";
        storedBody = visibleBody;
      }
    }
    const storedHeaders = redactExchange(responseHeaders, sensitiveValues);
    // Apply the key-aware policy per row to preserve repeated response headers.
    const visibleRows = headerRows.map(row => {
      const safe = redactExchange({ [row.key]: row.value }, built.sensitiveValues) as Record<string, string>;
      const [key, value] = Object.entries(safe)[0];
      return { key, value };
    });
    const timestampScript = config.scripts.find(script => script.fn === "timestamp");
    const diagnostics = {
      resolvedAddresses: resolved.map(item => item.address),
      timestamp: built.headers.get("X-TIMESTAMP"),
      timestampOffsetSeconds: Number(timestampScript?.payload) || 0,
      contentType: built.headers.get("Content-Type"),
      requestBytes: Buffer.byteLength(built.body ?? ""),
    };
    let replayBody: unknown = null;
    if (built.body) {
      try {
        const parsed: unknown = JSON.parse(built.body);
        replayBody = typeof parsed === "string" ? "[Body teks disamarkan]" : parsed;
      } catch { replayBody = "[Body teks disamarkan]"; }
    }
    const storedRequest = redactExchange({
      method: row.method,
      url: endpoint,
      headerNames: [...built.headers.keys()],
      headers: Object.fromEntries(built.headers.entries()),
      params: input.params ?? {},
      body: replayBody,
      scenarioId: scenario?.id ?? null,
      bodyMode: config.body.mode,
      diagnostics,
    }, built.sensitiveValues);
    const responseCode = businessCode(storedBody);
    const sharedStatus = cancelled ? "CANCELLED" : transportError ? "AUTOMATION_ERROR" : !scenario ? (httpStatus != null ? "COMPLETED" : "AUTOMATION_ERROR") : outcome === "passed" ? "PASSED" : outcome === "failed" ? "FAILED" : "COMPLETED";
    const account = await this.db.one<{ name: string; username: string; role: string }>("SELECT name,username,role FROM autosnap_users WHERE id=$1", [user.id]);
    const requestJson = {
      mode: "api_workspace",
      operator: { id: user.id, name: account?.name ?? "", username: account?.username ?? "", role: normalizeRole(account?.role ?? user.role) ?? "petugas" },
      context: { service: row.name, serviceId: row.id, serviceCode: row.code, endpoint, method: row.method, validation: outcome, ...(scenario && { scenario: { id: scenario.id, name: scenario.name, httpStatus: scenario.httpStatus, description: scenario.description, code: scenario.code, message: scenario.message, kind: scenario.kind }, testType: scenario.kind, scenarioName: scenario.name }) },
      checks: redactExchange(checks, built.sensitiveValues), request: storedRequest,
    };
    const responseJson = { headers: storedHeaders, body: storedBody, error: transportError ?? "", transport: transportFailure };
    await this.db.transaction(async query => {
      await query("UPDATE autosnap_runs SET status=$2,http_status=$3,response_code=$4,expected_code=$5,duration_ms=$6,request_json=$7::jsonb,response_json=$8::jsonb,notes=$9 WHERE id=$1", [historyId, sharedStatus, httpStatus, responseCode, expectedResponseCode, durationMs, JSON.stringify(requestJson), JSON.stringify(responseJson), row.method + " " + row.name]);
      await query("INSERT INTO autosnap_api_request_history (id,owner_id,run_id,api_name,method,endpoint,http_status,duration_ms,response_bytes,validation_status,error_message,request_redacted,response_redacted,created_at) VALUES ($1,$2,$1,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13)", [historyId, user.id, row.name, row.method, endpoint.slice(0, 500), httpStatus, durationMs, responseBytes, outcome, (transportError ?? "").slice(0, 500), JSON.stringify(storedRequest), JSON.stringify(responseJson), createdAt]);
    });
    await writeAudit(this.db, user.id, "workspace_execute", "api_service", row.id, { method: row.method, endpoint, httpStatus, outcome, transportCode: transportFailure?.code ?? null });
    const rawAllowed = normalizedPrivileges(user.privileges, user.role).includes("workspace_sensitive_response");
    return {
      ok: transportError == null, historyId, httpStatus, durationMs, responseBytes,
      statusText: transportError ?? `HTTP ${httpStatus}`,
      headers: storedHeaders, headerRows: visibleRows, body: rawAllowed ? bodyText : visibleBody, bodyRedacted: !rawAllowed && visibleBody !== bodyText, checks: requestJson.checks, validation: outcome, status: sharedStatus, endpoint, expectedHttpStatus: scenario?.httpStatus ?? null,
      responseCode, transportError: transportFailure, diagnostics,
    };
  }
}

function joinAbort(left: AbortSignal, right: AbortSignal) {
  const merged = new AbortController();
  const forward = (signal: AbortSignal) => {
    if (signal.aborted) merged.abort();
    else signal.addEventListener("abort", () => merged.abort(), { once: true });
  };
  forward(left);
  forward(right);
  return merged.signal;
}

function collectCredentialValues(payload: unknown, secrets: string[]) {
  const pending: unknown[] = [payload];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string" && item && /token|secret|password|private.?key|authorization|signature|cookie/i.test(key)) {
        if (!secrets.includes(item)) secrets.push(item);
        // Bound the cost of scanning untrusted responses. An empty match masks every string.
        if (secrets.length > 128) { secrets.splice(0, secrets.length, ""); return; }
      } else if (item && typeof item === "object") pending.push(item);
    }
  }
}

function businessCode(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const code = (body as { responseCode?: unknown }).responseCode;
  return typeof code === "string" && code.trim() ? code.trim().slice(0, 40) : null;
}
