import { createHash, createHmac, generateKeyPairSync, verify } from "node:crypto";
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
const { scenarioHttpChecks } = require(join(root, "backend", "dist", "api-workspace-core.js"));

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

test("managed request overrides declared headers and sends the edited body", () => {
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
    headers: { "x-partner-id": "test-partner", "Host": "other.example", "X-Unknown": "no" },
    params: { accountNo: "123" },
    body: "{\"accountNo\":\"123\",\"channel\":\"changed\"}",
  }, crypto);
  assert.equal(built.url.origin, "http://127.0.0.1:9");
  assert.equal(built.url.pathname, "/balance/123");
  assert.equal(built.headers.get("x-partner-id"), "test-partner");
  assert.equal(built.headers.get("host"), null);
  assert.equal(built.headers.get("X-Unknown"), null);
  assert.equal(service.buildManagedRequest(draft.endpoint, draft.method, sealed, { params: { accountNo: "123" }, headers: { "X-PARTNER-ID": "" } }, crypto).headers.get("x-partner-id"), "partner-fixed");
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, sealed, { headers: { "x-partner-id": "x\r\ny" } }, crypto), error => /header/.test(error.error));
  assert.match(built.headers.get("x-timestamp"), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  assert.equal(JSON.parse(built.body).channel, "changed");
  assert.equal(JSON.parse(built.body).accountNo, "123");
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

test("nested body edits are sent, including an emptied required field", () => {
  const draft = service.normalizeServiceDraft({
    code: "create-va", name: "Create VA", method: "POST", endpoint: "http://127.0.0.1:9/create",
    config: { body: { mode: "json", template: JSON.stringify({ partnerServiceId: "9296", additionalInfo: { clientid: "51", nik: "123" } }), editable: true, requiredFields: ["additionalInfo.nik"], readOnlyFields: ["partnerServiceId", "additionalInfo.clientid"] } },
  });
  const built = service.buildManagedRequest(draft.endpoint, draft.method, draft.config, { body: JSON.stringify({ partnerServiceId: "attacker", additionalInfo: { clientid: "attacker", nik: "999" } }) }, crypto);
  assert.deepEqual(JSON.parse(built.body), { partnerServiceId: "attacker", additionalInfo: { clientid: "attacker", nik: "999" } });
  const cleared = service.buildManagedRequest(draft.endpoint, draft.method, draft.config, { body: JSON.stringify({ additionalInfo: { nik: "" } }) }, crypto);
  assert.equal(JSON.parse(cleared.body).additionalInfo.nik, "");
});

test("Create VA signs the submitted bearer and timestamp and keeps overrides local to the request", () => {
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
  assert.equal(draft.active, true);
  collection.variable.find(v => v.key === "b2bToken").value = "token-from-collection";
  assert.doesNotMatch(JSON.stringify(serviceDraftsFromPostman(JSON.stringify(collection)).drafts), /token-from-collection/);
  assert.deepEqual(draft.config.body.readOnlyFields, ["partnerServiceId", "additionalInfo.clientid", "additionalInfo.prefix_real"]);
  assert.match(draft.config.preRequest, /endPointUrl/);
  assert.match(draft.config.preRequest, /getXSignatureService\(\)/);
  assert.deepEqual(draft.config.scripts.map(item => item.fn), ["timestamp", "external_id", "snap_service"]);
  assert.equal(draft.config.scripts[0].payload, "120");
  assert.equal(draft.config.scripts[2].secret, "secret-value");
  draft.config.auth.token = "obsolete";
  const codec = require(join(root, "backend", "dist", "security.js"));
  const config = service.sealServiceConfig(service.normalizeServiceDraft(draft).config, draft, codec);
  assert.equal(config.auth.tokenSealed, "");
  service.assertServiceSecrets(config);
  config.auth.tokenSealed = codec.encrypt("legacy-token");
  const before = JSON.stringify(config);
  for (const authorization of ["", "Bearer", "Basic wrong-scheme"]) {
    assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization } }, codec), error => /access token/.test(error.error));
  }
  const fields = service.userServiceView(config).headers;
  assert.equal(fields.find(h => h.name === "Authorization").hasDefault, false);
  assert.equal(fields.find(h => h.name === "X-SIGNATURE").source, "script");
  const stamp = "2026-12-01T10:30:00+07:00";
  for (const [authorization, token] of [["new-token", "new-token"], ["bearer next-token", "next-token"]]) {
    const request = service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization, "x-timestamp": stamp, "X-EXTERNAL-ID": "operator-id" } }, codec);
    assert.equal(request.headers.get("Authorization"), "Bearer " + token);
    assert.equal(request.headers.get("X-TIMESTAMP"), stamp);
    assert.equal(request.headers.get("X-EXTERNAL-ID"), "operator-id");
    const hash = createHash("sha256").update(request.body).digest("hex");
    const signed = ["POST", "/api/v1.0.0/transfer-va/create-vagov", token, hash, stamp].join(":");
    assert.equal(request.headers.get("X-SIGNATURE"), createHmac("sha512", "secret-value").update(signed).digest("base64"));
  }
  const pasted = service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization: '{"responseCode":"2007300","accessToken":"from-json"}', "x-timestamp": stamp } }, codec);
  assert.equal(pasted.headers.get("Authorization"), "Bearer from-json");
  const manual = service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization: "manual-token", "x-signature": "fixture-signature" } }, codec);
  assert.equal(manual.headers.get("X-SIGNATURE"), "fixture-signature");
  assert.equal(JSON.stringify(config), before);
});

