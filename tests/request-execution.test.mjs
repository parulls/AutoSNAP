import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("REQ-01 & REQ-02 & REQ-04: API Workspace timestamp generator, override safety, and managed signature with service secret", () => {
  const service = require("../backend/dist/api-service.js");
  const codec = { encrypt: (v) => `enc:${v}`, decrypt: (v) => v.replace(/^enc:/, "") };
  const raw = {
    name: "Managed Signed Service",
    method: "POST",
    endpoint: "https://api.example.test/v1/transfer",
    config: {
      headers: [
        { id: "legacy:x-timestamp", name: "X-TIMESTAMP", required: true, visible: true, source: "generator", generator: "timestamp" },
        { id: "legacy:authorization", name: "Authorization", required: true, visible: true, source: "runtime" },
        { id: "legacy:x-signature", name: "X-SIGNATURE", required: true, visible: true, source: "generator", generator: "signature" },
      ],
      signature: { fn: "snap_service", mode: "function", encoding: "base64", header: "X-SIGNATURE", secret: "my-bank-secret" },
      body: { mode: "json", template: "{\"amount\":5000}", editable: true },
      response: { scenarios: [{ id: "ok", name: "OK", httpStatus: 200 }] },
    },
  };
  const draft = service.normalizeServiceDraft(raw);
  const sealed = service.sealServiceConfig(draft.config, raw, codec);

  // Auto-generates X-TIMESTAMP and signs using that exact final timestamp
  const built = service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headers: { Authorization: "Bearer tok-123" },
  }, codec);
  const ts = built.headers.get("X-TIMESTAMP") ?? "";
  assert.match(ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);
  const bodyHash = createHash("sha256").update("{\"amount\":5000}").digest("hex").toLowerCase();
  const expectedSig = createHmac("sha512", "my-bank-secret").update(`POST:/v1/transfer:tok-123:${bodyHash}:${ts}`).digest("base64");
  assert.equal(built.headers.get("X-SIGNATURE"), expectedSig);

  // Explicit negative-test timestamp override is NEVER overwritten by generator
  const customTs = service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headerOverrides: { "legacy:x-timestamp": "2020-01-01T00:00:00+07:00", "legacy:authorization": "Bearer tok-123" },
  }, codec);
  assert.equal(customTs.headers.get("X-TIMESTAMP"), "2020-01-01T00:00:00+07:00");

  // Explicitly emptied header for negative testing stays absent
  const emptied = service.buildManagedRequest(draft.endpoint, draft.method, sealed, {
    headerOverrides: { "legacy:x-timestamp": "", "legacy:authorization": "Bearer tok-123" },
  }, codec);
  assert.equal(emptied.headers.has("X-TIMESTAMP"), false);

  // Missing secret gives clear error (not stale workspace_profiles message)
  const noSecretRaw = { ...raw, config: { ...raw.config, signature: { fn: "snap_service", mode: "function", encoding: "base64", header: "X-SIGNATURE" } } };
  const noSecretDraft = service.normalizeServiceDraft(noSecretRaw);
  const noSecretSealed = service.sealServiceConfig(noSecretDraft.config, noSecretRaw, codec);
  assert.throws(
    () => service.buildManagedRequest(noSecretDraft.endpoint, noSecretDraft.method, noSecretSealed, { headers: { Authorization: "Bearer tok-123" } }, codec),
    (err) => err?.status === 400 && /Secret untuk X-SIGNATURE belum diisi/.test(err.error) && !/Master Data service ini/.test(err.error),
  );
});

test("REQ-03: Client Simulator never silently overwrites explicit negative-test timestamp", async () => {
  const { ensureFutureTimestamp } = require("../backend/dist/simulator-signing.js");
  const fixedNow = new Date("2026-12-03T10:00:00Z");

  // Explicit past timestamp is preserved even in positive mode
  assert.equal(ensureFutureTimestamp({ offsetMinutes: 420, includeMillis: false }, "2020-01-01T00:00:00+07:00", "positive", fixedNow), "2020-01-01T00:00:00+07:00");
  // Empty timestamp auto-generates +2 min for positive, now for negative
  assert.equal(ensureFutureTimestamp({ offsetMinutes: 420, includeMillis: false }, "", "positive", fixedNow), "2026-12-03T17:02:00+07:00");
  assert.equal(ensureFutureTimestamp({ offsetMinutes: 420, includeMillis: false }, "", "negative", fixedNow), "2026-12-03T17:00:00+07:00");

  // End-to-end runClientSimulator sends the exact user-supplied expired timestamp to gateway
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://req03";
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const { DatabaseService } = require("../backend/dist/database.service.js");
  const { encrypt } = require("../backend/dist/security.js");
  const { runClientSimulator } = require("../backend/dist/simulator-run.js");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const db = new DatabaseService();
  await db.onModuleInit();
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ responseCode: "2007300", accessToken: "tok-valid" });
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'admin',TRUE,'[]'::jsonb,$7)", ["op-req3", "req3@example.test", "opreq3", "QA", "salt", "hash", now]);
    const provider = {
      id: "prov-r3", kind: "sim_provider", name: "Bank Test", parent_id: null, partner_id: null,
      data: {
        baseUrl: "https://sandbox.bank-test.example",
        clientId: "client-r3",
        clientSecret: encrypt("secret-r3"),
        privateKey: encrypt(privateKey),
        partnerId: "PARTNER-R3",
        channelId: "0001",
        deviceId: "dev-1",
        accessTokenUrl: "/api/v1.0/access-token/b2b",
        signatureAccessTokenMode: "FUNCTION",
        signatureServiceMode: "FUNCTION",
      },
    };
    const service = { id: "svc-r3", kind: "sim_service", name: "Transfer", parent_id: "prov-r3", partner_id: null, data: { method: "POST", path: "/api/v1.0/transfer", defaultBody: "{}" } };
    const snapUser = { id: "snap-r3", kind: "snap_user", name: "SNAP QA", parent_id: null, partner_id: null, data: { email: "qa@example.test", password: encrypt("pass") } };
    let sentTimestamp = "";
    const gateway = {
      submit: async (_user, form) => {
        sentTimestamp = form.timestamp;
        return {
          httpStatus: 400,
          httpSource: "target_api",
          response: { responseCode: "4000001", responseMessage: "Invalid Timestamp" },
          responseText: "",
          activity: null,
          pdf: null,
          pdfError: null,
          steps: [{ stage: "aspi_send", sentExternalId: form.externalId, formExternalId: form.externalId, expectedExternalId: form.externalId, responseCode: "4000001" }],
        };
      },
    };
    await runClientSimulator(db, [provider, service, snapUser], { id: "op-req3", name: "QA" }, {
      providerId: "prov-r3",
      serviceId: "svc-r3",
      scenarioId: "CUSTOM",
      snapUserId: "snap-r3",
      overrides: { timestamp: "2020-01-01T00:00:00+07:00", expectedHttpStatus: 400 },
    }, gateway);
    assert.equal(sentTimestamp, "2020-01-01T00:00:00+07:00");
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
});
