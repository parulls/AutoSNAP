import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.env.NODE_ENV = "test";
process.env.AUTOSNAP_TEST_PGLITE = "memory://workspace-headers";
process.env.AUTOSNAP_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
delete process.env.AUTOSNAP_WORKSPACE_ALLOWED_HOSTS;
delete process.env.AUTOSNAP_WORKSPACE_ALLOW_PRIVATE;

const { ApiWorkspace } = require(join(root, "backend", "dist", "api-workspace.js"));
const { DatabaseService } = require(join(root, "backend", "dist", "database.service.js"));

const admin = { id: "header-admin", role: "admin", privileges: ["master_data", "api_workspace"] };

function listen() {
  const received = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", chunk => chunks.push(chunk));
    request.on("end", () => {
      received.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end('{"responseCode":"2000000"}');
    });
  });
  server.listen(0, "127.0.0.1");
  return { server, received };
}

test("API Workspace sends only the header parameters the admin defined", async () => {
  const { server, received } = listen();
  await once(server, "listening");
  const port = server.address().port;
  const db = new DatabaseService();
  try {
    await db.onModuleInit();
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,privileges,created_at) VALUES ($1,'admin@example.test','header-admin','Admin','salt','hash','admin',$2::jsonb,$3)", [admin.id, JSON.stringify(admin.privileges), now]);
    const workspace = new ApiWorkspace(db);
    const empty = await workspace.run("workspaceAdminSave", {
      code: "empty-headers", name: "Tanpa header", method: "POST", endpoint: `http://127.0.0.1:${port}/empty`, active: true,
      config: {
        headers: [],
        body: { mode: "json", template: "{}" },
        response: { scenarios: [{ id: "ok", name: "OK", httpStatus: 200 }] },
      },
    }, admin);
    const bare = await workspace.run("workspaceExecute", { serviceId: empty.id, scenarioId: "ok", body: "{\"ping\":true}" }, admin);
    assert.equal(bare.status, "PASSED");
    assert.equal(received[0].headers["x-partner-id"], undefined);
    assert.equal(received[0].headers["x-device-id"], undefined);
    assert.equal(received[0].headers["channel-id"], undefined);
    assert.equal(received[0].headers["x-signature"], undefined);
    assert.equal(received[0].headers["x-timestamp"], undefined);
    assert.equal(received[0].headers["content-type"], "application/json");
    const catalog = await workspace.run("workspaceCatalog", {}, admin);
    const listed = catalog.services.find(item => item.id === empty.id);
    assert.deepEqual(listed.headerDefinitions, []);

    received.length = 0;
    const partner = "11111111-1111-4111-8111-111111111111";
    const token = "22222222-2222-4222-8222-222222222222";
    const saved = await workspace.run("workspaceAdminSave", {
      code: "typed-headers", name: "Header diketik", method: "POST", endpoint: `http://127.0.0.1:${port}/typed`, active: true,
      config: {
        headers: [
          { id: partner, name: "X-PARTNER-ID", value: "partner-sumut", source: "literal" },
          { id: token, name: "Authorization", value: "secret-token", sensitive: true, source: "literal" },
        ],
        body: { mode: "json", template: "{}" },
        response: { scenarios: [{ id: "paid", name: "Bayar", httpStatus: 200, values: { [partner]: "partner-sumut" } }] },
      },
    }, admin);
    const run = await workspace.run("workspaceExecute", {
      serviceId: saved.id, scenarioId: "paid",
      headerOverrides: { [token]: "Bearer token-once" },
      body: "{\"amount\":9}",
    }, admin);
    assert.equal(run.status, "PASSED");
    assert.equal(received[0].headers["x-partner-id"], "partner-sumut");
    assert.equal(received[0].headers.authorization, "Bearer token-once");
    assert.equal(received[0].headers["x-signature"], undefined);
    const stored = await db.one("SELECT request_json FROM autosnap_runs WHERE id=$1", [run.historyId]);
    assert.doesNotMatch(JSON.stringify(stored), /token-once|secret-token/);
  } finally {
    await db.onModuleDestroy();
    await new Promise(resolve => server.close(resolve));
  }
});
