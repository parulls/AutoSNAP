import { createHash, createHmac, generateKeyPairSync, verify } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.env.AUTOSNAP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
delete process.env.AUTOSNAP_WORKSPACE_ALLOWED_HOSTS;
delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;

const service = require(join(root, "backend", "dist", "api-service.js"));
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
      headers: [{ name: "X-PARTNER-ID", value: "partner-fixed", required: true, editable: false }, { name: "X-TIMESTAMP", required: true }],
      parameters: [{ name: "accountNo", in: "path", dataType: "string", required: true, editable: true }],
      body: { mode: "json", template: "{\"accountNo\":\"1\",\"channel\":\"web\"}", editable: true, requiredFields: ["accountNo"], readOnlyFields: ["channel"] },
      scripts: [{ fn: "timestamp", header: "X-TIMESTAMP" }],
      response: { expectedHttpStatus: 200, expectedResponseCode: "2000000" },
    },
  });
  const sealed = service.sealServiceConfig(draft.config, { config: {} }, crypto);
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headers: { "x-partner-id": "test-partner" },
    params: { accountNo: "123" },
    body: "{\"accountNo\":\"123\",\"channel\":\"changed\"}",
  }, crypto), error => /Header wajib \(X-TIMESTAMP\)/.test(error.error));
  const built = service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headers: { "x-partner-id": "test-partner", "x-timestamp": "2026-12-02T16:00:00+07:00", "Host": "other.example", "X-Unknown": "no" },
    params: { accountNo: "123" },
    body: "{\"accountNo\":\"123\",\"channel\":\"changed\"}",
  }, crypto);
  assert.equal(built.url.origin, "http://127.0.0.1:9");
  assert.equal(built.url.pathname, "/balance/123");
  assert.equal(built.headers.get("x-partner-id"), "test-partner");
  assert.equal(built.headers.get("host"), null);
  assert.equal(built.headers.get("X-Unknown"), null);
  assert.equal(service.buildManagedRequest(draft.endpoint, draft.method, sealed, { params: { accountNo: "123" }, headers: { "X-PARTNER-ID": "", "X-TIMESTAMP": "2026-12-02T16:00:00+07:00" } }, crypto).headers.get("x-partner-id"), "partner-fixed");
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, sealed, { headers: { "x-partner-id": "x\r\ny", "x-timestamp": "2026-12-02T16:00:00+07:00" } }, crypto), error => /header/.test(error.error));
  assert.equal(built.headers.get("x-timestamp"), "2026-12-02T16:00:00+07:00");
  assert.equal(JSON.parse(built.body).channel, "changed");
  assert.equal(JSON.parse(built.body).accountNo, "123");
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, sealed, { params: {}, headers: { "x-timestamp": "2026-12-02T16:00:00+07:00" } }, crypto), (error) => /accountNo/.test(error.error));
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

test("master and workspace share declared header order and timestamp is resolved at send", () => {
  const draft = service.normalizeServiceDraft({ code: "contracts", name: "Contracts", method: "POST", endpoint: "https://example.test/contracts", config: {
    headers: [{ name: "CHANNEL-ID", value: "95221" }, { name: "x-Timestamp", required: true, value: "2000-01-01T00:00:00+07:00", description: "Waktu request" }],
    body: { mode: "json", template: "{}" },
  } });
  const { config, endpoint, method } = draft;
  const master = service.adminServiceView(config);
  const catalog = service.userServiceView(config);
  assert.deepEqual(master.requestHeaders.map(header => header.name), ["CHANNEL-ID", "x-Timestamp"]);
  assert.deepEqual(master.requestHeaders, catalog.headerDefinitions);
  assert.deepEqual(catalog.headers, catalog.headerDefinitions);
  const send = headerOverrides => service.buildManagedRequest(endpoint, method, config, { headerOverrides }, crypto).headers;
  const automatic = send({});
  assert.equal(automatic.get("Content-Type"), "application/json");
  assert.equal(automatic.get("X-TIMESTAMP"), "2000-01-01T00:00:00+07:00");
  const id = catalog.headerDefinitions[1].id;
  assert.equal(catalog.headerDefinitions[1].value, "2000-01-01T00:00:00+07:00");
  const scenario = { values: { [id]: "explicit-scenario-time" } };
  assert.equal(service.buildManagedRequest(endpoint, method, config, { scenario }, crypto).headers.get("X-TIMESTAMP"), "explicit-scenario-time");
  assert.equal(send({ [id]: "explicit-test-time" }).get("X-TIMESTAMP"), "explicit-test-time");
  assert.equal(send({ [id]: "" }).has("X-TIMESTAMP"), false);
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
  const raw = {
    name: "Create VA",
    method: "POST",
    endpoint: "https://bank.example/snap/api/v1.0.0/transfer-va/create-vagov",
    config: {
      headers: [
        { name: "X-TIMESTAMP", value: "", required: true },
        { name: "X-PARTNER-ID", value: "client-1" },
        { name: "X-DEVICE-ID", value: "device-1" },
        { name: "X-SIGNATURE", value: "" },
        { name: "CHANNEL-ID", value: "0001" },
        { name: "X-EXTERNAL-ID", value: "" },
        { name: "Authorization", value: "", sensitive: true },
      ],
      auth: { type: "bearer", token: "obsolete" },
      body: { mode: "json", template: JSON.stringify({ partnerServiceId: "9296", virtualAccountName: "Example", additionalInfo: { clientid: "51", prefix_real: "9296", nik: "123" } }) },
      scripts: [
        { fn: "external_id", header: "X-EXTERNAL-ID" },
        { fn: "snap_service", header: "X-SIGNATURE", secret: "secret-value", basePath: "/snap" },
      ],
    },
  };
  const draft = service.normalizeServiceDraft(raw);
  const codec = require(join(root, "backend", "dist", "security.js"));
  const config = service.sealServiceConfig(draft.config, raw, codec);
  assert.equal(config.auth.tokenSealed, "");
  service.assertServiceSecrets(config);
  config.auth.tokenSealed = codec.encrypt("legacy-token");
  const before = JSON.stringify(config);
  assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization: "valid-token" } }, codec), error => /X-TIMESTAMP/.test(error.error));
  for (const authorization of ["", "Bearer", "Basic wrong-scheme"]) {
    assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization, "X-TIMESTAMP": "2026-12-01T10:30:00+07:00" } }, codec), error => /access token/.test(error.error));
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
  const manual = service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { authorization: "manual-token", "x-signature": "fixture-signature", "x-timestamp": stamp } }, codec);
  assert.equal(manual.headers.get("X-SIGNATURE"), "fixture-signature");
  assert.equal(JSON.stringify(config), before);
});

