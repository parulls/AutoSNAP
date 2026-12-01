import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.env.AUTOSNAP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const core = require(join(root, "backend", "dist", "api-workspace-core.js"));
const { parsePostman } = require(join(root, "backend", "dist", "postman-import.js"));
const { ApiWorkspace } = require(join(root, "backend", "dist", "api-workspace.js"));
const { can } = require(join(root, "backend", "dist", "privileges.js"));

const openapi = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Balance", version: "1.0" },
  paths: {
    "/balance": {
      post: {
        summary: "Inquiry",
        parameters: [{ name: "partnerId", in: "header", required: true, schema: { type: "string" } }],
        responses: { "200": { content: { "application/json": { schema: { type: "object", required: ["responseCode"], properties: { responseCode: { type: "string" } } } } } } },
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
});

test("HTTP 200 with a non-success responseCode fails the business check", () => {
  const checks = core.validateApiResponse({
    httpStatus: 200, headers: {}, bodyText: JSON.stringify({ responseCode: "4000000", responseMessage: "Failed" }),
    durationMs: 20, expectedHttpStatus: 200, expectedResponseCode: null, responseSchema: null, requiredHeaders: [], maxDurationMs: null, transportError: null,
  });
  assert.equal(checks.find(item => item.name === "Response code bisnis").status, "failed");
  const schema = core.validateApiResponse({
    httpStatus: 200, headers: {}, bodyText: JSON.stringify({ responseCode: "2000000" }), durationMs: 12,
    expectedHttpStatus: 200, expectedResponseCode: "2000000", responseSchema: { type: "object", required: ["responseCode"] }, requiredHeaders: [], maxDurationMs: 1000, transportError: null,
  });
  assert.equal(core.validationOutcome(schema), "passed");
});

test("host checks block metadata, private networks, and userinfo", () => {
  assert.match(core.workspaceUrlIssue("https://169.254.169.254/latest", []), /metadata/);
  assert.equal(core.workspaceUrlIssue("https://evil.example/v1", []), null);
  assert.match(core.workspaceUrlIssue("https://10.1.2.3/v1", []), /privat/);
  assert.match(core.workspaceUrlIssue("http://user:pass@127.0.0.1/secret", []), /password/);
  assert.equal(core.workspaceUrlIssue("http://127.0.0.1:9/balance", []), null);
});

test("variables substitute and manual bearer tokens are accepted", () => {
  const vars = new Map([["BASE_URL", "http://127.0.0.1:9"]]);
  assert.equal(core.applyVariables("{{BASE_URL}}/balance", vars), "http://127.0.0.1:9/balance");
  assert.match(core.applyVariables("{{TIMESTAMP}}", vars), /^\d{4}-\d{2}-\d{2}T/);
  assert.throws(() => core.applyVariables("{{MISSING}}", vars), error => String(error.error).includes("MISSING"));
  const manual = core.normalizeDraft({ method: "GET", url: "http://127.0.0.1/a", auth: { type: "bearer", token: "raw-token" } });
  assert.equal(manual.auth.token, "raw-token");
});

test("Postman v2.1 parser preserves request data and scripts without executing them", () => {
  const imported = parsePostman(JSON.stringify({
    info: { name: "SNAP Balance", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    event: [{ listen: "prerequest", script: { exec: ["const shared = true"] } }],
    auth: { type: "bearer", bearer: [{ key: "token", value: "{{ACCESS_TOKEN}}" }] },
    variable: [{ key: "BASE_URL", value: "https://sandbox.example.test" }, { key: "CLIENT_SECRET", value: "secret", type: "secret" }],
    item: [{ name: "Balance", item: [{
      name: "Inquiry",
      event: [{ listen: "prerequest", script: { exec: ["getXSignatureService()"] } }],
      request: { method: "POST", url: { raw: "{{BASE_URL}}/balance?channel=web", query: [{ key: "channel", value: "web" }] }, body: { mode: "raw", raw: "{\"accountNo\":\"123\"}", options: { raw: { language: "json" } } } },
    }] }],
  }));
  assert.equal(imported.kind, "collection");
  assert.equal(imported.preRequest, "const shared = true");
  assert.equal(imported.requests[0].preRequest, "getXSignatureService()");
  assert.equal(imported.requests[0].folderPath, "Balance");
  assert.equal(imported.requests[0].draft.auth.type, "bearer");
  assert.equal(imported.variables.find(item => item.key === "CLIENT_SECRET").sensitive, true);
});

test("only managed per-service actions remain available", () => {
  const workspace = new ApiWorkspace({});
  assert.throws(() => workspace.run("workspaceState", {}, { id: "user", role: "petugas" }), error => error.status === 404);
  assert.throws(() => workspace.run("workspaceSaveCollection", {}, { id: "user", role: "petugas" }), error => error.status === 404);
});

test("API Workspace privilege remains backend-gated", () => {
  assert.equal(can({ role: "petugas", privileges: ["dashboard"] }, "api_workspace"), false);
  assert.equal(can({ role: "petugas", privileges: ["api_workspace"] }, "api_workspace"), true);
  assert.equal(can({ role: "admin", privileges: [] }, "api_workspace"), true);
});

test("API Workspace tabs can switch back and refresh their own data", () => {
  const source = readFileSync(join(root, "app", "api-workspace.tsx"), "utf8");
  assert.match(source, /setSelectedRun\(null\); setTab\(item\)/);
  assert.match(source, /function refreshActiveTab\(\)/);
  assert.match(source, /setResetToken\(value => value \+ 1\)/);
  assert.match(source, /historyView\.refresh\(\)/);
  assert.match(source, /Reset form request/);
  assert.match(source, /Refresh history/);
});

test("service documentation derives ASPI-style sections from executable config", () => {
  const source = readFileSync(join(root, "app", "api-service-documentation.tsx"), "utf8");
  assert.match(source, /Overview.*Request.*Response.*Contoh/s);
  assert.match(source, /Informasi umum/);
  assert.match(source, /Sample request/);
  assert.match(source, /Daftar response code/);
  assert.match(source, /schemaFields/);
});
