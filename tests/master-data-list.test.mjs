import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "backend/src/master-data-list.ts"), "utf8");
const app = readFileSync(join(root, "backend/src/app.ts"), "utf8");
const session = readFileSync(join(root, "backend/src/aspi-session-manager.ts"), "utf8");
const portal = readFileSync(join(root, "backend/src/portal-engine.ts"), "utf8");
const testing = readFileSync(join(root, "app/testing-panel.tsx"), "utf8");
const master = readFileSync(join(root, "app/master-data.tsx"), "utf8");

test("listMasterData clamps pageSize and supports soft-link filter", () => {
  assert.match(src, /Math\.min\(50/);
  assert.match(src, /linkedOnly/);
  assert.match(src, /linkedServiceIds/);
  assert.match(src, /sim_service/);
  assert.match(src, /options === true/);
  assert.match(app, /action==="listMasterData"/);
  assert.match(app, /action==="linkClientServices"/);
  assert.match(app, /appendServiceIds/);
});

test("Client detail opens as modal, uses linkedOnly empty state, and links Dev Site Endpoint services", () => {
  const detail = readFileSync(join(root, "app/dev-site-client-detail.tsx"), "utf8");
  assert.match(detail, /<AppModal/);
  assert.match(detail, /linkedOnly:\s*true/);
  assert.match(detail, /endpointServices/);
  assert.match(detail, /Belum ada API Service ditautkan/);
  assert.doesNotMatch(detail, /pageSize:\s*50,\s*search:\s*""/);
});

test("Master Data FE uses listMasterData, IconButton, and provider detail", () => {
  assert.match(master, /listMasterData/);
  assert.match(master, /IconButton/);
  assert.match(master, /DevSiteClientDetail/);
  assert.match(master, /SimProviderDetail/);
  assert.match(master, /PaginationBar/);
  assert.match(master, /PageSizeSelect/);
  assert.match(master, /DataTable/);
  assert.match(master, /Tambah \$\{labels\[kind\]\}/);
  assert.doesNotMatch(master, /API Service Client Simulator/);
  assert.match(master, /toolbar-row/);
  assert.doesNotMatch(master, /api_workspace_user/);
  assert.match(master, /api_service: "API Workspace"/);
  assert.doesNotMatch(master, /refreshPage/);
});

test("Dev Site Client exposes positive and negative testing only", () => {
  assert.match(testing, /Positif/);
  assert.match(testing, /<option value="invalid_access_token">Negatif - Access Token tidak valid<\/option>/);
  assert.match(testing, /invalid_access_token/);
  assert.doesNotMatch(testing, /Lainnya \(custom\)/);
  assert.doesNotMatch(testing, /customOverride/);
  assert.match(app, /"custom"/);
  assert.match(app, /customOverride/);
  assert.match(app, /Expected SNAP Code Lainnya harus 7 digit/);
  assert.match(app, /Expected HTTP Lainnya harus 100–599/);
});

test("ASPI relogin is limited to safe evidence stages", () => {
  assert.match(session, /renewSessionIfExpired/);
  assert.match(session, /ASPI session renewed/);
  assert.match(session, /maxAttempts/);
  assert.match(portal, /renewSessionIfExpired/);
  assert.match(portal, /Evidence-only renew/);
  assert.doesNotMatch(portal, /renewSessionIfExpired[\s\S]{0,200}Execute/i);
});

test("Dev Site Client link/unlink supports seeded non-hex service IDs, atomic append/remove, and refresh", async () => {
  const detail = readFileSync(join(root, "app/dev-site-client-detail.tsx"), "utf8");
  assert.match(detail, /action="refresh"/);
  assert.match(detail, /appendServiceIds:\s*\[selectedLink\]/);
  assert.match(detail, /removeServiceIds:\s*\[serviceId\]/);
  assert.match(detail, /<label htmlFor="dev-site-link-select">/);

  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://dev-site-link-fix";
  const { createRequire } = await import("node:module");
  const { randomBytes } = await import("node:crypto");
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const req = createRequire(import.meta.url);
  const { DatabaseService } = req("../backend/dist/database.service.js");
  const { AutoSnapController } = req("../backend/dist/app.js");
  const { RunEngine } = req("../backend/dist/run-engine.js");
  const { RunEvidenceService } = req("../backend/dist/run-evidence.js");
  const db = new DatabaseService();
  await db.onModuleInit();
  const controller = new AutoSnapController(db, new RunEngine(), null, null, new RunEvidenceService(db, null));
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true, hostname: "localhost" }) });
  process.env.AUTOSNAP_RECAPTCHA_SITE_KEY = "test-site";
  process.env.AUTOSNAP_RECAPTCHA_SECRET_KEY = "test-secret";
  process.env.AUTOSNAP_RECAPTCHA_HOSTNAMES = "localhost";
  let session = "";
  const call = async (action, payload = {}) => {
    const httpReq = { headers: { cookie: session }, hostname: "localhost", body: { action, ...payload } };
    const httpRes = { code: 200, status(n) { this.code = n; return this; }, json(body) { return { status: this.code, body }; }, cookie(k, v) { session = `${k}=${v}`; }, clearCookie() {} };
    return controller.action(httpReq, httpRes);
  };
  try {
    await call("setup", { username: "link-admin", email: "link-admin@example.test", password: "long-password-123", recaptchaToken: "tok" });
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_records (id,kind,name,parent_id,partner_id,data,created_at,updated_at) VALUES ('env-1','environment','SNAP Bank Sumut',NULL,NULL,'{\"category\":\"Dev Site\"}'::jsonb,$1,$1)", [now]);
    await db.query("INSERT INTO autosnap_records (id,kind,name,parent_id,partner_id,data,created_at,updated_at) VALUES ('11111111-1111-4111-8111-111111111111','service','UUID Service',NULL,NULL,'{\"method\":\"POST\",\"path\":\"/v1/uuid\"}'::jsonb,$1,$1)", [now]);
    const seeded = (await db.query("SELECT id FROM autosnap_records WHERE kind='service' AND id LIKE 'seed-service-%' LIMIT 1"))[0];
    assert.ok(seeded?.id, "expected seeded non-hex service row");

    const link1 = await call("linkClientServices", { environmentId: "env-1", appendServiceIds: [seeded.id] });
    assert.equal(link1.status, 200);
    assert.deepEqual(link1.body.linkedServiceIds, [seeded.id]);

    const link2 = await call("linkClientServices", { environmentId: "env-1", appendServiceIds: ["11111111-1111-4111-8111-111111111111"] });
    assert.equal(link2.status, 200);
    assert.deepEqual(link2.body.linkedServiceIds, [seeded.id, "11111111-1111-4111-8111-111111111111"]);

    const listed = await call("listMasterData", { kind: "service", linkedOnly: true, linkedServiceIds: link2.body.linkedServiceIds, page: 1, pageSize: 10 });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.total, 2);
    assert.ok(listed.body.items.some((item) => item.id === seeded.id));

    const unlinked = await call("linkClientServices", { environmentId: "env-1", removeServiceIds: [seeded.id] });
    assert.equal(unlinked.status, 200);
    assert.deepEqual(unlinked.body.linkedServiceIds, ["11111111-1111-4111-8111-111111111111"]);
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
});
