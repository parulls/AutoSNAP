import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.env.AUTOSNAP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
delete process.env.AUTOSNAP_WORKSPACE_ALLOWED_HOSTS;
delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;

const service = require(join(root, "backend", "dist", "api-service.js"));
const { serviceDraftsFromPostman } = require(join(root, "backend", "dist", "api-service-import.js"));
const { ApiWorkspace } = require(join(root, "backend", "dist", "api-workspace.js"));
const { DatabaseService } = require(join(root, "backend", "dist", "database.service.js"));
const { encrypt } = require(join(root, "backend", "dist", "security.js"));
const { classifyApiTransportError } = require(join(root, "backend", "dist", "api-transport-error.js"));

const crypto = { encrypt, decrypt: (value) => value };

test("transport errors keep the actionable Node cause without exposing request data", () => {
  const timeout = new TypeError("fetch failed", { cause: Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" }) });
  assert.deepEqual(classifyApiTransportError(timeout), {
    kind: "connect_timeout",
    code: "UND_ERR_CONNECT_TIMEOUT",
    title: "Koneksi ke server timeout",
    message: "Server tujuan tidak menyelesaikan koneksi TCP/TLS, sehingga request belum menerima respons HTTP.",
    action: "Cocokkan public egress IP backend dengan allowlist dan pastikan port tujuan dapat dijangkau.",
  });
  assert.equal(classifyApiTransportError(Object.assign(new Error("certificate failed"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" })).kind, "tls");
  assert.equal(classifyApiTransportError(Object.assign(new Error("lookup failed"), { code: "ENOTFOUND" })).kind, "dns");
});

test("managed request keeps the admin endpoint, blocks read-only overrides, and fills timestamp", () => {
  const draft = service.normalizeServiceDraft({
    code: "balance",
    name: "Balance Inquiry",
    method: "POST",
    endpoint: "http://127.0.0.1:9/balance/{accountNo}",
    config: {
      headers: [{ name: "X-PARTNER-ID", value: "partner-fixed", required: true, editable: false }],
      parameters: [{ name: "accountNo", in: "path", dataType: "string", required: true, editable: true }],
      body: { mode: "json", template: "{\"accountNo\":\"1\",\"channel\":\"web\"}", editable: true, requiredFields: ["accountNo"], readOnlyFields: ["channel"] },
      scripts: [{ fn: "timestamp", header: "X-TIMESTAMP" }],
      response: { expectedHttpStatus: 200, expectedResponseCode: "2000000" },
    },
  });
  const sealed = service.sealServiceConfig(draft.config, { config: {} }, crypto);
  const built = service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headers: { "X-PARTNER-ID": "attacker", "Host": "evil.example" },
    params: { accountNo: "123" },
    body: "{\"accountNo\":\"123\",\"channel\":\"changed\"}",
  }, crypto);
  assert.equal(built.url.origin, "http://127.0.0.1:9");
  assert.equal(built.url.pathname, "/balance/123");
  assert.equal(built.headers.get("x-partner-id"), "partner-fixed");
  assert.equal(built.headers.get("host"), null);
  assert.match(built.headers.get("x-timestamp"), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  assert.equal(JSON.parse(built.body).channel, "web");
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, sealed, { params: {} }, crypto), (error) => /accountNo/.test(error.error));
});

test("service spec keeps a validated response-code catalog and exposes non-secret schema", () => {
  const draft = service.normalizeServiceDraft({
    code: "balance-spec",
    name: "Balance Spec",
    method: "POST",
    endpoint: "https://bank.example/v1.0/balance",
    config: {
      response: {
        expectedHttpStatus: 200,
        expectedResponseCode: "2001100",
        requiredFields: ["responseCode", "responseMessage"],
        schema: { type: "object", required: ["responseCode"], properties: { responseCode: { type: "string", example: "2001100" } } },
        responseCodes: [{ httpStatus: 200, code: "2001100", message: "Successful", description: "Request diproses." }],
      },
    },
  });
  assert.deepEqual(draft.config.response.responseCodes, [{ httpStatus: 200, code: "2001100", message: "Successful", description: "Request diproses." }]);
  const userView = service.userServiceView(draft.config);
  assert.match(userView.response.schema, /responseCode/);
  assert.equal(userView.response.responseCodes[0].code, "2001100");
  assert.throws(() => service.normalizeServiceDraft({
    code: "invalid-spec", name: "Invalid Spec", method: "GET", endpoint: "https://bank.example/v1.0/test",
    config: { response: { responseCodes: [{ httpStatus: 700, code: "", message: "" }] } },
  }), error => /HTTP status response code/.test(error.error));
});

test("nested body paths stay Admin-managed and are validated", () => {
  const draft = service.normalizeServiceDraft({
    code: "create-va", name: "Create VA", method: "POST", endpoint: "http://127.0.0.1:9/create",
    config: { body: { mode: "json", template: JSON.stringify({ partnerServiceId: "9296", additionalInfo: { clientid: "51", nik: "123" } }), editable: true, requiredFields: ["additionalInfo.nik"], readOnlyFields: ["partnerServiceId", "additionalInfo.clientid"] } },
  });
  const built = service.buildManagedRequest(draft.endpoint, draft.method, draft.config, { body: JSON.stringify({ partnerServiceId: "attacker", additionalInfo: { clientid: "attacker", nik: "999" } }) }, crypto);
  assert.deepEqual(JSON.parse(built.body), { partnerServiceId: "9296", additionalInfo: { clientid: "51", nik: "999" } });
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, draft.config, { body: JSON.stringify({ additionalInfo: { nik: "" } }) }, crypto), error => /additionalInfo\.nik/.test(error.error));
});

test("Postman SNAP Create VA becomes one self-contained inactive service", () => {
  const collection = {
    info: { name: "SNAP Test", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    event: [{ listen: "prerequest", script: { exec: ["const xTimestamp = momentJs(dateNow).add(2, 'minutes')"] } }],
    variable: [
      { key: "base_url", value: "https://bank.example/snap/" }, { key: "clientId", value: "client-1" }, { key: "deviceId", value: "device-1" },
      { key: "channelId", value: "0001" }, { key: "prefixVa", value: "9296" }, { key: "clientIdGov", value: "51" },
      { key: "prefixReal", value: "9296" }, { key: "clientSecret", value: "secret-value", type: "secret" }, { key: "b2bToken", value: "", type: "secret" },
      { key: "externalId", value: "" },
    ],
    item: [{ name: "Create VA", event: [{ listen: "prerequest", script: { exec: [
      "const endPointUrl = '/api/v1.0.0/transfer-va/create-vagov'",
      "requestBody.partnerServiceId = prefixVa;",
      "requestBody.additionalInfo.clientid = clientIdGov;",
      "requestBody.additionalInfo.prefix_real = prefixReal;",
      "getXSignatureService()",
    ] } }], request: {
      method: "POST", url: "{{base_url}}{{endPointUrl}}",
      header: [
        { key: "X-TIMESTAMP", value: "{{xTimestamp}}" }, { key: "X-PARTNER-ID", value: "{{clientId}}" }, { key: "X-DEVICE-ID", value: "{{deviceId}}" },
        { key: "X-SIGNATURE", value: "{{xSignatureService}}" }, { key: "CHANNEL-ID", value: "{{channelId}}" }, { key: "X-EXTERNAL-ID", value: "{{externalId}}" },
        { key: "Authorization", value: "Bearer {{b2bToken}}" },
      ],
      body: { mode: "raw", raw: JSON.stringify({ partnerServiceId: "replaced_in_prescript", virtualAccountName: "Example", additionalInfo: { clientid: "replaced_in_prescript", prefix_real: "replaced_in_prescript", nik: "123" } }), options: { raw: { language: "json" } } },
    } }],
  };
  const result = serviceDraftsFromPostman(JSON.stringify(collection));
  assert.equal(result.drafts.length, 1);
  const draft = result.drafts[0];
  assert.equal(draft.endpoint, "https://bank.example/snap/api/v1.0.0/transfer-va/create-vagov");
  assert.equal(draft.active, false, "missing bearer token keeps imported service inactive");
  assert.deepEqual(draft.config.body.readOnlyFields, ["partnerServiceId", "additionalInfo.clientid", "additionalInfo.prefix_real"]);
  assert.deepEqual(draft.config.scripts.map(item => item.fn), ["timestamp", "external_id", "snap_service"]);
  assert.equal(draft.config.scripts[0].payload, "120");
  assert.equal(draft.config.scripts[2].secret, "secret-value");
});

test("assigned services stay visible for documentation while execution remains default deny", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://api-services";
  const db = new DatabaseService();
  await db.onModuleInit();
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["admin-user", "admin@example.test", "admin-user", "Admin", "salt", "hash", JSON.stringify(["master_data", "user_management", "api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["user-a", "a@example.test", "user-a", "User A", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["user-b", "b@example.test", "user-b", "User B", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["user-c", "c@example.test", "user-c", "User C", "salt", "hash", JSON.stringify(["dashboard"]), now]);
    const admin = { id: "admin-user", role: "petugas", privileges: ["master_data", "user_management", "api_workspace"] };
    const userA = { id: "user-a", role: "petugas", privileges: ["api_workspace"] };
    const userB = { id: "user-b", role: "petugas", privileges: ["api_workspace"] };
    const http = async (url, init) => {
      if (String(url).endsWith("/slow")) { const error = new Error("timed out"); error.name = "TimeoutError"; throw error; }
      assert.equal(init.headers.get("authorization"), "Bearer secret-token");
      return new Response(JSON.stringify({ responseCode: "2000000", responseMessage: "OK" }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const workspace = new ApiWorkspace(db, http);
    const saved = await workspace.run("workspaceAdminSave", {
      code: "balance", name: "Balance Inquiry", category: "Account", method: "GET", endpoint: "http://127.0.0.1:9/balance", active: true,
      config: { headers: [{ name: "Authorization", value: "Bearer secret-token", sensitive: true, required: true }], response: { expectedHttpStatus: 200, expectedResponseCode: "2000000", requiredFields: ["responseCode"] } },
    }, admin);
    const listed = await workspace.run("workspaceAdminList", {}, admin);
    assert.equal(listed.services[0].config.headers[0].value, "");
    assert.equal(listed.services[0].config.headers[0].configured, true);
    assert.doesNotMatch(JSON.stringify(listed), /secret-token/);
    const empty = await workspace.run("workspaceCatalog", {}, userA);
    assert.equal(empty.services.length, 0);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => error.status === 403);
    const { replaceServiceGrants } = require(join(root, "backend", "dist", "api-service-store.js"));
    await assert.rejects(() => replaceServiceGrants(db, "user-c", [saved.id], admin.id), error => /privilege API Workspace/.test(error.error));
    await replaceServiceGrants(db, userA.id, [saved.id], admin.id);
    const catalog = await workspace.run("workspaceCatalog", {}, userA);
    assert.equal(catalog.services.length, 1);
    assert.equal(catalog.services[0].name, "Balance Inquiry");
    assert.doesNotMatch(JSON.stringify(catalog), /secret-token/);
    const sent = await workspace.run("workspaceExecute", { serviceId: saved.id, headers: { Authorization: "Bearer stolen" } }, userA);
    assert.equal(sent.httpStatus, 200);
    assert.equal(sent.responseCode, "2000000");
    assert.equal(sent.validation, "passed");
    assert.doesNotMatch(JSON.stringify(sent.headers), /secret-token/);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userB), (error) => error.status === 403);
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/slow", active: false, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => /tidak aktif/.test(error.error));
    const assignedInactive = await workspace.run("workspaceCatalog", {}, userA);
    assert.equal(assignedInactive.services.length, 1);
    assert.equal(assignedInactive.services[0].active, false);
    await replaceServiceGrants(db, userA.id, [], admin.id);
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/balance", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => error.status === 403);
    await replaceServiceGrants(db, userA.id, [saved.id], admin.id);
    const timed = await workspace.run("workspaceExecute", { serviceId: saved.id }, userA);
    assert.equal(timed.httpStatus, 200);
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/slow", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    const timeout = await workspace.run("workspaceExecute", { serviceId: saved.id }, userA);
    assert.equal(timeout.ok, false);
    assert.match(timeout.statusText, /Batas waktu/);
    assert.equal(timeout.transportError.code, "REQUEST_TIMEOUT");
    await workspace.run("workspaceAdminDelete", { id: saved.id }, admin);
    const history = await db.query("SELECT id,service_id,mode,request_json,response_json FROM autosnap_runs WHERE mode='api_workspace' ORDER BY created_at DESC");
    assert.ok(history.length >= 2);
    assert.equal(history[0].service_id, saved.id);
    assert.equal(history[0].response_json.transport.code, "REQUEST_TIMEOUT");
    assert.deepEqual(history[0].request_json.request.diagnostics.resolvedAddresses, ["127.0.0.1"]);
    assert.equal(history[0].request_json.request.diagnostics.requestBytes, 0);
  } finally { await db.onModuleDestroy(); }
});
