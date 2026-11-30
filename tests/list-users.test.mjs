import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { DatabaseService } = require("../backend/dist/database.service.js");
const { AutoSnapController } = require("../backend/dist/app.js");
const { RunEngine } = require("../backend/dist/run-engine.js");
const { RunEvidenceService } = require("../backend/dist/run-evidence.js");

test("listUsers source uses server-side search filter pagination", () => {
  const src = readFileSync(join(root, "backend/src/list-users.ts"), "utf8");
  const app = readFileSync(join(root, "backend/src/app.ts"), "utf8");
  const ui = readFileSync(join(root, "app/user-management.tsx"), "utf8");
  assert.match(src, /LIMIT \$/);
  assert.match(src, /OFFSET \$/);
  assert.match(src, /LOWER\(username\)/);
  assert.match(app, /action==="listUsers"/);
  assert.match(ui, /listUsers/);
  assert.match(ui, /PaginationBar/);
  assert.match(ui, /PageSizeSelect/);
  assert.match(ui, /DataTable/);
  assert.doesNotMatch(ui, /state\.operators\?\?\[\]\)\.map/);
});

test("listUsers paginates and filters on the server", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://";
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.AUTOSNAP_RECAPTCHA_SITE_KEY = "test-site";
  process.env.AUTOSNAP_RECAPTCHA_SECRET_KEY = "test-secret";
  process.env.AUTOSNAP_RECAPTCHA_HOSTNAMES = "localhost";
  const used = new Set();
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const token = new URLSearchParams(String(options.body)).get("response");
    const success = !!token && !used.has(token);
    if (success) used.add(token);
    return { ok: true, json: async () => (success ? { success: true, hostname: "localhost" } : { success: false, "error-codes": ["timeout-or-duplicate"] }) };
  };
  const db = new DatabaseService();
  await db.onModuleInit();
  const controller = new AutoSnapController(db, new RunEngine(), null, null, new RunEvidenceService(db, null));
  let session = "";
  const invoke = async (action, payload = {}) => {
    const request = { headers: { cookie: session }, hostname: "localhost", body: { action, ...payload } };
    const response = {
      code: 200,
      status(n) { this.code = n; return this; },
      json(body) { return { status: this.code, body }; },
      cookie(k, v) { session = `${k}=${v}`; },
      clearCookie() { session = ""; },
    };
    return controller.action(request, response);
  };
  const challenge = () => ({ recaptchaToken: randomBytes(12).toString("hex") });
  try {
    assert.equal((await invoke("setup", { username: "admin-list", email: "admin-list@example.test", password: "long-password-123", ...challenge() })).status, 200);
    for (let i = 0; i < 5; i++) {
      assert.equal((await invoke("userCreate", {
        username: `petugas${i}`,
        email: `petugas${i}@example.test`,
        password: "long-password-123",
        role: "petugas",
        privileges: ["dashboard"],
      })).status, 200);
    }
    const page1 = await invoke("listUsers", { page: 1, pageSize: 3 });
    assert.equal(page1.status, 200);
    assert.equal(page1.body.items.length, 3);
    assert.equal(page1.body.total, 6);
    assert.equal(page1.body.pageSize, 3);
    assert.equal(page1.body.totalPages, 2);

    const page2 = await invoke("listUsers", { page: 2, pageSize: 3 });
    assert.equal(page2.body.items.length, 3);
    assert.notEqual(page2.body.items[0].id, page1.body.items[0].id);

    const filtered = await invoke("listUsers", { page: 1, pageSize: 20, search: "petugas2" });
    assert.equal(filtered.body.total, 1);
    assert.equal(filtered.body.items[0].username, "petugas2");

    const roleOnly = await invoke("listUsers", { page: 1, pageSize: 20, role: "admin" });
    assert.equal(roleOnly.body.total, 1);
    assert.equal(roleOnly.body.items[0].username, "admin-list");
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
});