test("escaped PEM and legacy single-line keys produce a verifiable RSA signature", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const codec = require(join(root, "backend", "dist", "security.js"));
  for (const value of [pem, pem.replaceAll("\n", "\\n"), pem.replaceAll("\n", "")]) {
    const raw = {
      name: "Token",
      method: "POST",
      endpoint: "https://example.test/token",
      config: {
        headers: [{ name: "X-CLIENT-KEY", value: "client" }, { name: "X-TIMESTAMP", value: "", required: true }, { name: "X-SIGNATURE", value: "" }],
        scripts: [{ fn: "snap_access_token", header: "X-SIGNATURE", secret: value }],
      },
    };
    const draft = service.normalizeServiceDraft(raw);
    const config = service.sealServiceConfig(draft.config, raw, codec);
    assert.equal(Object.hasOwn(draft, "active"), false);
    assert.doesNotMatch(JSON.stringify(service.adminServiceView(config)), /BEGIN PRIVATE KEY/);
    assert.throws(() => service.buildManagedRequest(draft.endpoint, draft.method, config, {}, codec), error => /X-TIMESTAMP/.test(error.error));
    const req = service.buildManagedRequest(draft.endpoint, draft.method, config, { headers: { "X-TIMESTAMP": "2026-12-02T16:00:00+07:00" } }, codec);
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
    assert.equal(sent.bodyRedacted, true);
    const live = await workspace.run("workspaceExecute", { serviceId: saved.id }, { ...userA, privileges: ["api_workspace", "workspace_sensitive_response"] });
    assert.equal(JSON.parse(live.body).accessToken, "response-fixture-secret");
    assert.equal(live.bodyRedacted, false);
    const recorded = await db.one("SELECT response_json FROM autosnap_runs WHERE id=$1", [live.historyId]);
    assert.doesNotMatch(JSON.stringify(recorded), /response-fixture-secret/);
    const scenario = { id: "inactive-account", kind: "negative", name: "Account inactive", description: "Gunakan rekening yang telah ditutup.", httpStatus: 403, code: "403xx05", message: "Account Inactive" };
    Object.assign(saved, await workspace.run("workspaceAdminSave", { id: saved.id, expectedVersion:saved.updatedAt, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/negative", config: { headers: [{ name: "Authorization", sensitive: true, required: true }], response: { scenarios: [scenario, { ...scenario, id: "wrong-message", message: "Invalid Account" }, { ...scenario, id: "wrong-code", code: "403xx06" }, { ...scenario, id: "http-only", code: "", message: "" }], expectedHttpStatus: 200, requiredFields: ["balance"] } } }, admin));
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
    // Previously disabled rows retain their grants after the status flag is retired.
    await db.query("UPDATE autosnap_api_services SET active=false WHERE id=$1", [saved.id]);
    const assigned = await workspace.run("workspaceCatalog", {}, userA);
    assert.equal(assigned.services[0].id, saved.id);
    assert.equal(Object.hasOwn(assigned.services[0], "active"), false);
    assert.equal(Object.hasOwn(assigned.services[0], "code"), false);
    assert.equal((await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: scenario.id }, userA)).httpStatus, 403);
    await replaceServiceGrants(db, userA.id, [], admin.id);
    Object.assign(saved, await workspace.run("workspaceAdminSave", { id: saved.id, expectedVersion:saved.updatedAt, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/balance", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin));
    await assert.rejects(() => workspace.run("workspaceExecute", { serviceId: saved.id }, userA), (error) => error.status === 403);
    await replaceServiceGrants(db, userA.id, [saved.id], admin.id);
    const timed = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "inactive-account" }, userA);
    assert.equal(timed.httpStatus, 200);
    Object.assign(saved, await workspace.run("workspaceAdminSave", { id: saved.id, expectedVersion:saved.updatedAt, code: "balance", name: "Balance Inquiry", method: "GET", endpoint: "http://127.0.0.1:9/slow", active: true, config: { headers: [{ name: "Authorization", sensitive: true, required: true }] } }, admin));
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

test("Workspace checkpoints survive finalization failure, reject duplicate dispatch and stale edits, and search all services",async()=>{
  process.env.NODE_ENV="test";
  process.env.AUTOSNAP_TEST_PGLITE="memory://workspace-checkpoint";
  const db=new DatabaseService();
  await db.onModuleInit();
  try {
    const actor={id:"admin-checkpoint",role:"admin"};
    const now=new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,name,email,username,role,salt,password_hash,active,privileges,created_at) VALUES ($1,'Admin','a@example.test','checkpoint','admin','salt','hash',TRUE,'[]',$2)",[actor.id,now]);
    const executionId="00000000-0000-4000-8000-000000000001";
    let sends=0;
    const workspace=new ApiWorkspace(db,async()=>{
      sends++;
      const pending=await db.one("SELECT status FROM autosnap_runs WHERE id=$1",[executionId]);
      assert.equal(pending.status,"UNCONFIRMED");
      return Response.json({ok:true});
    });
    const draft={code:"checkpoint",name:"ZZ Checkpoint",method:"POST",endpoint:"http://127.0.0.1:9/checkpoint",active:true,config:{}};
    const saved=await workspace.run("workspaceAdminSave",draft,actor);
    await assert.rejects(workspace.run("workspaceAdminSave",{...draft,id:saved.id},actor),error=>error.status===409);
    const version=(await workspace.run("workspaceAdminList",{},actor)).services[0].updatedAt;
    await workspace.run("workspaceAdminSave",{...draft,id:saved.id,expectedVersion:version},actor);
    await assert.rejects(workspace.run("workspaceAdminSave",{...draft,id:saved.id,expectedVersion:version},actor),error=>error.status===409);
    await db.query("INSERT INTO autosnap_api_services (id,code,name,method,endpoint,active,config,created_at,updated_at) SELECT 'row-'||i,'row-'||i,'AAA '||i,'GET','https://example.test',false,'{}'::jsonb,$1,$1 FROM generate_series(1,305) i",[now]);
    const page=await workspace.run("workspaceAdminList",{search:"Checkpoint",pageSize:1},actor);
    assert.equal(page.total,1);
    assert.equal(page.services[0].id,saved.id);
    const grants=await workspace.run("workspaceGrantState",{pageSize:1,selectedIds:[saved.id]},actor);
    assert.equal(grants.total,306);
    assert.equal(grants.services.length,1);
    assert.equal(grants.selectedServices[0].id,saved.id);
    assert.equal((await workspace.run("workspaceGrantState",{search:"ZZ Checkpoint"},actor)).services[0].id,saved.id);
    // Reject only the final history update after the local transport has acknowledged the request.
    await db.query("ALTER TABLE autosnap_runs ADD CONSTRAINT reject_result_fixture CHECK (status = 'UNCONFIRMED')");
    const input={serviceId:saved.id,executionId};
    await assert.rejects(workspace.run("workspaceExecute",input,actor),error=>error.code==="23514");
    assert.equal((await db.one("SELECT status FROM autosnap_runs WHERE id=$1",[executionId])).status,"UNCONFIRMED");
    await assert.rejects(workspace.run("workspaceExecute",input,actor),error=>error.status===409);
    assert.equal(sends,1);
  } finally {await db.onModuleDestroy();}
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
    // Invalid grant actor makes the FK write fail after the role definition was updated.
    await assert.rejects(saveRole(db,{id:role.id,name:"Changed",privileges:["api_workspace"],serviceIds:[first.id]}, {id:"missing-actor",role:"admin"}));
    assert.equal((await db.one("SELECT name FROM autosnap_roles WHERE id=$1",[role.id])).name,"QA Batch");
    assert.deepEqual((await db.query("SELECT service_id FROM autosnap_api_service_grants WHERE user_id='member'")).map(row=>row.service_id),[second.id]);
    assert.deepEqual((await db.query("SELECT service_id FROM autosnap_role_services WHERE role_id=$1",[role.id])).map(row=>row.service_id),[second.id]);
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
    const manualTimestamp = "2026-12-02T16:00:00+07:00";
    const tokenRequest = service.buildManagedRequest(tokenDraft.endpoint, tokenDraft.method, tokenConfig, { headers: { "X-TIMESTAMP": manualTimestamp } }, codec);
    assert.equal(tokenRequest.headers.get("X-SIGNATURE"), null);
    await service.applyRemoteSnapSignatures({ ...tokenRequest, method: "POST" }, tokenConfig.scripts, codec);
    assert.equal(tokenRequest.headers.get("X-SIGNATURE"), "rsa-from-bank");
    assert.equal(calls[0].url, "https://bank.example/snapgov/api/v1.0.0/utilities/signature-auth");
    assert.equal(calls[0].headers["X-CLIENT-KEY"], "client-1");
    assert.match(calls[0].headers.Private_Key, /^[A-Za-z0-9+/=]+$/);
    const vaRequest = service.buildManagedRequest(serviceDraft.endpoint, serviceDraft.method, serviceConfig, { headers: { authorization: "fresh-token", "X-TIMESTAMP": manualTimestamp } }, codec);
    await service.applyRemoteSnapSignatures({ ...vaRequest, method: "POST" }, serviceConfig.scripts, codec);
    assert.equal(vaRequest.headers.get("X-SIGNATURE"), "hmac-from-bank");
    assert.equal(calls[1].headers.EndpointUrl, "/api/v1.0.0/transfer-va/create-vagov");
    assert.equal(calls[1].headers.AccessToken, "fresh-token");
    assert.equal(calls[1].headers["X-CLIENT-SECRET"], "client-secret");
    global.fetch = async () => Response.json({ responseCode: "4012701", responseMessage: "Access Token Invalid" }, { status: 401 });
    const negative = service.buildManagedRequest(serviceDraft.endpoint, serviceDraft.method, serviceConfig, { headers: { authorization: "token-salah", "X-TIMESTAMP": manualTimestamp } }, codec);
    await service.applyRemoteSnapSignatures({ ...negative, method: "POST" }, serviceConfig.scripts, codec);
    assert.equal(negative.headers.get("Authorization"), "Bearer token-salah");
    assert.match(negative.headers.get("X-SIGNATURE") ?? "", /^[A-Za-z0-9+/=]+$/);
    assert.notEqual(negative.headers.get("X-SIGNATURE"), "hmac-from-bank");
  } finally {
    global.fetch = original;
  }
});

test("edited body values arrive unchanged, including identity fields and an empty required field", async () => {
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
      { blank: "", nullable: null, disabled: false, count: 0 },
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
    assert.equal(seen.length, cases.length);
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
      headers: [{ id: partner, name: "X-PARTNER-ID", value: "partner-fixed" }, { id: auth, name: "Authorization", value: "Bearer stored" }, { name: "X-TIMESTAMP", required: true }],
      parameters: [{ name: "accountNo", in: "query", dataType: "string", required: false, defaultValue: "1" }],
      scripts: [{ fn: "timestamp", header: "X-TIMESTAMP" }],
      auth: { type: "basic", username: "kept", password: "secret" },
      response: { scenarios: [{ id: "missing-auth", name: "Missing Authorization", httpStatus: 401, values: { [partner]: "partner-fixed" } }], expectedResponseCode: "2000000" },
    },
  };
  const first = service.normalizeServiceDraft(raw);
  const sealed = service.sealServiceConfig(first.config, raw, crypto);
  const again = service.normalizeServiceDraft({ ...raw, config: { headers: [{ id: partner, name: "X-PARTNER-ID", description: "Mitra" }, { id: auth, name: "Authorization", description: "" }, { name: "X-TIMESTAMP", required: true }], body: first.config.body, response: { scenarios: raw.config.response.scenarios } } }, sealed);
  assert.equal(again.config.parameters[0].name, "accountNo");
  assert.equal(again.config.scripts[0].fn, "timestamp");
  assert.equal(again.config.auth.type, "basic");
  assert.equal(again.config.response.expectedResponseCode, "2000000");
  assert.throws(() => service.normalizeServiceDraft({ code: "dup", name: "Dup", method: "GET", endpoint: "https://bank.example/x", config: { headers: [{ name: "Authorization" }, { name: "authorization" }] } }), error => /dobel/.test(error.error));
  const scenario = sealed.response.scenarios[0];
  const manualTs = "2026-12-02T16:00:00+07:00";
  assert.throws(() => service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headerOverrides: { [auth]: "" } }, crypto), error => /Header wajib \(X-TIMESTAMP\)/.test(error.error));
  const cleared = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headerOverrides: { [auth]: "" }, headers: { "X-TIMESTAMP": manualTs } }, crypto);
  assert.equal(cleared.headers.get("authorization"), null);
  assert.equal(cleared.headers.get("x-partner-id"), "partner-fixed");
  assert.equal(cleared.headers.get("x-timestamp"), manualTs);
  const untouched = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headers: { "X-TIMESTAMP": manualTs } }, crypto);
  assert.equal(untouched.headers.get("authorization"), null);
  const replaced = service.buildManagedRequest(raw.endpoint, raw.method, sealed, { scenario, headerOverrides: { [auth]: "Bearer typed" }, headers: { "X-TIMESTAMP": manualTs } }, crypto);
  assert.equal(replaced.headers.get("authorization"), "Bearer typed");

  // Hidden headers remain sent with master/scenario defaults and cannot be overridden from Request tab.
  const hiddenDraft = service.normalizeServiceDraft({
    name: "Hidden Header Check", method: "POST", endpoint: "https://bank.example/v1/hidden",
    config: {
      headers: [
        { id: partner, name: "X-PARTNER-ID", value: "partner-fixed", visible: false },
        { id: auth, name: "Authorization", value: "Bearer visible-default", visible: true },
      ],
    },
  });
  const hiddenSealed = service.sealServiceConfig(hiddenDraft.config, { config: { headers: hiddenDraft.config.headers } }, crypto);
  const hiddenCatalog = service.userServiceView(hiddenSealed);
  assert.equal(hiddenCatalog.headerDefinitions[0].visible, false);
  assert.equal(hiddenCatalog.headerDefinitions[1].visible, true);
  assert.throws(() => service.buildManagedRequest(hiddenDraft.endpoint, hiddenDraft.method, hiddenSealed, { headerOverrides: { [partner]: "tampered" } }, crypto), error => /disembunyikan/.test(error.error));
  const hiddenReq = service.buildManagedRequest(hiddenDraft.endpoint, hiddenDraft.method, hiddenSealed, { headerOverrides: { [auth]: "Bearer runtime" } }, crypto);
  assert.equal(hiddenReq.headers.get("x-partner-id"), "partner-fixed");
  assert.equal(hiddenReq.headers.get("authorization"), "Bearer runtime");
  assert.equal(scenarioHttpChecks(200, 200, null)[0].status, "passed");
  assert.equal(scenarioHttpChecks(401, 401, null)[0].status, "passed");
  assert.equal(scenarioHttpChecks(401, 200, null)[0].status, "failed");
  assert.equal(scenarioHttpChecks(500, null, "connect timeout")[0].name, "Koneksi");
});