test("Postman environment binding, escaped PEM and legacy single-line keys produce a verifiable RSA signature", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const source = JSON.stringify({
    variable: [{ key: "base-url", value: "https://example.test" }, { key: "qa.signer", value: "old" }],
    item: [{ name: "Token", event: [{ listen: "prerequest", script: { exec: [
      'const privateKeyPem = pm.environment.get("qa.signer");', "getXSignatureAccessToken()",
    ] } }], request: { method: "POST", url: "{{base-url}}/token", header: [
      { key: "X-CLIENT-KEY", value: "client" }, { key: "X-TIMESTAMP", value: "{{stamp}}" }, { key: "X-SIGNATURE", value: "{{sig}}" },
    ] } }],
  });
  for (const value of [pem, pem.replaceAll("\n", "\\n"), pem.replaceAll("\n", "")]) {
    const env = JSON.stringify({ values: [{ key: "qa.signer", value, type: "secret" }] });
    const [raw] = serviceDraftsFromPostman(source, "", env).drafts;
    const draft = service.normalizeServiceDraft(raw);
    const codec = require(join(root, "backend", "dist", "security.js"));
    const config = service.sealServiceConfig(draft.config, raw, codec);
    assert.equal(draft.active, true);
    assert.doesNotMatch(JSON.stringify(service.adminServiceView(config)), /BEGIN PRIVATE KEY/);
    const req = service.buildManagedRequest(draft.endpoint, draft.method, config, {}, codec);
    assert.equal(verify("RSA-SHA256", Buffer.from("client|" + req.headers.get("x-timestamp")), publicKey, Buffer.from(req.headers.get("x-signature"), "base64")), true);
  }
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
      if (String(url).endsWith("/negative")) return Response.json({ responseCode: "4031105", responseMessage: "Account Inactive" }, { status: 403 });
      if (String(url).endsWith("/slow")) { const error = new Error("timed out"); error.name = "TimeoutError"; throw error; }
      const key = init.headers.get("authorization");
      assert.equal(key, `Bearer ${expectedKey}`);
      return Response.json({ responseCode: "2000000", responseMessage: "OK", accessToken: "response-fixture-secret" }, { headers: [["x-echo", key], ["set-cookie", "session=fixture-one"], ["set-cookie", "test=fixture-two"]] });
    };
    let expectedKey = "secret-token";
    const workspace = new ApiWorkspace(db, http);
    const importDocument = JSON.stringify({ info: { name: "Broken key" }, variable: [{ key: "privateKeyPem", value: "incomplete" }], item: [
      { name: "First service", request: { url: "https://example.test/first" } },
      { name: "Token", event: [{ listen: "prerequest", script: { exec: ["getXSignatureAccessToken()"] } }], request: { method: "POST", url: "https://example.test/token" } },
    ] });
    await assert.rejects(() => workspace.run("workspaceAdminImport", { document: importDocument }, admin), error => /Private Key PEM/.test(error.error));
    assert.equal((await workspace.run("workspaceAdminList", {}, admin)).services.length, 0, "invalid later request rolls back the collection");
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
    assert.equal(sent.status, "COMPLETED");
    assert.doesNotMatch(JSON.stringify(sent), /secret-token|response-fixture-secret|fixture-one|fixture-two/);
    assert.equal(JSON.parse(sent.body).responseCode, "2000000");
    assert.equal(JSON.parse(sent.body).accessToken, "[REDACTED]");
    assert.deepEqual(sent.headerRows.filter(row => row.key === "set-cookie").map(row => row.value), ["[REDACTED]", "[REDACTED]"]);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userB), (error) => error.status === 403);
    const scenario = { id: "inactive-account", kind: "negative", name: "Account inactive", description: "Gunakan rekening yang telah ditutup.", httpStatus: 403, code: "403xx05", message: "Account Inactive" };
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/negative", config: { headers: [{ name: "Authorization", sensitive: true, required: true }], response: { scenarios: [scenario, { ...scenario, id: "wrong-message", message: "Invalid Account" }, { ...scenario, id: "wrong-code", code: "403xx06" }, { ...scenario, id: "http-only", code: "", message: "" }], expectedHttpStatus: 200, requiredFields: ["balance"] } } }, admin);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "other" }, userA), error => /skenario/.test(error.error));
    const negative = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: scenario.id, expectedHttpStatus: 200 }, userA);
    assert.equal(negative.validation, "passed");
    assert.equal(negative.status, "PASSED");
    const run = await db.one("SELECT scenario_id,expected_code,request_json FROM autosnap_runs WHERE id=$1", [negative.historyId]);
    assert.equal(run.scenario_id, scenario.id);
    assert.equal(run.expected_code, scenario.code);
    assert.deepEqual(run.request_json.context.scenario, scenario);
    for (const id of ["wrong-message", "wrong-code", "http-only"]) {
      const result = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: id }, userA);
      assert.equal(result.validation, "passed");
      assert.equal(result.status, "PASSED");
    }
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/slow", active: false, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => /tidak aktif/.test(error.error));
    const assignedInactive = await workspace.run("workspaceCatalog", {}, userA);
    assert.equal(assignedInactive.services.length, 1);
    assert.equal(assignedInactive.services[0].active, false);
    await replaceServiceGrants(db, userA.id, [], admin.id);
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/balance", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => error.status === 403);
    await replaceServiceGrants(db, userA.id, [saved.id], admin.id);
    const timed = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "inactive-account" }, userA);
    assert.equal(timed.httpStatus, 200);
    await workspace.run("workspaceAdminSave", { id: saved.id, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/slow", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin);
    const timeout = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "inactive-account" }, userA);
    assert.equal(timeout.ok, false);
    assert.match(timeout.statusText, /Batas waktu/);
    assert.equal(timeout.transportError.code, "REQUEST_TIMEOUT");
    assert.equal(timeout.status, "AUTOMATION_ERROR");
    await workspace.run("workspaceAdminDelete", { id: saved.id }, admin);
    const history = await db.query("SELECT id,service_id,mode,request_json,response_json FROM autosnap_runs WHERE mode='api_workspace' ORDER BY created_at DESC");
    assert.ok(history.length >= 2);
    assert.equal(history[0].service_id, saved.id);
    assert.equal(history[0].response_json.transport.code, "REQUEST_TIMEOUT");
    assert.deepEqual(history[0].request_json.request.diagnostics.resolvedAddresses, ["127.0.0.1"]);
    assert.equal(history[0].request_json.request.diagnostics.requestBytes, 0);
  } finally { await db.onModuleDestroy(); }
});

