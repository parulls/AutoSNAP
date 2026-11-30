import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.env.AUTOSNAP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const core = require(join(root, "backend", "dist", "api-workspace-core.js"));
const { parsePostman } = require(join(root, "backend", "dist", "postman-import.js"));
const { ApiWorkspace } = require(join(root, "backend", "dist", "api-workspace.js"));
const { DatabaseService } = require(join(root, "backend", "dist", "database.service.js"));
const { can } = require(join(root, "backend", "dist", "privileges.js"));
const { readHistory } = require(join(root, "backend", "dist", "history.js"));

const openapi = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Balance", version: "1.0" },
  paths: {
    "/balance": {
      post: {
        summary: "Inquiry",
        parameters: [{ name: "partnerId", in: "header", required: true, schema: { type: "string" } }],
        responses: { "200": { content: { "application/json": { schema: { type: "object", required: ["responseCode"], properties: { responseCode: { type: "string" }, balance: { type: "object" } } } } } } },
      },
    },
  },
});

test("OpenAPI JSON and YAML expose method, path, and response schema", () => {
  const json = core.parseOpenApi(openapi, "json");
  assert.equal(json.operations[0].method, "POST");
  assert.equal(json.operations[0].path, "/balance");
  assert.equal(json.operations[0].responseSchema.required[0], "responseCode");
  const yaml = core.parseOpenApi("openapi: 3.0.3\ninfo:\n  title: Balance\n  version: '1'\npaths:\n  /balance:\n    get:\n      summary: Read\n", "yaml");
  assert.equal(yaml.operations[0].method, "GET");
  assert.equal(yaml.operations[0].path, "/balance");
});

test("HTTP 200 with a non-success responseCode fails the business check", () => {
  const checks = core.validateApiResponse({
    httpStatus: 200, headers: {}, bodyText: JSON.stringify({ responseCode: "4000000", responseMessage: "Failed" }),
    durationMs: 20, expectedHttpStatus: 200, expectedResponseCode: null, responseSchema: null, requiredHeaders: [], maxDurationMs: null, transportError: null,
  });
  const business = checks.find(item => item.name === "Response code bisnis");
  assert.equal(business.status, "failed");
  assert.match(business.detail, /tidak berarti transaksi berhasil/);
  const schema = core.validateApiResponse({
    httpStatus: 200, headers: {}, bodyText: JSON.stringify({ responseCode: "2000000" }),
    durationMs: 12, expectedHttpStatus: 200, expectedResponseCode: "2000000",
    responseSchema: { type: "object", required: ["responseCode"], properties: { responseCode: { type: "string" } } },
    requiredHeaders: [], maxDurationMs: 1000, transportError: null,
  });
  assert.equal(core.validationOutcome(schema), "passed");
  const requestSchema = core.validateApiResponse({
    httpStatus: 200, headers: {}, bodyText: "{}", durationMs: 1,
    expectedHttpStatus: null, expectedResponseCode: null, responseSchema: null,
    requestSchema: { type: "object", required: ["accountNo"], properties: { accountNo: { type: "string" } } },
    requestBodyText: "{}", requiredHeaders: [], maxDurationMs: null, transportError: null,
  });
  assert.equal(requestSchema.find(item => item.name === "Request schema").status, "failed");
});

test("host checks block metadata, private networks, and userinfo, and allow public HTTPS when no allowlist is set", () => {
  assert.match(core.workspaceUrlIssue("https://169.254.169.254/latest", []), /metadata/);
  assert.match(core.workspaceUrlIssue("http://169.254.169.254/latest", []), /HTTPS|metadata/);
  assert.equal(core.workspaceUrlIssue("https://evil.example/v1", []), null);
  assert.match(core.workspaceUrlIssue("https://evil.example/v1", ["sandbox.example"]), /diizinkan/);
  assert.equal(core.workspaceUrlIssue("https://sandbox.example/v1", ["https://sandbox.example/api"]), null);
  assert.equal(core.workspaceUrlIssue("https://api.sandbox.example/v1", ["*.sandbox.example"]), null);
  assert.match(core.workspaceUrlIssue("https://10.1.2.3/v1", []), /privat/);
  assert.match(core.workspaceUrlIssue("http://evil.example/v1", []), /HTTPS|localhost/);
  assert.match(core.workspaceUrlIssue("http://user:pass@127.0.0.1/secret", []), /password/);
  assert.equal(core.workspaceUrlIssue("http://127.0.0.1:9/balance", []), null);
  assert.match(core.workspaceAddressIssue("10.1.2.3"), /privat/);
  assert.match(core.workspaceAddressIssue("169.254.1.1"), /metadata/);
});

