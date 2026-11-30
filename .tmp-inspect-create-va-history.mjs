import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DatabaseService } = require("./backend/dist/database.service.js");
const db = new DatabaseService();
await db.onModuleInit();
try {
  const rows = await db.query(
    `SELECT r.id,r.status,r.http_status,r.response_code,r.duration_ms,r.request_json,r.response_json,r.created_at,
            s.endpoint,s.config
       FROM autosnap_runs r
       LEFT JOIN autosnap_api_services s ON s.id=r.service_id
      WHERE r.mode='api_workspace'
        AND (LOWER(COALESCE(r.request_json->'context'->>'service','')) LIKE $1 OR LOWER(COALESCE(s.name,'')) LIKE $1)
      ORDER BY r.created_at DESC
      LIMIT 1`,
    ["%create%va%"],
  );
  const safe = rows.map(row => {
    const request = typeof row.request_json === "string" ? JSON.parse(row.request_json) : row.request_json;
    const response = typeof row.response_json === "string" ? JSON.parse(row.response_json) : row.response_json;
    const config = typeof row.config === "string" ? JSON.parse(row.config) : row.config;
    const endpoint = row.endpoint ?? request?.context?.endpoint ?? "";
    let pathname = "";
    try { pathname = new URL(endpoint).pathname; } catch {}
    return {
      id: row.id,
      createdAt: row.created_at,
      status: row.status,
      httpStatus: row.http_status,
      responseCode: row.response_code,
      durationMs: row.duration_ms,
      endpoint,
      pathnameUsedByAutoSNAPSignature: pathname,
      responseBody: response?.body ?? null,
      responseTransport: response?.transport ?? null,
      checks: request?.checks ?? [],
      diagnostics: request?.request?.diagnostics ?? null,
      authType: config?.auth?.type ?? null,
      bearerConfigured: Boolean(config?.auth?.tokenSealed),
      scripts: (config?.scripts ?? []).map(script => ({ fn: script.fn, header: script.header, timestampOffsetSeconds: script.fn === "timestamp" ? script.payload : null, credentialConfigured: Boolean(script.sealed) })),
      configuredHeaders: (config?.headers ?? []).map(header => ({ name: header.name, required: header.required, editable: header.editable, sensitive: header.sensitive, valueConfigured: header.sensitive ? Boolean(header.sealed) : Boolean(header.value) })),
      requestHeaderNames: request?.request?.headerNames ?? [],
      bodyMode: request?.request?.bodyMode ?? null,
    };
  });
  console.log(JSON.stringify(safe, null, 2));
} finally {
  await db.onModuleDestroy();
}