test("roles map menus and services; saving a role without API Workspace keeps existing grants", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://roles";
  const db = new DatabaseService();
  await db.onModuleInit();
  try {
    const now = new Date().toISOString();
    const insert = (id, username, role, privileges) => db.query(
      "INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,'salt','hash',$5,TRUE,$6::jsonb,$7)",
      [id, `${username}@example.test`, username, username, role, JSON.stringify(privileges), now],
    );
    await insert("boss", "boss", "admin", []);
    await insert("holder", "holder", "petugas", ["api_workspace"]);
    await insert("member", "member", "petugas", ["dashboard"]);
    const admin = { id: "boss", role: "admin", privileges: [] };
    const http = async () => Response.json({ responseCode: "4010000", responseMessage: "Unauthorized" }, { status: 401 });
    const workspace = new ApiWorkspace(db, http);
    const first = await workspace.run("workspaceAdminSave", { code: "one", name: "Service One", method: "GET", endpoint: "http://127.0.0.1:9/one", active: true, config: {} }, admin);
    const second = await workspace.run("workspaceAdminSave", { code: "two", name: "Service Two", method: "GET", endpoint: "http://127.0.0.1:9/two", active: true, config: { response: { scenarios: [{ id: "denied", kind: "negative", name: "Tidak berwenang", description: "Token salah menghasilkan 401.", httpStatus: 401, code: "4010000", message: "Unauthorized" }] } } }, admin);
    const { replaceServiceGrants } = require(join(root, "backend", "dist", "api-service-store.js"));
    const { saveRole, applyRoleAccess, deleteRole } = require(join(root, "backend", "dist", "roles.js"));
    const { updateAccount } = require(join(root, "backend", "dist", "accounts.js"));
    await replaceServiceGrants(db, "holder", [first.id], admin.id);
    await saveRole(db, { id: "petugas", name: "Petugas", privileges: ["dashboard", "dev_site", "client_simulator"], serviceIds: [] }, admin);
    assert.deepEqual((await db.query("SELECT service_id FROM autosnap_api_service_grants WHERE user_id='holder'")).map(row => row.service_id), [first.id]);
    const role = await saveRole(db, { name: "QA Batch", description: "Pengujian batch", privileges: ["dashboard", "api_workspace"], serviceIds: [second.id] }, admin);
    assert.equal(role.id, "qa_batch");
    await applyRoleAccess(db, "member", role.id, admin);
    const member = { id: "member", role: "qa_batch", privileges: ["dashboard", "api_workspace"] };
    assert.equal((await workspace.run("workspaceCatalog", {}, member)).services.length, 1);
    assert.equal((await workspace.run("workspaceCatalog", {}, admin)).services.length, 2);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: first.id }, member), error => error.status === 403);
    const negative = await workspace.run("workspaceExecute", { serviceId: second.id, scenarioId: "denied" }, member);
    assert.equal(negative.httpStatus, 401);
    assert.equal(negative.status, "PASSED");
    await updateAccount(db, { id: "member", username: "qa.batch", email: "qa.batch@example.test", name: "QA Batch" }, admin);
    const renamed = await db.one("SELECT username,email,name,role FROM autosnap_users WHERE id='member'");
    assert.equal(renamed.username, "qa.batch");
    assert.equal(renamed.email, "qa.batch@example.test");
    assert.equal(renamed.role, "qa_batch");
    await assert.rejects(() => deleteRole(db, { id: role.id }, admin), error => error.status === 409);
    await applyRoleAccess(db, "member", "petugas", admin);
    assert.equal((await deleteRole(db, { id: role.id }, admin)).ok, true);
    await assert.rejects(() => deleteRole(db, { id: "petugas" }, admin), error => error.status === 409);
  } finally { await db.onModuleDestroy(); }
});

