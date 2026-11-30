import { lookup } from "node:dns/promises";
import { randomUUID } from "node:crypto";
import type { DatabaseService } from "./database.service";
import { decrypt, encrypt } from "./security";
import { can, normalizeRole } from "./privileges";
import { writeAudit } from "./audit-log";
import {
  applySignature, buildRequestBody, buildRequestHeaders, buildRequestUrl, manualOperation, normalizeDraft,
  parseOpenApi, publicEndpoint, redactExchange, sensitiveVariable, validateApiResponse, validationOutcome,
  workspaceAddressIssue, workspaceError, workspaceUrlIssue, type SpecOperation, type WorkspaceCheck, type WorkspaceDraft,
} from "./api-workspace-core";
import { parsePostman } from "./postman-import";
import { JSON_DOCUMENT_BYTES } from "./json-limit";

type Actor = { id: string; role: string; privileges?: unknown };
type Input = Record<string, unknown>;

function text(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}
function businessCode(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const code = (body as { responseCode?: unknown }).responseCode;
  return typeof code === "string" && code.trim() ? code.trim().slice(0, 40) : null;
}
function admin(user: Actor) {
  return normalizeRole(user.role) === "admin";
}
function viewAll(user: Actor) {
  return can(user, "history", "view_all");
}

export class ApiWorkspace {
  constructor(private readonly db: DatabaseService, private readonly http: typeof fetch = globalThis.fetch) {}

  async run(action: string, input: Input, user: Actor) {
    if (action === "workspaceState") return this.state(user);
    if (action === "workspaceSaveCollection") return this.saveCollection(input, user);
    if (action === "workspaceDeleteCollection") return this.deleteCollection(input, user);
    if (action === "workspaceSaveRequest") return this.saveRequest(input, user);
    if (action === "workspaceDuplicateRequest") return this.duplicateRequest(input, user);
    if (action === "workspaceReorderRequests") return this.reorderRequests(input, user);
    if (action === "workspaceDeleteRequest") return this.deleteRequest(input, user);
    if (action === "workspaceSaveEnvironment") return this.saveEnvironment(input, user);
    if (action === "workspaceDeleteEnvironment") return this.deleteEnvironment(input, user);
    if (action === "workspaceSaveVariable") return this.saveVariable(input, user);
    if (action === "workspaceDeleteVariable") return this.deleteVariable(input, user);
    if (action === "workspaceImportPostman") return this.importPostman(input, user);
    if (action === "workspaceImportSpec") return this.importSpec(input, user);
    if (action === "workspaceSpecDetail") return this.specDetail(input, user);
    if (action === "workspaceSpecPdf") return this.specPdf(input, user);
    if (action === "workspaceDeleteSpec") return this.deleteSpec(input, user);
    if (action === "workspaceSend") return this.send(input, user);
    if (action === "workspaceHistory") return this.history(input, user);
    if (action === "workspaceHistoryDetail") return this.historyDetail(input, user);
    throw workspaceError("Aksi API Workspace tidak dikenal.", 404);
  }