test("Workspace sends the chosen Authorization to a real local receiver and protects scenario defaults", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://workspace-receiver";
  const received = [];
  const receiver = createServer((request, response) => {
    received.push(request.headers.authorization ?? null);
    response.writeHead(request.headers.authorization ? 200 : 401, { "Content-Type": "application/json" });
    response.end('{"accessToken":"dummy-issued","debug":"dummy-issued"}');
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  const db = new DatabaseService();
  try {
    await db.onModuleInit();
    const actor = { id: "receiver-admin", role: "admin" };
    await db.query("INSERT INTO autosnap_users(id,email,username,name,salt,password_hash,role,created_at) VALUES ($1,'qa@example.test','qa-receiver','QA','salt','hash','admin',$2)", [actor.id, new Date().toISOString()]);
    const workspace = new ApiWorkspace(db);
    const key = "legacy:authorization";
    const draft = { code: "receiver", name: "Receiver", method: "GET", endpoint: "http://127.0.0.1:" + receiver.address().port + "/check",
      config: { headers: [{ name: "Authorization" }], response: { scenarios: [{ id: "auth", name: "Unauthorized", httpStatus: 401, values: { [key]: "Bearer dummy-default" } }] } } };
    const saved = await workspace.run("workspaceAdminSave", draft, actor);
    const { services } = await workspace.run("workspaceAdminList", {}, actor);
    const shown = services.find(row => row.id === saved.id).config;
    assert.deepEqual(shown.response.scenarios[0].configuredValueIds, [key]);
    assert.doesNotMatch(JSON.stringify(shown), /dummy-default/);
    await workspace.run("workspaceAdminSave", { ...draft, id: saved.id, expectedVersion:services.find(row=>row.id===saved.id).updatedAt, config: shown }, actor);
    const atRest = await db.one("SELECT config FROM autosnap_api_services WHERE id=$1", [saved.id]);
    assert.doesNotMatch(JSON.stringify(atRest), /dummy-default/);
    for (const [overrides, expected] of [[{}, "FAILED"], [{ [key]: "Bearer dummy-manual" }, "FAILED"], [{ [key]: "" }, "PASSED"]]) {
      const run = await workspace.run("workspaceExecute", { serviceId: saved.id, scenarioId: "auth", headerOverrides: overrides }, actor);
      assert.equal(run.status, expected);
      assert.equal(JSON.parse(run.body).accessToken, "dummy-issued");
      const stored = await db.one("SELECT status,request_json,response_json FROM autosnap_runs WHERE id=$1", [run.historyId]);
      assert.equal(stored.status, expected);
      assert.doesNotMatch(JSON.stringify(stored), /dummy-default|dummy-manual|dummy-issued/);
    }
    assert.deepEqual(received, ["Bearer dummy-default", "Bearer dummy-manual", null]);
  } finally {
    await db.onModuleDestroy();
    await new Promise(resolve => receiver.close(resolve));
  }
});

test("migration archives existing service metadata and keeps the response contract and old run verdict", async () => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec("CREATE SCHEMA autosnap; SET search_path TO autosnap, public; CREATE TABLE autosnap_api_services(id text PRIMARY KEY,name text,active boolean,description text,category text,config jsonb); CREATE TABLE autosnap_runs(mode text,status text,request_json jsonb)");
    const config = { body: { mode: "json", template: "{}", requiredFields: ["amount"], readOnlyFields: [] }, response: { requiredFields: ["responseCode"] } };
    await db.query("INSERT INTO autosnap_api_services VALUES ('a','A',true,'Old description','Old group',$1)", [JSON.stringify(config)]);
    await db.query("INSERT INTO autosnap_runs VALUES ('api_workspace','PASSED',$1)", [JSON.stringify({context:{scenario:{id:"case",values:{auth:"dummy-old"}}}})]);
    const migration = await readFile(join(root,"migrations","027_workspace_contract.sql"), "utf8");
    await db.transaction(tx => tx.exec(migration));
    assert.deepEqual((await db.query("SELECT description,category,body_rules FROM autosnap_workspace_metadata_archive")).rows[0], {
      description:"Old description",category:"Old group",body_rules:{requiredFields:["amount"],readOnlyFields:[]} });
    assert.deepEqual((await db.query("SELECT config FROM autosnap_api_services")).rows[0].config, {body:{mode:"json",template:"{}"},response:config.response});
    assert.deepEqual((await db.query("SELECT status,request_json FROM autosnap_runs")).rows[0], {status:"PASSED",request_json:{context:{scenario:{id:"case"}}}});
  } finally { await db.close(); }
});