test("HIT API asks the bank utility on the same host for the SNAP signature", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const codec = require(join(root, "backend", "dist", "security.js"));
  const tokenDraft = service.normalizeServiceDraft({
    code: "access-token", name: "Access Token", method: "POST", endpoint: "https://bank.example/snapgov/api/v1.0/access-token/b2b",
    config: {
      headers: [{ name: "X-CLIENT-KEY", value: "client-1", required: true }],
      scripts: [
        { fn: "timestamp", header: "X-TIMESTAMP", payload: "120" },
        { fn: "snap_access_token", header: "X-SIGNATURE", payload: "hit_api", variable: "/snapgov/api/v1.0.0/utilities/signature-auth", secret: pem },
      ],
      body: { mode: "json", template: "{\"grantType\":\"client_credentials\"}" },
    },
  });
  const tokenConfig = service.sealServiceConfig(tokenDraft.config, { config: { scripts: [{ fn: "snap_access_token", header: "X-SIGNATURE", secret: pem }] } }, codec);
  const serviceDraft = service.normalizeServiceDraft({
    code: "create-va", name: "Create VA", method: "POST", endpoint: "https://bank.example/snapgov/api/v1.0.0/transfer-va/create-vagov",
    config: {
      auth: { type: "bearer" },
      scripts: [
        { fn: "timestamp", header: "X-TIMESTAMP", payload: "120" },
        { fn: "snap_service", header: "X-SIGNATURE", payload: "hit_api", basePath: "/snapgov", variable: "/snapgov/api/v1.0.0/utilities/signature-service", secret: "client-secret" },
      ],
      body: { mode: "json", template: "{\"partnerServiceId\":\"1\"}" },
    },
  });
  const serviceConfig = service.sealServiceConfig(serviceDraft.config, { config: { scripts: [{ fn: "snap_service", header: "X-SIGNATURE", secret: "client-secret" }] } }, codec);
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: init.body });
    return Response.json({ signature: calls.length === 1 ? "rsa-from-bank" : "hmac-from-bank" });
  };
  try {
    const tokenRequest = service.buildManagedRequest(tokenDraft.endpoint, tokenDraft.method, tokenConfig, {}, codec);
    assert.equal(tokenRequest.headers.get("X-SIGNATURE"), null);
    await service.applyRemoteSnapSignatures({ ...tokenRequest, method: "POST" }, tokenConfig.scripts, codec);
    assert.equal(tokenRequest.headers.get("X-SIGNATURE"), "rsa-from-bank");
    assert.equal(calls[0].url, "https://bank.example/snapgov/api/v1.0.0/utilities/signature-auth");
    assert.equal(calls[0].headers["X-CLIENT-KEY"], "client-1");
    assert.match(calls[0].headers.Private_Key, /^[A-Za-z0-9+/=]+$/);
    const vaRequest = service.buildManagedRequest(serviceDraft.endpoint, serviceDraft.method, serviceConfig, { headers: { authorization: "fresh-token" } }, codec);
    await service.applyRemoteSnapSignatures({ ...vaRequest, method: "POST" }, serviceConfig.scripts, codec);
    assert.equal(vaRequest.headers.get("X-SIGNATURE"), "hmac-from-bank");
    assert.equal(calls[1].headers.EndpointUrl, "/api/v1.0.0/transfer-va/create-vagov");
    assert.equal(calls[1].headers.AccessToken, "fresh-token");
    assert.equal(calls[1].headers["X-CLIENT-SECRET"], "client-secret");
    global.fetch = async () => Response.json({ responseCode: "4012701", responseMessage: "Access Token Invalid" }, { status: 401 });
    const negative = service.buildManagedRequest(serviceDraft.endpoint, serviceDraft.method, serviceConfig, { headers: { authorization: "token-salah" } }, codec);
    await service.applyRemoteSnapSignatures({ ...negative, method: "POST" }, serviceConfig.scripts, codec);
    assert.equal(negative.headers.get("Authorization"), "Bearer token-salah");
    assert.match(negative.headers.get("X-SIGNATURE") ?? "", /^[A-Za-z0-9+/=]+$/);
    assert.notEqual(negative.headers.get("X-SIGNATURE"), "hmac-from-bank");
  } finally {
    global.fetch = original;
  }
});