test("variables substitute and manual bearer tokens are accepted", () => {
  const vars = new Map([["BASE_URL", "http://127.0.0.1:9"]]);
  assert.equal(core.applyVariables("{{BASE_URL}}/balance", vars), "http://127.0.0.1:9/balance");
  assert.match(core.applyVariables("{{TIMESTAMP}}", vars), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  assert.throws(() => core.applyVariables("{{MISSING}}", vars), error => String(error.error).includes("MISSING"));
  const stamped = core.buildRequestHeaders(core.normalizeDraft({ method: "POST", url: "http://127.0.0.1/a", headers: [{ key: "X-TIMESTAMP", value: "salah", enabled: true }] }), vars);
  assert.match(stamped.get("x-timestamp"), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  const kept = core.buildRequestHeaders(core.normalizeDraft({ method: "POST", url: "http://127.0.0.1/a", headers: [{ key: "X-TIMESTAMP", value: "2026-11-30T11:54:00+07:00", enabled: true }] }), vars);
  assert.equal(kept.get("x-timestamp"), "2026-11-30T11:54:00+07:00");
  const manual = core.normalizeDraft({ method: "GET", url: "http://127.0.0.1/a", auth: { type: "bearer", token: "raw-token" } });
  assert.equal(manual.auth.type, "bearer");
  assert.equal(manual.auth.token, "raw-token");
  const legacy = core.normalizeDraft({ method: "GET", url: "http://127.0.0.1/a", auth: { type: "oauth2", token: "legacy" } });
  assert.equal(legacy.auth.type, "bearer");
  const signed = core.normalizeDraft({ method: "POST", url: "http://127.0.0.1/a", bodyMode: "raw", body: "hello", signature: { algorithm: "hmac-sha256", header: "X-SIGNATURE", secret: "sekret", payload: "" } });
  const headers = new Headers();
  core.applySignature(headers, signed, new Map(), "hello");
  assert.equal(headers.get("x-signature"), "JN4yR6pBkGkx9Z3YSc4r9mBDwhlV2fRybBmO4wBsX0c=");
});

test("Postman v2.1 import preserves folders, auth, query, body, and variables", () => {
  const imported = parsePostman(JSON.stringify({
    info: { name: "SNAP Balance", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: "Balance APIs" },
    auth: { type: "bearer", bearer: [{ key: "token", value: "{{ACCESS_TOKEN}}" }] },
    variable: [{ key: "BASE_URL", value: "https://sandbox.example.test" }, { key: "CLIENT_SECRET", value: "secret", type: "secret" }],
    item: [{ name: "Balance", item: [{
      name: "Inquiry",
      request: {
        method: "POST",
        url: { raw: "{{BASE_URL}}/balance?channel=web", query: [{ key: "channel", value: "web" }] },
        header: [{ key: "Content-Type", value: "application/json" }],
        body: { mode: "raw", raw: "{\"accountNo\":\"123\"}", options: { raw: { language: "json" } } },
      },
    }] }],
  }));
  assert.equal(imported.kind, "collection");
  assert.equal(imported.requests[0].folderPath, "Balance");
  assert.equal(imported.requests[0].draft.auth.type, "bearer");
  assert.equal(imported.requests[0].draft.params[0].key, "channel");
  assert.equal(imported.requests[0].draft.bodyMode, "json");
  assert.equal(imported.variables.find(item => item.key === "CLIENT_SECRET").sensitive, true);
});

test("Postman collection import is transactional and available in workspace state", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://api-workspace-postman";
  const db = new DatabaseService();
  await db.onModuleInit();
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["postman-owner", "postman@example.test", "postman-owner", "Postman Owner", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    const owner = { id: "postman-owner", role: "petugas", privileges: ["api_workspace"] };
    const workspace = new ApiWorkspace(db);
    const result = await workspace.run("workspaceImportPostman", { document: JSON.stringify({
      info: { name: "Imported API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      variable: [{ key: "BASE_URL", value: "http://127.0.0.1:9" }],
      item: [{ name: "Accounts", item: [{ name: "Read", request: { method: "GET", url: "{{BASE_URL}}/accounts" } }] }],
    }) }, owner);
    assert.equal(result.requests, 1);
    assert.equal(result.variables, 1);
    const state = await workspace.run("workspaceState", {}, owner);
    assert.equal(state.collections[0].name, "Imported API");
    assert.equal(state.requests[0].folder_path, "Accounts");
    assert.equal(state.environments[0].variables[0].value, "http://127.0.0.1:9");
  } finally { await db.onModuleDestroy(); }
});

test("petugas without the module cannot open it, and admin can", () => {
  assert.equal(can({ role: "petugas", privileges: ["dashboard", "dev_site", "client_simulator"] }, "api_workspace"), false);
  assert.equal(can({ role: "petugas", privileges: ["api_workspace"] }, "api_workspace"), true);
  assert.equal(can({ role: "admin", privileges: [] }, "api_workspace"), true);
});

test("collections stay with their owner, secrets stay hidden, and send stores the real redacted exchange", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://api-workspace";
  delete process.env.AUTOSNAP_WORKSPACE_ALLOWED_HOSTS;
  delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;
  const db = new DatabaseService();
  await db.onModuleInit();
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["owner-a", "a@example.test", "owner-a", "Owner A", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["owner-b", "b@example.test", "owner-b", "Owner B", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_records (id,kind,name,parent_id,partner_id,data,created_at,updated_at) VALUES ($1,'api_workspace_user',$2,NULL,NULL,$3::jsonb,$4,$4)", ["workspace-user-a", "QA Integrasi", JSON.stringify({ username: "qa.integrasi", email: "qa@example.test", team: "QA", active: true }), now]);
    const owner = { id: "owner-a", role: "petugas", privileges: ["api_workspace"] };
    const other = { id: "owner-b", role: "petugas", privileges: ["api_workspace"] };
    const http = async (url, init) => {
      const target = String(url);
      if (target.endsWith("/slow")) { const error = new Error("timed out"); error.name = "TimeoutError"; throw error; }
      if (target.endsWith("/invalid")) return new Response(JSON.stringify({ responseCode: "4000000" }), { status: 200, headers: { "content-type": "application/json" } });
      assert.equal(target, "http://127.0.0.1:9/balance?q=1");
      assert.equal(init.headers.get("authorization"), "Bearer live-token");
      return new Response(JSON.stringify({ responseCode: "2000000", accessToken: "live-token" }), { status: 200, headers: { "content-type": "application/json", authorization: "Bearer live-token" } });
    };
    const workspace = new ApiWorkspace(db, http);
    const collection = await workspace.run("workspaceSaveCollection", { name: "Balance Inquiry", description: "Saldo" }, owner);
    const environment = await workspace.run("workspaceSaveEnvironment", { name: "SIT", isProduction: false }, owner);
    await workspace.run("workspaceSaveVariable", { environmentId: environment.id, key: "ACCESS_TOKEN", value: "live-token", sensitive: true }, owner);
    await assert.rejects(() => workspace.run("workspaceSaveEnvironment", { name: "Production", isProduction: true }, owner), (error) => error.status === 403);
    const state = await workspace.run("workspaceState", {}, owner);
    assert.equal(state.collections.length, 1);
    assert.equal(state.workspaceUsers[0].username, "qa.integrasi");
    assert.equal(state.environments[0].variables[0].value, "");
    assert.equal(state.environments[0].variables[0].sensitive, true);
    await assert.rejects(() => workspace.run("workspaceSend", { name: "Tanpa user", draft: { method: "GET", url: "http://127.0.0.1:9/balance" } }, owner), error => error.status === 400 && /Pilih User API Workspace/.test(error.error));
    const sent = await workspace.run("workspaceSend", {
      workspaceUserId: "workspace-user-a",
      name: "Inquiry", environmentId: environment.id, draft: {
        method: "GET", url: "http://127.0.0.1:9/balance", params: [{ key: "q", value: "1", enabled: true }],
        auth: { type: "bearer", token: "{{ACCESS_TOKEN}}" }, expectedHttpStatus: 200, expectedResponseCode: "2000000",
      },
    }, owner);
    assert.equal(sent.httpStatus, 200);
    assert.match(sent.body, /2000000/);
    assert.equal(sent.validation, "passed");
    assert.doesNotMatch(JSON.stringify(sent.headers), /live-token/);
    const history = await workspace.run("workspaceHistory", {}, owner);
    assert.equal(history.history.length, 1);
    assert.equal(history.history[0].endpoint, "http://127.0.0.1:9/balance");
    assert.equal(history.history[0].workspace_user_name, "QA Integrasi");
    assert.equal(history.history[0].workspace_user_identifier, "qa.integrasi");
    assert.equal(history.total, 1);
    const detail = await workspace.run("workspaceHistoryDetail", { id: sent.historyId }, owner);
    assert.doesNotMatch(JSON.stringify(detail), /live-token/);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const viewer = { id: "owner-a", role: "petugas", privileges: ["api_workspace"] };
    const shared = await readHistory(db, viewer, { from: today, to: today, mode: "api_workspace" });
    assert.equal(shared.runs.length, 1);
    assert.equal(shared.runs[0].id, sent.historyId);
    assert.equal(shared.runs[0].mode, "api_workspace");
    assert.equal(shared.runs[0].status, "PASSED");
    assert.equal(shared.runs[0].http_status, 200);
    assert.equal(shared.summary.workspace, 1);
    assert.equal(shared.summary.dev, 0);
    assert.doesNotMatch(JSON.stringify(shared.runs[0].request_json), /live-token/);
    assert.doesNotMatch(JSON.stringify(shared.runs[0].response_json), /live-token/);
    const devOnly = await readHistory(db, viewer, { from: today, to: today, mode: "dev_site" });
    assert.equal(devOnly.runs.length, 0);
    const hiddenRun = await readHistory(db, { id: "owner-b", role: "petugas", privileges: ["api_workspace"] }, { from: today, to: today, mode: "api_workspace" });
    assert.equal(hiddenRun.runs.length, 0);
    const timedOut = await workspace.run("workspaceSend", { workspaceUserId: "workspace-user-a", name: "Lambat", draft: { method: "GET", url: "http://127.0.0.1:9/slow", auth: { type: "bearer", token: "live-token" } } }, owner);
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.validation, "failed");
    assert.match(timedOut.statusText, /Batas waktu/);
    const invalid = await workspace.run("workspaceSend", { workspaceUserId: "workspace-user-a", name: "Kode bisnis", draft: { method: "GET", url: "http://127.0.0.1:9/invalid", expectedResponseCode: "2000000" } }, owner);
    assert.equal(invalid.httpStatus, 200);
    assert.equal(invalid.validation, "failed");
    const after = await readHistory(db, viewer, { from: today, to: today, mode: "api_workspace" });
    assert.equal(after.runs.length, 3);
    assert.equal(after.runs.find(run => run.notes.startsWith("GET Lambat")).status, "AUTOMATION_ERROR");
    assert.equal(after.runs.find(run => run.notes.startsWith("GET Kode bisnis")).status, "FAILED");
    assert.doesNotMatch(JSON.stringify(after.runs), /live-token/);
    await db.query("DELETE FROM autosnap_records WHERE id=$1", ["workspace-user-a"]);
    const retained = await workspace.run("workspaceHistoryDetail", { id: sent.historyId }, owner);
    assert.equal(retained.history.workspace_user_id, null);
    assert.equal(retained.history.workspace_user_name, "QA Integrasi", "history keeps the selected user snapshot after master data is removed");
    await assert.rejects(() => workspace.run("workspaceDeleteCollection", { id: collection.id }, other), (error) => error.status === 404);
    const foreign = await workspace.run("workspaceState", {}, other);
    assert.equal(foreign.collections.length, 0);
    const hidden = await workspace.run("workspaceHistory", { scope: "all" }, other);
    assert.equal(hidden.history.length, 0);
  } finally { await db.onModuleDestroy(); }
});