test("Function resolves saved values by parameter name and treats input as literal text after editing", async () => {
  const { normalizeWorkspaceFunction, runWorkspaceFunction } = require(join(root, "backend", "dist", "workspace-function.js"));
  const body = "return prefix + suffix;";
  const original = normalizeWorkspaceFunction({ parameters: [{ name: "suffix", value: "-01" }, { name: "prefix", value: "SUMUT" }], body });
  assert.equal((await runWorkspaceFunction(original)).value, "SUMUT-01");
  const swapped = normalizeWorkspaceFunction({ parameters: [
    { name: "suffix", previousName: "prefix" },
    { name: "prefix", previousName: "suffix", value: "prefix + suffix " },
  ], body }, original);
  assert.equal((await runWorkspaceFunction(swapped)).value, "prefix + suffix SUMUT");
});

test("Function is fully dynamic without built-in signing wrappers, supports arbitrary logic, crypto primitives, console logs, and credential barriers", async () => {
  const { normalizeWorkspaceFunction, runWorkspaceFunction } = require(join(root, "backend", "dist", "workspace-function.js"));
  const { getXSignatureAccessTokenFunction, getXSignatureServiceFunction } = require(join(root, "backend", "dist", "simulator-signing.js"));
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const stamp = "2026-12-02T12:00:00+07:00";

  // 1. Built-in SNAP signer names are NOT injected into the dynamic runtime.
  await assert.rejects(runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }, { name: "clientKey", value: "sample-client" }, { name: "xTimestamp", value: stamp }],
    body: "return getXSignatureAccessTokenFunction(privateKeyPem, clientKey, xTimestamp);",
  })), cause => cause.status === 400 && /getXSignatureAccessTokenFunction/.test(String(cause.error)));

  // 2. Simple multiplication with variables in body (no parameters) and via parameters (saved or runtime).
  const bodyOnlyMultiply = normalizeWorkspaceFunction({
    parameters: [],
    body: "const a = 7; const b = 6; return a * b;",
  });
  assert.equal((await runWorkspaceFunction(bodyOnlyMultiply)).value, 42);

  const paramMultiply = normalizeWorkspaceFunction({
    parameters: [{ name: "a", value: "9" }, { name: "b", value: "" }],
    body: `const x = Number(a); const y = Number(b);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "Angka tidak valid" };
      return { ok: true, hasil: x * y, ekspresi: x + " x " + y };`,
  });
  assert.deepEqual((await runWorkspaceFunction(paramMultiply, { b: "8" })).value, { ok: true, hasil: 72, ekspresi: "9 x 8" });
  assert.deepEqual((await runWorkspaceFunction(paramMultiply, { b: "abc" })).value, { ok: false, error: "Angka tidak valid" });

  // 3. Dynamic Access Token signature written entirely in Body Function (WIB + 2 minutes, SHA256withRSA, Base64, console.log, multi-field return).
  const accessTokenBody = `
    if (!clientId || !privateKeyPem) {
      return { ok: false, error: "clientId dan privateKeyPem wajib diisi" };
    }
    const now = new Date();
    const wibPlus2 = new Date(now.getTime() + (2 * 60 + 7 * 60) * 60000);
    const pad = (n) => String(n).padStart(2, "0");
    const xTimestamp =
      wibPlus2.getUTCFullYear() + "-" +
      pad(wibPlus2.getUTCMonth() + 1) + "-" +
      pad(wibPlus2.getUTCDate()) + "T" +
      pad(wibPlus2.getUTCHours()) + ":" +
      pad(wibPlus2.getUTCMinutes()) + ":" +
      pad(wibPlus2.getUTCSeconds()) + "+07:00";
    const stringToSign = clientId + "|" + xTimestamp;
    const xSignatureAccessToken = crypto.sign("SHA256withRSA", privateKeyPem, stringToSign, "base64");
    console.log("xSignatureAccessToken :", xSignatureAccessToken);
    return { xTimestamp, xSignatureAccessToken, stringToSign };
  `;
  const accessTokenFn = normalizeWorkspaceFunction({
    parameters: [{ name: "clientId", value: "sample-client" }, { name: "privateKeyPem", value: pem }],
    body: accessTokenBody,
  });
  const signed = await runWorkspaceFunction(accessTokenFn);
  assert.match(signed.value.xTimestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  assert.equal(signed.value.stringToSign, "sample-client|" + signed.value.xTimestamp);
  assert.equal(signed.value.xSignatureAccessToken, getXSignatureAccessTokenFunction(pem, "sample-client", signed.value.xTimestamp, "base64"));
  assert.equal(verify("RSA-SHA256", Buffer.from(signed.value.stringToSign), publicKey, Buffer.from(signed.value.xSignatureAccessToken, "base64")), true);
  assert.equal(signed.logs?.length, 1);
  assert.match(signed.logs[0], /xSignatureAccessToken :/);

  // Verify hex-to-base64 conversion matches direct base64 signing and randomUUID works.
  const hexConvert = await runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }, { name: "clientId", value: "sample-client" }, { name: "xTimestamp", value: stamp }],
    body: `const hashHex = crypto.sign("RSA-SHA256", privateKeyPem, clientId + "|" + xTimestamp, "hex");
      const base64 = crypto.encode(hashHex, "hex", "base64");
      return { base64, uuid: crypto.randomUUID() };`,
  }));
  assert.equal(hexConvert.value.base64, getXSignatureAccessTokenFunction(pem, "sample-client", stamp, "base64"));
  assert.match(hexConvert.value.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  // 4. Dynamic Service signature written entirely in Body Function with crypto.digest + crypto.hmac.
  const service = await runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [
      { name: "clientSecret", value: "client-secret" }, { name: "method", value: "POST" }, { name: "relativeUrl", value: "/api/v1.0/transfer" },
      { name: "accessToken", value: "token-abc" }, { name: "minifiedBody", value: "{\"a\":1}" }, { name: "xTimestamp", value: stamp },
    ],
    body: `const bodyHash = crypto.digest("sha256", minifiedBody || "", "hex");
      const stringToSign = [method.toUpperCase(), relativeUrl, accessToken, bodyHash, xTimestamp].join(":");
      return crypto.hmac("sha512", clientSecret, stringToSign, "hex");`,
  }));
  assert.equal(service.value, getXSignatureServiceFunction("client-secret", "POST", "/api/v1.0/transfer", "token-abc", "{\"a\":1}", stamp, "hex"));

  // 5. Rejects standalone function wrapper; allows local helper functions + returns; rejects redeclaring crypto/console.
  assert.throws(() => normalizeWorkspaceFunction({
    parameters: [{ name: "clientKey", value: "sample-client" }],
    body: "function nama(){ return clientKey; }",
  }), cause => cause.status === 400 && /function nama/.test(String(cause.error)));
  assert.throws(() => normalizeWorkspaceFunction({
    parameters: [{ name: "clientKey", value: "sample-client" }],
    body: "const crypto = {}; return clientKey;",
  }), cause => cause.status === 400 && String(cause.error).includes("crypto"));

  const withHelper = await runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }, { name: "clientKey", value: "sample-client" }, { name: "xTimestamp", value: stamp }],
    body: `function getXSignatureAccessTokenFunction(key, id, ts) { return crypto.sign("RSA-SHA256", key, id + "|" + ts, "base64"); }
      if (!privateKeyPem.includes("PRIVATE KEY")) return { error: "bukan PEM", signature: null };
      if (clientKey === "bad") return { error: "client ditolak", signature: null };
      return { signature: getXSignatureAccessTokenFunction(privateKeyPem, clientKey, xTimestamp), error: null, keyLength: privateKeyPem.length, skipped: undefined };`,
  }));
  assert.equal(withHelper.value.signature, getXSignatureAccessTokenFunction(pem, "sample-client", stamp, "base64"));
  assert.deepEqual({ error: withHelper.value.error, keyLength: withHelper.value.keyLength, skipped: withHelper.value.skipped },
    { error: null, keyLength: pem.length, skipped: undefined });

  // 6. Secret barrier protects return values, thrown errors, and console.log output.
  await assert.rejects(runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }],
    body: "return privateKeyPem;",
  })), cause => cause.status === 400 && !String(cause.error).includes("PRIVATE KEY") && !String(cause.error).includes(pem.slice(40, 80)));

  await assert.rejects(runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }],
    body: "throw new Error('leak: ' + privateKeyPem);",
  })), cause => cause.status === 400 && !String(cause.error).includes("PRIVATE KEY") && !String(cause.error).includes(pem.slice(40, 80)));

  const redactedLog = await runWorkspaceFunction(normalizeWorkspaceFunction({
    parameters: [{ name: "privateKeyPem", value: pem }],
    body: "console.log('secret:', privateKeyPem); return 'ok';",
  }));
  assert.equal(redactedLog.value, "ok");
  assert.deepEqual(redactedLog.logs, ["[Log disamarkan karena memuat kredensial]"]);
});