test("an edited body is sent three times, including identity fields and an empty required field", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://workspace-body-edit";
  const db = new DatabaseService();
  await db.onModuleInit();
  const seen = [];
  const http = async (_url, init) => {
    seen.push(String(init.body));
    return Response.json({ responseCode: "4002700", responseMessage: "Bad Request" }, { status: 400 });
  };
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["admin-body", "admin-body@example.test", "admin-body", "Admin", "salt", "hash", JSON.stringify(["master_data", "api_workspace"]), now]);
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'petugas',TRUE,$7::jsonb,$8)", ["tester-body", "tester-body@example.test", "tester-body", "Tester", "salt", "hash", JSON.stringify(["api_workspace"]), now]);
    const admin = { id: "admin-body", role: "petugas", privileges: ["master_data", "api_workspace"] };
    const tester = { id: "tester-body", role: "petugas", privileges: ["api_workspace"] };
    const workspace = new ApiWorkspace(db, http);
    const saved = await workspace.run("workspaceAdminSave", {
      code: "create-va-edit", name: "Create VA Edit", method: "POST", endpoint: "http://127.0.0.1:9/create", active: true,
      config: {
        body: { mode: "json", template: JSON.stringify({ partnerServiceId: "9296", virtualAccountName: "Asli", additionalInfo: { clientid: "51" } }), editable: false, requiredFields: ["virtualAccountName"], readOnlyFields: ["partnerServiceId", "additionalInfo.clientid"] },
        response: { scenarios: [{ id: "neg-body", kind: "negative", name: "Body salah", description: "Field diubah.", httpStatus: 400, code: "4002700", message: "Bad Request" }] },
      },
    }, admin);
    const { replaceServiceGrants } = require(join(root, "backend", "dist", "api-service-store.js"));
    await replaceServiceGrants(db, tester.id, [saved.id], admin.id);
    const cases = [
      { partnerServiceId: "0000", virtualAccountName: "Salah", additionalInfo: { clientid: "xx" } },
      { partnerServiceId: "9296", virtualAccountName: "", additionalInfo: { clientid: "51" } },
      { partnerServiceId: "9296", virtualAccountName: "Asli", additionalInfo: { clientid: "51", extra: true } },
    ];
    for (const body of cases) {
      const result = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "neg-body", body: JSON.stringify(body) }, tester);
      assert.equal(result.httpStatus, 400);
      assert.equal(result.status, "PASSED");
    }
    assert.deepEqual(seen.map(item => JSON.parse(item)), cases);
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "neg-body", body: "{rusak" }, tester), error => /Body JSON tidak valid/.test(error.error));
    assert.equal(seen.length, 3);
  } finally {
    await db.onModuleDestroy();
  }
});