  private async owned(table: string, id: string, user: Actor) {
    const row = await this.db.one<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id=$1 AND owner_id=$2`, [id, user.id]);
    if (!row) throw workspaceError("Data tidak ditemukan atau bukan milik Anda.", 404);
    return row;
  }

  private async state(user: Actor) {
    const collections = await this.db.query("SELECT id,name,description,sort_order,created_at,updated_at FROM autosnap_api_collections WHERE owner_id=$1 ORDER BY sort_order,name", [user.id]);
    const requests = await this.db.query("SELECT r.id,r.collection_id,r.name,r.description,r.folder_path,r.sort_order,r.spec_operation_id,o.specification_id,r.draft,r.updated_at FROM autosnap_api_requests r LEFT JOIN autosnap_api_spec_operations o ON o.id=r.spec_operation_id WHERE r.owner_id=$1 ORDER BY r.sort_order,r.name", [user.id]);
    const environments = await this.db.query("SELECT id,name,is_production,updated_at FROM autosnap_api_environments WHERE owner_id=$1 ORDER BY name", [user.id]);
    const variables = await this.db.query<{ id: string; environment_id: string; var_key: string; sensitive: boolean; value_encrypted: string }>("SELECT v.id,v.environment_id,v.var_key,v.sensitive,v.value_encrypted FROM autosnap_api_environment_variables v JOIN autosnap_api_environments e ON e.id=v.environment_id WHERE e.owner_id=$1 ORDER BY v.var_key", [user.id]);
    const specifications = await this.db.query("SELECT s.id,s.name,s.version,s.format,s.source_name,s.byte_size,s.updated_at,(SELECT COUNT(*)::int FROM autosnap_api_spec_operations o WHERE o.specification_id=s.id) AS operations FROM autosnap_api_specifications s WHERE s.owner_id=$1 ORDER BY s.updated_at DESC", [user.id]);
    const workspaceUsers = await this.db.query<{ id: string; name: string; data: Record<string, unknown> }>("SELECT id,name,data FROM autosnap_records WHERE kind='api_workspace_user' ORDER BY name,updated_at DESC");
    return {
      collections, requests, specifications,
      workspaceUsers: workspaceUsers.map(item => ({
        id: item.id,
        name: item.name,
        username: text(item.data.username, 80),
        email: text(item.data.email, 160),
      })),
      environments: environments.map(item => ({
        ...item,
        variables: variables.filter(variable => variable.environment_id === item.id).map(variable => ({
          id: variable.id, key: variable.var_key, sensitive: variable.sensitive,
          value: variable.sensitive ? "" : decrypt(variable.value_encrypted),
        })),
      })),
    };
  }

  private async saveCollection(input: Input, user: Actor) {
    const name = text(input.name, 120);
    if (!name) throw workspaceError("Nama collection wajib diisi.");
    const description = text(input.description, 2000);
    const now = new Date().toISOString();
    const id = text(input.id, 80);
    if (id) {
      await this.owned("autosnap_api_collections", id, user);
      await this.db.query("UPDATE autosnap_api_collections SET name=$1,description=$2,updated_at=$3 WHERE id=$4 AND owner_id=$5", [name, description, now, id, user.id]);
      await writeAudit(this.db, user.id, "workspace_collection_update", "api_collection", id, { name });
      return { ok: true, id };
    }
    const created = randomUUID();
    const sort = await this.db.one<{ n: number }>("SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM autosnap_api_collections WHERE owner_id=$1", [user.id]);
    await this.db.query("INSERT INTO autosnap_api_collections (id,owner_id,name,description,sort_order,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [created, user.id, name, description, sort?.n ?? 1, now]);
    await writeAudit(this.db, user.id, "workspace_collection_create", "api_collection", created, { name });
    return { ok: true, id: created };
  }

  private async deleteCollection(input: Input, user: Actor) {
    const id = text(input.id, 80);
    await this.owned("autosnap_api_collections", id, user);
    await this.db.query("DELETE FROM autosnap_api_collections WHERE id=$1 AND owner_id=$2", [id, user.id]);
    await writeAudit(this.db, user.id, "workspace_collection_delete", "api_collection", id, {});
    return { ok: true };
  }

  private async saveRequest(input: Input, user: Actor) {
    const collectionId = text(input.collectionId, 80);
    await this.owned("autosnap_api_collections", collectionId, user);
    const name = text(input.name, 120);
    if (!name) throw workspaceError("Nama request wajib diisi.");
    const draft = normalizeDraft(input.draft);
    const specOperationId = text(input.specOperationId, 80) || null;
    if (specOperationId) {
      const operation = await this.db.one("SELECT o.id FROM autosnap_api_spec_operations o JOIN autosnap_api_specifications s ON s.id=o.specification_id WHERE o.id=$1 AND s.owner_id=$2", [specOperationId, user.id]);
      if (!operation) throw workspaceError("Operasi spesifikasi tidak ditemukan.", 404);
    }
    const now = new Date().toISOString();
    const id = text(input.id, 80);
    if (id) {
      const current = await this.db.one<{ collection_id: string }>("SELECT collection_id FROM autosnap_api_requests WHERE id=$1 AND owner_id=$2", [id, user.id]);
      if (!current) throw workspaceError("Request tidak ditemukan.", 404);
      await this.db.query("UPDATE autosnap_api_requests SET collection_id=$1,name=$2,description=$3,folder_path=$4,spec_operation_id=$5,draft=$6::jsonb,updated_at=$7 WHERE id=$8 AND owner_id=$9", [collectionId, name, text(input.description, 2000), text(input.folderPath, 500), specOperationId, JSON.stringify(draft), now, id, user.id]);
      await writeAudit(this.db, user.id, "workspace_request_update", "api_request", id, { name, method: draft.method });
      return { ok: true, id };
    }
    const created = randomUUID();
    const sort = await this.db.one<{ n: number }>("SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM autosnap_api_requests WHERE collection_id=$1", [collectionId]);
    await this.db.query("INSERT INTO autosnap_api_requests (id,collection_id,owner_id,name,description,folder_path,sort_order,spec_operation_id,draft,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$10)", [created, collectionId, user.id, name, text(input.description, 2000), text(input.folderPath, 500), sort?.n ?? 1, specOperationId, JSON.stringify(draft), now]);
    await writeAudit(this.db, user.id, "workspace_request_create", "api_request", created, { name, method: draft.method });
    return { ok: true, id: created };
  }

  private async duplicateRequest(input: Input, user: Actor) {
    const row = await this.db.one<{ collection_id: string; name: string; description: string; folder_path: string; spec_operation_id: string | null; draft: WorkspaceDraft }>("SELECT collection_id,name,description,folder_path,spec_operation_id,draft FROM autosnap_api_requests WHERE id=$1 AND owner_id=$2", [text(input.id, 80), user.id]);
    if (!row) throw workspaceError("Request tidak ditemukan.", 404);
    return this.saveRequest({ collectionId: row.collection_id, name: `${row.name} salinan`.slice(0, 120), description: row.description, folderPath: row.folder_path, specOperationId: row.spec_operation_id, draft: row.draft }, user);
  }

  private async reorderRequests(input: Input, user: Actor) {
    const collectionId = text(input.collectionId, 80);
    await this.owned("autosnap_api_collections", collectionId, user);
    const ids = Array.isArray(input.ids) ? input.ids.map(item => text(item, 80)).filter(Boolean) : [];
    if (ids.length > 200) throw workspaceError("Urutan request terlalu panjang.");
    const now = new Date().toISOString();
    await this.db.transaction(async query => {
      for (const [index, id] of ids.entries()) await query("UPDATE autosnap_api_requests SET sort_order=$1,updated_at=$2 WHERE id=$3 AND collection_id=$4 AND owner_id=$5", [index + 1, now, id, collectionId, user.id]);
    });
    return { ok: true };
  }

  private async deleteRequest(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const row = await this.db.one("SELECT id FROM autosnap_api_requests WHERE id=$1 AND owner_id=$2", [id, user.id]);
    if (!row) throw workspaceError("Request tidak ditemukan.", 404);
    await this.db.query("DELETE FROM autosnap_api_requests WHERE id=$1 AND owner_id=$2", [id, user.id]);
    await writeAudit(this.db, user.id, "workspace_request_delete", "api_request", id, {});
    return { ok: true };
  }

  private async saveEnvironment(input: Input, user: Actor) {
    const name = text(input.name, 120);
    if (!name) throw workspaceError("Nama environment wajib diisi.");
    const production = input.isProduction === true;
    if (production && !admin(user)) throw workspaceError("Hanya admin yang dapat menandai environment Production.", 403);
    const now = new Date().toISOString();
    const id = text(input.id, 80);
    if (id) {
      await this.owned("autosnap_api_environments", id, user);
      await this.db.query("UPDATE autosnap_api_environments SET name=$1,is_production=$2,updated_at=$3 WHERE id=$4 AND owner_id=$5", [name, production, now, id, user.id]);
      await writeAudit(this.db, user.id, "workspace_environment_update", "api_environment", id, { name, production });
      return { ok: true, id };
    }
    const created = randomUUID();
    await this.db.query("INSERT INTO autosnap_api_environments (id,owner_id,name,is_production,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$5)", [created, user.id, name, production, now]);
    await writeAudit(this.db, user.id, "workspace_environment_create", "api_environment", created, { name, production });
    return { ok: true, id: created };
  }

  private async deleteEnvironment(input: Input, user: Actor) {
    const id = text(input.id, 80);
    await this.owned("autosnap_api_environments", id, user);
    await this.db.query("DELETE FROM autosnap_api_environments WHERE id=$1 AND owner_id=$2", [id, user.id]);
    await writeAudit(this.db, user.id, "workspace_environment_delete", "api_environment", id, {});
    return { ok: true };
  }

  private async saveVariable(input: Input, user: Actor) {
    const environmentId = text(input.environmentId, 80);
    await this.owned("autosnap_api_environments", environmentId, user);
    const key = text(input.key, 80);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw workspaceError("Nama variable harus huruf, angka, atau garis bawah.");
    const sensitive = sensitiveVariable(key, input.sensitive === true);
    const now = new Date().toISOString();
    const existing = await this.db.one<{ id: string }>("SELECT id FROM autosnap_api_environment_variables WHERE environment_id=$1 AND var_key=$2", [environmentId, key]);
    const value = String(input.value ?? "");
    if (!value && existing) {
      await this.db.query("UPDATE autosnap_api_environment_variables SET sensitive=$1,updated_at=$2 WHERE id=$3", [sensitive, now, existing.id]);
      return { ok: true, id: existing.id };
    }
    if (!value) throw workspaceError("Nilai variable wajib diisi.");
    const stored = encrypt(value);
    if (existing) {
      await this.db.query("UPDATE autosnap_api_environment_variables SET value_encrypted=$1,sensitive=$2,updated_at=$3 WHERE id=$4", [stored, sensitive, now, existing.id]);
      await writeAudit(this.db, user.id, "workspace_variable_update", "api_environment", environmentId, { key, sensitive });
      return { ok: true, id: existing.id };
    }
    const id = randomUUID();
    await this.db.query("INSERT INTO autosnap_api_environment_variables (id,environment_id,var_key,value_encrypted,sensitive,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [id, environmentId, key, stored, sensitive, now]);
    await writeAudit(this.db, user.id, "workspace_variable_create", "api_environment", environmentId, { key, sensitive });
    return { ok: true, id };
  }

  private async deleteVariable(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const row = await this.db.one("SELECT v.id FROM autosnap_api_environment_variables v JOIN autosnap_api_environments e ON e.id=v.environment_id WHERE v.id=$1 AND e.owner_id=$2", [id, user.id]);
    if (!row) throw workspaceError("Variable tidak ditemukan.", 404);
    await this.db.query("DELETE FROM autosnap_api_environment_variables WHERE id=$1", [id]);
    return { ok: true };
  }

  private async importPostman(input: Input, user: Actor) {
    const imported = parsePostman(String(input.document ?? ""));
    const now = new Date().toISOString();
    if (imported.kind === "environment") {
      const environmentId = randomUUID();
      await this.db.transaction(async query => {
        await query("INSERT INTO autosnap_api_environments (id,owner_id,name,is_production,created_at,updated_at) VALUES ($1,$2,$3,FALSE,$4,$4)", [environmentId, user.id, imported.name, now]);
        for (const variable of imported.variables) {
          await query("INSERT INTO autosnap_api_environment_variables (id,environment_id,var_key,value_encrypted,sensitive,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [randomUUID(), environmentId, variable.key, encrypt(variable.value), variable.sensitive, now]);
        }
      });
      await writeAudit(this.db, user.id, "workspace_postman_environment_import", "api_environment", environmentId, { name: imported.name, variables: imported.variables.length });
      return { ok: true, kind: imported.kind, environmentId, variables: imported.variables.length, warnings: imported.warnings };
    }

    const collectionId = randomUUID();
    const environmentId = imported.variables.length ? randomUUID() : null;
    const collectionSort = await this.db.one<{ n: number }>("SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM autosnap_api_collections WHERE owner_id=$1", [user.id]);
    await this.db.transaction(async query => {
      await query("INSERT INTO autosnap_api_collections (id,owner_id,name,description,sort_order,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [collectionId, user.id, imported.name, imported.description, collectionSort?.n ?? 1, now]);
      for (const [index, request] of imported.requests.entries()) {
        await query("INSERT INTO autosnap_api_requests (id,collection_id,owner_id,name,description,folder_path,sort_order,spec_operation_id,draft,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8::jsonb,$9,$9)", [randomUUID(), collectionId, user.id, request.name, request.description, request.folderPath, index + 1, JSON.stringify(request.draft), now]);
      }
      if (environmentId) {
        await query("INSERT INTO autosnap_api_environments (id,owner_id,name,is_production,created_at,updated_at) VALUES ($1,$2,$3,FALSE,$4,$4)", [environmentId, user.id, `${imported.name} Variables`.slice(0, 120), now]);
        for (const variable of imported.variables) {
          await query("INSERT INTO autosnap_api_environment_variables (id,environment_id,var_key,value_encrypted,sensitive,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [randomUUID(), environmentId, variable.key, encrypt(variable.value), variable.sensitive, now]);
        }
      }
    });
    await writeAudit(this.db, user.id, "workspace_postman_collection_import", "api_collection", collectionId, { name: imported.name, requests: imported.requests.length, variables: imported.variables.length });
    return {
      ok: true,
      kind: imported.kind,
      collectionId,
      environmentId,
      requests: imported.requests.length,
      variables: imported.variables.length,
      folders: new Set(imported.requests.map(item => item.folderPath).filter(Boolean)).size,
      warnings: imported.warnings,
    };
  }

  private async importSpec(input: Input, user: Actor) {
    const format = text(input.format, 20);
    const now = new Date().toISOString();
    const id = randomUUID();
    if (format === "pdf") {
      const bytes = Buffer.from(text(input.dataBase64, 200000), "base64");
      if (bytes.length < 5 || bytes.subarray(0, 5).toString() !== "%PDF-") throw workspaceError("File bukan PDF.");
      if (bytes.length > 120000) throw workspaceError("PDF maksimal 120 KB. PDF tidak diurai menjadi endpoint.");
      const name = text(input.name, 120) || text(input.sourceName, 120) || "Dokumentasi PDF";
      await this.db.query("INSERT INTO autosnap_api_specifications (id,owner_id,name,version,format,source_name,document,pdf_data,byte_size,created_at,updated_at) VALUES ($1,$2,$3,$4,'pdf',$5,NULL,$6,$7,$8,$8)", [id, user.id, name, text(input.version, 40) || "1", text(input.sourceName, 180), bytes, bytes.length, now]);
      await writeAudit(this.db, user.id, "workspace_spec_import", "api_specification", id, { format: "pdf", name });
      return { ok: true, id, operations: 0 };
    }
    let name = text(input.name, 120);
    let version = text(input.version, 40);
    let operations: SpecOperation[] = [];
    if (format === "manual") {
      const manual = manualOperation(input);
      name = name || manual.name;
      version = version || manual.version;
      operations = [manual.operation];
    } else if (format === "openapi-json" || format === "openapi-yaml") {
      const parsed = parseOpenApi(String(input.document ?? ""), format === "openapi-json" ? "json" : "yaml");
      name = name || parsed.name;
      version = version || parsed.version;
      operations = parsed.operations;
    } else throw workspaceError("Format spesifikasi harus openapi-json, openapi-yaml, manual, atau pdf.");
    await this.db.transaction(async query => {
      await query("INSERT INTO autosnap_api_specifications (id,owner_id,name,version,format,source_name,document,pdf_data,byte_size,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,NULL,NULL,$8,$8)", [id, user.id, name, version || "1", format, text(input.sourceName, 180), JSON.stringify({ imported: true, operations: operations.length }), now]);
      for (const operation of operations) {
        await query("INSERT INTO autosnap_api_spec_operations (id,specification_id,method,path,summary,detail) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [randomUUID(), id, operation.method, operation.path, operation.summary, JSON.stringify(operation)]);
      }
    });
    await writeAudit(this.db, user.id, "workspace_spec_import", "api_specification", id, { format, name, operations: operations.length });
    return { ok: true, id, operations: operations.length };
  }

  private async specDetail(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const spec = await this.owned("autosnap_api_specifications", id, user);
    const operations = await this.db.query("SELECT id,method,path,summary,detail FROM autosnap_api_spec_operations WHERE specification_id=$1 ORDER BY path,method", [id]);
    return { specification: { id: spec.id, name: spec.name, version: spec.version, format: spec.format, sourceName: spec.source_name }, operations };
  }

  private async specPdf(input: Input, user: Actor) {
    const row = await this.db.one<{ name: string; pdf_data: Buffer | null }>("SELECT name,pdf_data FROM autosnap_api_specifications WHERE id=$1 AND owner_id=$2 AND format='pdf'", [text(input.id, 80), user.id]);
    if (!row?.pdf_data) throw workspaceError("PDF tidak ditemukan.", 404);
    const bytes = Buffer.from(row.pdf_data);
    return { name: row.name, contentType: "application/pdf", dataBase64: bytes.toString("base64") };
  }

  private async deleteSpec(input: Input, user: Actor) {
    const id = text(input.id, 80);
    await this.owned("autosnap_api_specifications", id, user);
    await this.db.query("DELETE FROM autosnap_api_specifications WHERE id=$1 AND owner_id=$2", [id, user.id]);
    await writeAudit(this.db, user.id, "workspace_spec_delete", "api_specification", id, {});
    return { ok: true };
  }

  private async variablesOf(environmentId: string, user: Actor) {
    const environment = await this.db.one<{ name: string; is_production: boolean }>("SELECT name,is_production FROM autosnap_api_environments WHERE id=$1 AND owner_id=$2", [environmentId, user.id]);
    if (!environment) throw workspaceError("Environment tidak ditemukan.", 404);
    if (environment.is_production && !admin(user)) throw workspaceError("Environment Production hanya dapat dipakai admin.", 403);
    const rows = await this.db.query<{ var_key: string; value_encrypted: string }>("SELECT var_key,value_encrypted FROM autosnap_api_environment_variables WHERE environment_id=$1", [environmentId]);
    const variables = new Map<string, string>();
    for (const row of rows) variables.set(row.var_key, decrypt(row.value_encrypted));
    return { environment, variables };
  }

  private async operationOf(id: string | null, user: Actor) {
    if (!id) return null;
    const row = await this.db.one<{ detail: SpecOperation }>("SELECT o.detail FROM autosnap_api_spec_operations o JOIN autosnap_api_specifications s ON s.id=o.specification_id WHERE o.id=$1 AND s.owner_id=$2", [id, user.id]);
    return row?.detail ?? null;
  }

  private async send(input: Input, user: Actor) {
    const workspaceUserId = text(input.workspaceUserId, 80);
    if (!workspaceUserId) throw workspaceError("Pilih User API Workspace sebelum mengirim request.");
    const workspaceUser = await this.db.one<{ id: string; name: string; data: Record<string, unknown> }>("SELECT id,name,data FROM autosnap_records WHERE id=$1 AND kind='api_workspace_user'", [workspaceUserId]);
    if (!workspaceUser) throw workspaceError("User API Workspace tidak ditemukan.", 400);
    const workspaceUserIdentifier = text(workspaceUser.data.username || workspaceUser.data.email, 160);
    const savedId = text(input.requestId, 80);
    let collectionId: string | null = null;
    let name = text(input.name, 120) || "Request";
    let specOperationId = text(input.specOperationId, 80) || null;
    let draft: WorkspaceDraft;
    if (savedId) {
      const saved = await this.db.one<{ collection_id: string; name: string; spec_operation_id: string | null; draft: unknown }>("SELECT collection_id,name,spec_operation_id,draft FROM autosnap_api_requests WHERE id=$1 AND owner_id=$2", [savedId, user.id]);
      if (!saved) throw workspaceError("Request tidak ditemukan.", 404);
      collectionId = saved.collection_id;
      name = text(input.name, 120) || saved.name;
      specOperationId = input.specOperationId === null ? null : text(input.specOperationId, 80) || saved.spec_operation_id;
      draft = normalizeDraft(input.draft ?? saved.draft);
    } else draft = normalizeDraft(input.draft);
    const environmentId = text(input.environmentId, 80);
    const loaded = environmentId ? await this.variablesOf(environmentId, user) : { environment: { name: "", is_production: false }, variables: new Map<string, string>() };
    const operation = await this.operationOf(specOperationId, user);
    let transportError: string | null = null;
    let httpStatus: number | null = null;
    let durationMs = 0;
    let responseBytes = 0;
    let bodyText = "";
    const responseHeaders: Record<string, string> = {};
    let endpoint = draft.url;
    let outboundBody: string | undefined;
    const started = Date.now();
    try {
      const url = buildRequestUrl(draft, loaded.variables);
      const issue = workspaceUrlIssue(url.toString());
      if (issue) throw workspaceError(issue);
      const resolved = await lookup(url.hostname, { all: true });
      for (const address of resolved) {
        const blocked = workspaceAddressIssue(address.address);
        if (blocked) throw workspaceError(blocked);
      }
      endpoint = publicEndpoint(url);
      const headers = buildRequestHeaders(draft, loaded.variables);
      outboundBody = buildRequestBody(draft, loaded.variables);
      applySignature(headers, draft, loaded.variables, outboundBody);
      const timeout = Math.min(20000, Math.max(1000, Number(input.timeoutMs ?? 15000) || 15000));
      const response = await this.http(url, { method: draft.method, headers, body: outboundBody, redirect: "manual", signal: AbortSignal.timeout(timeout) });
      durationMs = Date.now() - started;
      if (response.status >= 300 && response.status < 400) throw workspaceError(`Redirect HTTP ${response.status} ditolak. API Workspace tidak mengikuti lokasi lain.`);
      httpStatus = response.status;
      response.headers.forEach((value, key) => { responseHeaders[key] = value; });
      const bytes = Buffer.from(await response.arrayBuffer());
      responseBytes = bytes.length;
      bodyText = bytes.subarray(0, JSON_DOCUMENT_BYTES).toString("utf8");
      if (bytes.length > JSON_DOCUMENT_BYTES) bodyText += "\n… response dipotong karena melebihi 1 MB.";
    } catch (error) {
      durationMs = Date.now() - started;
      transportError = error instanceof Error && error.name === "TimeoutError" ? "Batas waktu request tercapai. Server tidak membalas." : error && typeof error === "object" && "error" in error ? String((error as { error: string }).error) : "Koneksi ke server gagal.";
      if (error && typeof error === "object" && "status" in error && (error as { status: number }).status === 400) throw error;
    }
    const checks: WorkspaceCheck[] = validateApiResponse({
      httpStatus, headers: responseHeaders, bodyText, durationMs,
      expectedHttpStatus: draft.expectedHttpStatus ?? operation?.expectedHttpStatus ?? null,
      expectedResponseCode: draft.expectedResponseCode ?? operation?.expectedResponseCode ?? null,
      responseSchema: operation?.responseSchema ?? null,
      requiredHeaders: operation?.requiredHeaders ?? [],
      requestSchema: operation ? operation.requestSchema ?? null : undefined,
      requestBodyText: draft.bodyMode === "json" ? outboundBody ?? "" : null,
      maxDurationMs: draft.maxDurationMs,
      transportError,
    });
    const outcome = validationOutcome(checks);
    const historyId = randomUUID();
    const storedHeaders = redactExchange(responseHeaders);
    const storedBody = redactExchange((() => { try { return JSON.parse(bodyText); } catch { return bodyText; } })());
    const storedRequest = redactExchange({ method: draft.method, url: endpoint, headerNames: draft.headers.filter(item => item.enabled).map(item => item.key), bodyMode: draft.bodyMode });
    const responseCode = businessCode(storedBody);
    const sharedStatus = transportError ? "AUTOMATION_ERROR" : outcome === "passed" ? "PASSED" : outcome === "failed" ? "FAILED" : "COMPLETED";
    const account = await this.db.one<{ name: string; username: string; role: string }>("SELECT name,username,role FROM autosnap_users WHERE id=$1", [user.id]);
    const createdAt = new Date().toISOString();
    const requestJson = {
      mode: "api_workspace",
      operator: { id: user.id, name: account?.name ?? "", username: account?.username ?? "", role: normalizeRole(account?.role ?? user.role) ?? "petugas" },
      context: { service: name, environment: loaded.environment.name, endpoint, method: draft.method, workspaceUser: workspaceUser.name, workspaceUserId: workspaceUser.id, validation: outcome, requestId: savedId || null },
      checks, request: storedRequest,
    };
    const responseJson = { headers: storedHeaders, body: storedBody, error: transportError ?? "" };
    await this.db.transaction(async query => {
      await query("INSERT INTO autosnap_runs (id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,scenario_id,mode,status,http_status,response_code,expected_code,duration_ms,request_json,response_json,notes,created_at) VALUES ($1,$2,'api-workspace',$3,'api-workspace',$4,$5,'api-workspace',NULL,'api_workspace',$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14)", [historyId, user.id, collectionId || "api-workspace", workspaceUser.id, savedId || "api-workspace", sharedStatus, httpStatus, responseCode, text(draft.expectedResponseCode, 40) || null, durationMs, JSON.stringify(requestJson), JSON.stringify(responseJson), `${draft.method} ${name}`.slice(0, 500), createdAt]);
      await query("INSERT INTO autosnap_api_request_history (id,owner_id,workspace_user_id,workspace_user_name,workspace_user_identifier,collection_id,request_id,run_id,api_name,method,endpoint,environment_name,http_status,duration_ms,response_bytes,validation_status,error_message,request_redacted,response_redacted,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$1,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19)", [historyId, user.id, workspaceUser.id, workspaceUser.name, workspaceUserIdentifier, collectionId, savedId || null, name, draft.method, endpoint.slice(0, 500), loaded.environment.name, httpStatus, durationMs, responseBytes, outcome, (transportError ?? "").slice(0, 500), JSON.stringify(storedRequest), JSON.stringify(responseJson), createdAt]);
      for (const check of checks) await query("INSERT INTO autosnap_api_test_results (id,history_id,name,status,detail) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), historyId, check.name, check.status, check.detail.slice(0, 2000)]);
    });
    await writeAudit(this.db, user.id, "workspace_send", "api_request", savedId || historyId, { method: draft.method, endpoint, httpStatus, outcome, workspaceUserId: workspaceUser.id, workspaceUserName: workspaceUser.name });
    return {
      ok: transportError == null, historyId, httpStatus, durationMs, responseBytes,
      statusText: transportError ?? `HTTP ${httpStatus}`,
      headers: storedHeaders, body: bodyText, checks, validation: outcome, endpoint,
    };
  }

  private async history(input: Input, user: Actor) {
    const filters = ["TRUE"];
    const params: unknown[] = [];
    if (!viewAll(user) || text(input.scope, 10) !== "all") { params.push(user.id); filters.push(`h.owner_id=$${params.length}`); }
    else if (text(input.userId, 80)) { params.push(text(input.userId, 80)); filters.push(`h.owner_id=$${params.length}`); }
    if (text(input.workspaceUserId, 80)) { params.push(text(input.workspaceUserId, 80)); filters.push(`h.workspace_user_id=$${params.length}`); }
    if (text(input.endpoint, 200)) { params.push(`%${text(input.endpoint, 200)}%`); filters.push(`h.endpoint ILIKE $${params.length}`); }
    if (text(input.status, 40)) { params.push(text(input.status, 40).toLowerCase()); filters.push(`(LOWER(h.validation_status)=$${params.length} OR h.http_status::text=$${params.length})`); }
    if (text(input.search, 120)) {
      params.push(`%${text(input.search, 120)}%`);
      filters.push(`(h.api_name ILIKE $${params.length} OR h.endpoint ILIKE $${params.length} OR h.environment_name ILIKE $${params.length} OR h.workspace_user_name ILIKE $${params.length} OR h.workspace_user_identifier ILIKE $${params.length})`);
    }
    if (text(input.from, 40)) { params.push(text(input.from, 40)); filters.push(`h.created_at>=$${params.length}`); }
    if (text(input.to, 40)) {
      const rawTo = text(input.to, 40);
      const inclusiveTo = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? `${rawTo}T23:59:59.999Z` : rawTo;
      params.push(inclusiveTo); filters.push(`h.created_at<=$${params.length}`);
    }
    const totalRow = await this.db.one<{ n: string }>(`SELECT COUNT(*)::text AS n FROM autosnap_api_request_history h WHERE ${filters.join(" AND ")}`, params);
    const limit = Math.min(50, Math.max(10, Number(input.limit) || 20));
    const offset = Math.max(0, Number(input.offset) || 0);
    if (!Number.isInteger(limit) || !Number.isInteger(offset) || offset > 1_000_000) throw workspaceError("Parameter halaman history tidak valid.");
    params.push(limit, offset);
    const rows = await this.db.query(`SELECT h.id,h.owner_id,h.workspace_user_id,h.workspace_user_name,h.workspace_user_identifier,h.collection_id,h.request_id,h.api_name,h.method,h.endpoint,h.environment_name,h.http_status,h.duration_ms,h.response_bytes,h.validation_status,h.error_message,h.created_at,u.name AS operator_name,u.username AS operator_username FROM autosnap_api_request_history h LEFT JOIN autosnap_users u ON u.id=h.owner_id WHERE ${filters.join(" AND ")} ORDER BY h.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    return { history: rows, total: Number(totalRow?.n ?? 0), offset, limit };
  }

  private async historyDetail(input: Input, user: Actor) {
    const id = text(input.id, 80);
    const row = await this.db.one<Record<string, unknown> & { owner_id: string }>("SELECT id,owner_id,workspace_user_id,workspace_user_name,workspace_user_identifier,api_name,method,endpoint,environment_name,http_status,duration_ms,response_bytes,validation_status,error_message,request_redacted,response_redacted,created_at FROM autosnap_api_request_history WHERE id=$1", [id]);
    if (!row || (row.owner_id !== user.id && !viewAll(user))) throw workspaceError("History tidak ditemukan.", 404);
    const checks = await this.db.query("SELECT name,status,detail FROM autosnap_api_test_results WHERE history_id=$1 ORDER BY name", [id]);
    return { history: row, checks };
  }
}
