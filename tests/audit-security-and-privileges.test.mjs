import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

test("SEC-01: SSRF guard blocks production loopback and IPv4-mapped IPv6 cloud metadata/private addresses", () => {
  const { workspaceUrlIssue, workspaceAddressIssue } = require("../backend/dist/api-workspace-core.js");
  const { assertSafeSignerUrl } = require("../backend/dist/simulator-signing.js");
  const prevEnv = process.env.NODE_ENV;
  const prevAllow = process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;
  process.env.NODE_ENV = "production";
  delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;
  try {
    assert.ok(workspaceUrlIssue("http://localhost:4010/autosnap"));
    assert.ok(workspaceUrlIssue("http://127.0.0.1:4010/autosnap"));
    assert.ok(workspaceUrlIssue("http://[::1]:4010/autosnap"));
    assert.ok(workspaceUrlIssue("https://[::ffff:169.254.169.254]/latest/meta-data/"));
    assert.ok(workspaceUrlIssue("https://[::ffff:10.0.0.1]/internal"));

    assert.ok(workspaceAddressIssue("127.0.0.1"));
    assert.ok(workspaceAddressIssue("::1"));
    assert.ok(workspaceAddressIssue("::ffff:169.254.169.254"));
    assert.ok(workspaceAddressIssue("::ffff:a9fe:a9fe"));
    assert.ok(workspaceAddressIssue("::ffff:10.0.0.1"));
    assert.ok(workspaceAddressIssue("100.64.0.1"));

    assert.throws(() => assertSafeSignerUrl("https://[::ffff:169.254.169.254]/sign"), (err) => err?.status === 400);
    assert.throws(() => assertSafeSignerUrl("https://[::1]/sign"), (err) => err?.status === 400);
    assert.throws(() => assertSafeSignerUrl("https://[fe80::1]/sign"), (err) => err?.status === 400);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevAllow === undefined) delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;
    else process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE = prevAllow;
  }
});

test("SEC-02 & FBD-02: GET /autosnap scopes records by privilege and api_workspace-only operator can view own history", async () => {
  const { can } = require("../backend/dist/privileges.js");
  const wsOnly = { role: "petugas", privileges: ["api_workspace"] };
  assert.equal(can(wsOnly, "api_workspace", "view"), true);
  assert.equal(can(wsOnly, "history", "view"), true);
  assert.equal(can(wsOnly, "history", "view_all"), false);

  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://sec02-scope";
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.AUTOSNAP_RECAPTCHA_SITE_KEY = "test-site";
  process.env.AUTOSNAP_RECAPTCHA_SECRET_KEY = "test-secret";
  process.env.AUTOSNAP_RECAPTCHA_HOSTNAMES = "localhost";
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true, hostname: "localhost" }) });
  const { DatabaseService } = require("../backend/dist/database.service.js");
  const { AutoSnapController } = require("../backend/dist/app.js");
  const { RunEngine } = require("../backend/dist/run-engine.js");
  const { RunEvidenceService } = require("../backend/dist/run-evidence.js");
  const { createAccount } = require("../backend/dist/accounts.js");
  const db = new DatabaseService();
  await db.onModuleInit();
  const controller = new AutoSnapController(db, new RunEngine(), null, null, new RunEvidenceService(db, null));
  const call = async (cookie, action, payload = {}) => {
    let nextCookie = cookie;
    const req = { headers: { cookie }, hostname: "localhost", body: { action, ...payload } };
    const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { return { status: this.code, body, cookie: nextCookie }; }, cookie(k, v) { nextCookie = `${k}=${v}`; }, clearCookie() {} };
    return action === null ? controller.state(req, res) : controller.action(req, res);
  };
  try {
    const setup = await call("", "setup", { username: "sec-admin", email: "sec-admin@example.test", password: "long-password-123", recaptchaToken: "tok" });
    const adminCookie = setup.cookie;
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_records (id,kind,name,parent_id,partner_id,data,created_at,updated_at) VALUES ('sp-1','sim_provider','Bank Rahasia',NULL,NULL,'{\"baseUrl\":\"https://bank.example\",\"clientId\":\"cid-1\"}'::jsonb,$1,$1)", [now]);

    const wsUserId = await createAccount(db, { username: "ws-only", email: "ws-only@example.test", password: "long-password-123" }, "petugas", true);
    await db.query("UPDATE autosnap_users SET privileges=$1::jsonb WHERE id=$2", [JSON.stringify(["api_workspace"]), wsUserId]);
    const wsLogin = await call("", "login", { username: "ws-only", password: "long-password-123" });
    const wsState = await call(wsLogin.cookie, null);
    assert.equal(wsState.status, 200);
    assert.deepEqual(wsState.body.records, [], "api_workspace-only user must not receive Master Data records");

    const wsHistory = await call(wsLogin.cookie, "getHistory", { from: "2026-01-01", to: "2026-12-31", limit: 10, offset: 0 });
    assert.equal(wsHistory.status, 200);

    const adminState = await call(adminCookie, null);
    assert.equal(adminState.status, 200);
    assert.ok(adminState.body.records.some((r) => r.id === "sp-1"), "admin must still receive Master Data records");
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
});

test("DEP-01 & ARC-04: Vercel includeFiles covers catalogs/migrations and proxy forwards User-Agent", () => {
  const vercelCfg = readFileSync(join(root, "vercel.ts"), "utf8");
  assert.match(vercelCfg, /app\/snap-spec-catalog\.json/);
  assert.match(vercelCfg, /migrations\/\*\*/);
  const proxyRoute = readFileSync(join(root, "app/api/autosnap/route.ts"), "utf8");
  assert.match(proxyRoute, /headers\.set\("User-Agent"/);
});