test("Workspace Function binds named inputs, verifies Access Token headers and enforces grants independently", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://workspace-function";
  const db = new DatabaseService();
  await db.onModuleInit();
  try {
    const admin = { id: "fn-admin", role: "admin" };
    const operator = { id: "fn-operator", role: "petugas" };
    for (const actor of [admin, operator]) {
      await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$1,$1,'salt','hash',$3,TRUE,$4::jsonb,$5)",
        [actor.id, actor.id + "@example.test", actor.role, JSON.stringify(["api_workspace"]), new Date().toISOString()]);
    }
    const { replaceServiceGrants } = require(join(root, "backend", "dist", "api-service-store.js"));
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" });
    let received;
    const workspace = new ApiWorkspace(db, async (_url, init) => {
      received = init.headers;
      return Response.json({ responseCode: "2007300" });
    });
    const parameters = [
      { name: "key", type: "secret", visible: true, required: true },
      { name: "client", type: "text", visible: true, required: true },
      { name: "stamp", type: "timestamp", visible: true, required: true },
    ];
    const draft = {
      entryType: "function",
      name: "Signature token",
      functionDefinition: {
        description: "Menghasilkan X-SIGNATURE untuk request Access Token B2B.",
        parameters,
        body: 'const id = client; return crypto.sign("RSA-SHA256", key, id + "|" + stamp, "base64");',
      },
    };
    const fn = await workspace.run("workspaceAdminSave", draft, admin);
    // Required + hidden parameter without value must be rejected when saving Master Data.
    await assert.rejects(workspace.run("workspaceAdminSave", {
      ...draft,
      name: "Missing hidden required",
      functionDefinition: {
        description: "Test",
        parameters: [{ name: "hiddenReq", value: "", visible: false, required: true }],
        body: "return hiddenReq;",
      },
    }, admin), cause => cause.status === 400 && /Nilai parameter wajib/.test(String(cause.error)));
    await assert.rejects(workspace.run("workspaceAdminSave", {
      ...draft,
      name: "Bad description",
      functionDefinition: { ...draft.functionDefinition, description: pem },
    }, admin), cause => cause.status === 400);
    await assert.rejects(db.query("UPDATE autosnap_api_services SET method='GET' WHERE id=$1", [fn.id]),
      cause => cause.code === "23514" && cause.constraint === "autosnap_workspace_entry_shape");
    for (const mixed of [{ ...draft, method: "GET" }, { ...draft, entryType: "service" }, { ...draft, id: fn.id, expectedVersion: fn.updatedAt, entryType: "service" }]) {
      await assert.rejects(workspace.run("workspaceAdminSave", mixed, admin), cause => cause.status === 400);
    }
    const stamp = "2026-12-02T16:15:00+07:00";
    const runWithoutStamp = { functionId: fn.id, expectedVersion: fn.updatedAt, values: { key: pem, client: "sample-client" } };
    const run = { functionId: fn.id, expectedVersion: fn.updatedAt, values: { key: pem, client: "sample-client", stamp } };
    await assert.rejects(workspace.run("workspaceFunctionRun", run, operator), cause => cause.status === 403);
    assert.deepEqual((await workspace.run("workspaceCatalog", {}, operator)).functions, []);
    await replaceServiceGrants(db, operator.id, [fn.id], admin.id);
    const catalog = await workspace.run("workspaceCatalog", {}, operator);
    assert.equal(catalog.functions[0].name, draft.name);
    assert.equal(catalog.functions[0].functionDefinition.description, draft.functionDefinition.description);
    assert.deepEqual(catalog.functions[0].functionDefinition.parameters.map(p => p.required), [true, true, true]);
    assert.equal(catalog.services.length, 0);
    // Missing required parameter must throw an informative 400 alert.
    await assert.rejects(workspace.run("workspaceFunctionRun", runWithoutStamp, operator), cause => cause.status === 400 && /Parameter wajib \(stamp\)/.test(String(cause.error)));
    const result = await workspace.run("workspaceFunctionRun", run, operator);
    assert.equal(Object.hasOwn(result, "timestamps"), false);
    const { getXSignatureAccessTokenFunction } = require(join(root, "backend", "dist", "simulator-signing.js"));
    assert.equal(result.value, getXSignatureAccessTokenFunction(pem, "sample-client", stamp, "base64"));
    assert.equal(verify("RSA-SHA256", Buffer.from("sample-client|" + stamp), publicKey, Buffer.from(result.value, "base64")), true);
    await assert.rejects(workspace.run("workspaceExecute", { serviceId: fn.id }, operator), cause => cause.status === 400);
    const headers = ["X-SIGNATURE", "X-TIMESTAMP", "X-CLIENT-KEY"].map(name => ({ name }));
    const svc = await workspace.run("workspaceAdminSave", { name: "Token", method: "POST", endpoint: "http://127.0.0.1:9/token", config: { headers, response: { scenarios: [{ id: "token-ok", name: "Token OK", httpStatus: 200, values: {} }] } } }, admin);
    await assert.rejects(workspace.run("workspaceExecute", { serviceId: svc.id }, operator), cause => cause.status === 403);
    await replaceServiceGrants(db, operator.id, [svc.id], admin.id);
    const [tokenService] = (await workspace.run("workspaceCatalog", {}, operator)).services;
    const values = { "X-SIGNATURE": result.value, "X-TIMESTAMP": stamp, "X-CLIENT-KEY": "sample-client" };
    const headerOverrides = Object.fromEntries(tokenService.headerDefinitions.map(h => [h.id, values[h.name]]));
    await workspace.run("workspaceExecute", { serviceId: svc.id, scenarioId: "token-ok", headerOverrides }, operator);
    assert.equal(received.get("x-signature"), result.value);
    assert.equal(received.get("x-timestamp"), stamp);
    assert.equal(received.get("x-client-key"), "sample-client");
    await assert.rejects(workspace.run("workspaceFunctionRun", run, operator), cause => cause.status === 403);
    assert.doesNotMatch(JSON.stringify(await db.query("SELECT config FROM autosnap_api_services WHERE id=$1", [fn.id])), /BEGIN PRIVATE KEY/);
    const audit = await db.one("SELECT detail FROM autosnap_audit_log WHERE target_id=$1 AND action='workspace_function_execute'", [fn.id]);
    assert.deepEqual(audit.detail, {});
    await workspace.run("workspaceAdminSave", { ...draft, id: fn.id, expectedVersion: fn.updatedAt, name: "Updated" }, admin);
    await assert.rejects(workspace.run("workspaceFunctionRun", run, admin), cause => cause.status === 409);
    const body = 'return crypto.sign("RSA-SHA256", privateKeyPem, clientKey + "|" + xTimestamp, "base64");';
    const configured = await workspace.run("workspaceAdminSave", { name: "Stored signature", entryType: "function", functionDefinition: {
      description: "Signing dengan kredensial tersimpan dan timestamp manual.",
      body,
      parameters: [
        { name: "privateKeyPem", value: pem, visible: false, required: true },
        { name: "clientKey", value: "stored-client", visible: false, required: true },
        { name: "xTimestamp", value: "", visible: true, required: true },
      ],
    } }, admin);
    // Filter workspaceAdminList by entryType.
    const onlyFunctions = await workspace.run("workspaceAdminList", { entryType: "function" }, admin);
    assert.ok(onlyFunctions.services.length >= 2 && onlyFunctions.services.every(item => item.entryType === "function"));
    const onlyServices = await workspace.run("workspaceAdminList", { entryType: "service" }, admin);
    assert.ok(onlyServices.services.length >= 1 && onlyServices.services.every(item => item.entryType === "service"));
    await replaceServiceGrants(db, operator.id, [configured.id], admin.id);
    const stored = await db.one("SELECT config FROM autosnap_api_services WHERE id=$1", [configured.id]);
    const [privateParam, clientParam] = stored.config.parameters;
    assert.ok(privateParam.sealed && clientParam.sealed);
    assert.doesNotMatch(JSON.stringify(stored), /BEGIN PRIVATE KEY|stored-client/);
    const operatorView = (await workspace.run("workspaceCatalog", {}, operator)).functions[0];
    const editorView = (await workspace.run("workspaceAdminList", {}, admin)).services.find(item => item.id === configured.id);
    assert.equal(operatorView.functionDefinition.description, "Signing dengan kredensial tersimpan dan timestamp manual.");
    assert.deepEqual(operatorView.functionDefinition.parameters.map(p => p.visible), [false, false, true]);
    assert.doesNotMatch(JSON.stringify(operatorView), /stored-client|BEGIN PRIVATE KEY|sealed/);
    assert.doesNotMatch(JSON.stringify(editorView), /BEGIN PRIVATE KEY|sealed/);
    assert.equal(editorView.functionDefinition.parameters[1].value, "stored-client");
    assert.equal(editorView.functionDefinition.parameters[0].configured, true);
    await assert.rejects(workspace.run("workspaceFunctionRun", { functionId: configured.id }, operator), cause => cause.status === 400 && /Parameter wajib \(xTimestamp\)/.test(String(cause.error)));
    const signed = await workspace.run("workspaceFunctionRun", { functionId: configured.id, values: { xTimestamp: stamp } }, operator);
    assert.equal(verify("RSA-SHA256", Buffer.from("stored-client|" + stamp), publicKey, Buffer.from(signed.value, "base64")), true);
    await assert.rejects(workspace.run("workspaceFunctionRun", { functionId: configured.id, values: { clientKey: "override", xTimestamp: stamp } }, operator), cause => cause.status === 400 && /disembunyikan/.test(String(cause.error)));
    const renamedParams = [
      { name: "key", previousName: "privateKeyPem", visible: false },
      { name: "client", previousName: "clientKey", value: "changed-client", visible: true },
      { name: "xTimestamp", previousName: "xTimestamp", visible: true },
    ];
    const edit = { ...configured, expectedVersion: configured.updatedAt, name: "Stored signature", entryType: "function" };
    const updated = await workspace.run("workspaceAdminSave", { ...edit, functionDefinition: { description: "Diperbarui", parameters: renamedParams, body: 'return crypto.sign("RSA-SHA256", key, client + "|" + xTimestamp, "base64");' } }, admin);
    // Visible non-secret parameter exposes its default in catalog and can be overridden at runtime.
    const visibleCatalog = (await workspace.run("workspaceCatalog", {}, operator)).functions[0];
    assert.equal(visibleCatalog.functionDefinition.parameters[1].value, "changed-client");
    assert.equal(visibleCatalog.functionDefinition.parameters[1].visible, true);
    const again = await workspace.run("workspaceFunctionRun", { functionId: configured.id, values: { xTimestamp: stamp } }, operator);
    assert.equal(verify("RSA-SHA256", Buffer.from("changed-client|" + stamp), publicKey, Buffer.from(again.value, "base64")), true);
    const overriddenVisible = await workspace.run("workspaceFunctionRun", { functionId: configured.id, values: { client: "runtime-client", xTimestamp: stamp } }, operator);
    assert.equal(verify("RSA-SHA256", Buffer.from("runtime-client|" + stamp), publicKey, Buffer.from(overriddenVisible.value, "base64")), true);
    await workspace.run("workspaceAdminSave", { ...edit, expectedVersion: updated.updatedAt, functionDefinition: { parameters: [
      { name: "key", previousName: "key", value: "", visible: false, required: false }, { name: "client", previousName: "client", visible: false }], body: "return client;" } }, admin);
    assert.equal((await workspace.run("workspaceFunctionRun", { functionId: configured.id }, operator)).value, "changed-client");
    assert.equal((await db.one("SELECT config FROM autosnap_api_services WHERE id=$1", [configured.id])).config.parameters[0].sealed, undefined);
    const dynamic = await workspace.run("workspaceAdminSave", { entryType: "function", name: "Dynamic return", functionDefinition: {
      parameters: [{ name: "client", value: "SUMUT" }],
      body: "if (client === \"\") return { error: \"client kosong\" }; return { text: String(client), length: client.length, parts: [client, client.length], error: null };",
    } }, admin);
    assert.deepEqual((await workspace.run("workspaceFunctionRun", { functionId: dynamic.id }, admin)).value, { text: "SUMUT", length: 5, parts: ["SUMUT", 5], error: null });
    const missing = await workspace.run("workspaceAdminSave", { entryType: "function", name: "Missing name", functionDefinition: { parameters: [{ name: "client", value: "SUMUT" }], body: "return missing;" } }, admin);
    await assert.rejects(workspace.run("workspaceFunctionRun", { functionId: missing.id }, admin), cause => cause.status === 400 && !/PRIVATE KEY/.test(String(cause.error)));
    const leak = await workspace.run("workspaceAdminSave", { entryType: "function", name: "Secret barrier", functionDefinition: { parameters: [{ name: "key", value: pem }], body: "const alias = key; return 'key=' + alias;" } }, admin);
    await assert.rejects(workspace.run("workspaceFunctionRun", { functionId: leak.id }, admin), cause => {
      const message = String(cause.error ?? "");
      return cause.status === 400 && !message.includes("PRIVATE KEY") && !message.includes(pem.slice(40, 80));
    });
  } finally { await db.onModuleDestroy(); }
});