test("scenario defaults and explicit clears stay on that request", () => {
  const partner = "11111111-1111-4111-8111-111111111111";
  const auth = "22222222-2222-4222-8222-222222222222";
  const raw = {
    code: "scenario-headers",
    name: "Scenario Headers",
    method: "POST",
    endpoint: "https://bank.example/v1/test",
    config: {
      headers: [{ id: partner, name: "X-PARTNER-ID", value: "partner-fixed" }, { id: auth, name: "Authorization", value: "Bearer stored" }],
      parameters: [{ name: "accountNo", in: "query", dataType: "string", required: false, defaultValue: "1" }],
      scripts: [{ fn: "timestamp", header: "X-TIMESTAMP" }],
      auth: { type: "basic", username: "kept", password: "secret" },
      response: { scenarios: [{ id: "missing-auth", name: "Missing Authorization", httpStatus: 401, values: { [partner]: "partner-fixed" } }], expectedResponseCode: "2000000" },
    },
  };
  const first = service.normalizeServiceDraft(raw);
  const sealed = service.sealServiceConfig(first.config, raw, crypto);
  const again = service.normalizeServiceDraft({ ...raw, config: { headers: [{ id: partner, name: "X-PARTNER-ID", description: "Mitra" }, { id: auth, name: "Authorization", description: "" }], body: first.config.body, response: { scenarios: raw.config.response.scenarios } } }, sealed);
  assert.equal(again.config.parameters[0].name, "accountNo");
  assert.equal(again.config.scripts[0].fn, "timestamp");
  assert.equal(again.config.auth.type, "basic");
  assert.equal(again.config.response.expectedResponseCode, "2000000");
  assert.throws(() => service.normalizeServiceDraft({ code: "dup", name: "Dup", method: "GET", endpoint: "https://bank.example/x", config: { headers: [{ name: "Authorization" }, { name: "authorization" }] } }), error => /dobel/.test(error.error));
  const scenario = sealed.response.scenarios[0];
  const cleared = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headerOverrides: { [auth]: "" } }, crypto);
  assert.equal(cleared.headers.get("authorization"), null);
  assert.equal(cleared.headers.get("x-partner-id"), "partner-fixed");
  assert.match(cleared.headers.get("x-timestamp"), /\+07:00$/);
  const untouched = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario }, crypto);
  assert.equal(untouched.headers.get("authorization"), null);
  const replaced = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headerOverrides: { [auth]: "Bearer typed" } }, crypto);
  assert.equal(replaced.headers.get("authorization"), "Bearer typed");
  assert.equal(scenarioHttpChecks(200, 200, null)[0].status, "passed");
  assert.equal(scenarioHttpChecks(401, 401, null)[0].status, "passed");
  assert.equal(scenarioHttpChecks(401, 200, null)[0].status, "failed");
  assert.equal(scenarioHttpChecks(500, null, "connect timeout")[0].name, "Koneksi");
});
