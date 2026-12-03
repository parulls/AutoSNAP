import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { generateKeyPairSync, randomBytes } from "node:crypto";

const require = createRequire(import.meta.url);

test("HBL-01: credential profile allows requireDeviceId=false and emits generic messages", () => {
  const { assertCredentialProfile } = require("../backend/dist/credential-profile.js");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const base = {
    baseUrl: "https://sandbox.bank-baru.example",
    clientId: "client-baru",
    clientSecret: "secret-baru",
    privateKey,
    partnerId: "PARTNER-01",
    channelId: "0001",
    deviceId: "",
    signatureAccessTokenMode: "FUNCTION",
    signatureServiceMode: "FUNCTION",
  };
  assert.throws(
    () => assertCredentialProfile({ ...base }, "penyedia", () => false),
    (err) => err?.status === 400 && /X-DEVICE-ID/.test(err.error) && !/Sumut|Batubara|9296/i.test(err.error),
  );
  const optionalDevice = { ...base, requireDeviceId: false };
  assert.doesNotThrow(() => assertCredentialProfile(optionalDevice, "penyedia", () => false));
  assert.equal(optionalDevice.deviceId, "");
});

test("HBL-02: Client Simulator HIT_API accepts custom signatureServiceUrl path and rejects auth-path mismatch", async () => {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://hbl02";
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const { DatabaseService } = require("../backend/dist/database.service.js");
  const { encrypt } = require("../backend/dist/security.js");
  const { runClientSimulator } = require("../backend/dist/simulator-run.js");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const db = new DatabaseService();
  await db.onModuleInit();
  const savedFetch = globalThis.fetch;
  const calledUrls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    calledUrls.push(u);
    if (u.includes("/access-token/")) return Response.json({ responseCode: "2007300", accessToken: "tok-valid" });
    if (u.includes("/v1/custom/sign-service")) return Response.json({ signature: "custom-remote-sig" });
    return Response.json({ responseCode: "2000000", responseMessage: "OK" });
  };
  try {
    const now = new Date().toISOString();
    await db.query("INSERT INTO autosnap_users (id,email,username,name,salt,password_hash,role,active,privileges,created_at) VALUES ($1,$2,$3,$4,$5,$6,'admin',TRUE,'[]'::jsonb,$7)", ["op-1", "op1@example.test", "op1", "QA", "salt", "hash", now]);
    const provider = {
      id: "prov-1", kind: "sim_provider", name: "Bank Baru", parent_id: null, partner_id: null,
      data: {
        baseUrl: "https://sandbox.bank-baru.example",
        clientId: "client-baru",
        clientSecret: encrypt("secret-baru"),
        privateKey: encrypt(privateKey),
        partnerId: "PARTNER-01",
        channelId: "0001",
        deviceId: "",
        requireDeviceId: false,
        accessTokenUrl: "/api/v1.0/access-token/b2b",
        signatureAccessTokenMode: "FUNCTION",
        signatureServiceMode: "HIT_API",
        signatureServiceUrl: "/v1/custom/sign-service",
      },
    };
    const service = {
      id: "svc-1", kind: "sim_service", name: "Transfer Custom", parent_id: "prov-1", partner_id: null,
      data: { method: "POST", path: "/api/v1.0/custom-transfer", defaultBody: "{\"amount\":100}", expectedHttpStatus: 200 },
    };
    const snapUser = { id: "snap-1", kind: "snap_user", name: "SNAP QA", parent_id: null, partner_id: null, data: { email: "qa@example.test", password: encrypt("pass") } };
    const gateway = {
      submit: async (_user, form) => {
        assert.equal(form.signature, "custom-remote-sig");
        return {
          httpStatus: 200,
          httpSource: "target_api",
          response: { responseCode: "2000000", responseMessage: "OK" },
          responseText: "",
          activity: null,
          pdf: null,
          pdfError: null,
          steps: [{ stage: "aspi_send", sentExternalId: form.externalId, formExternalId: form.externalId, expectedExternalId: form.externalId, responseCode: "2000000" }],
        };
      },
    };
    const res = await runClientSimulator(db, [provider, service, snapUser], { id: "op-1", name: "QA" }, { providerId: "prov-1", serviceId: "svc-1", scenarioId: "CUSTOM", snapUserId: "snap-1", overrides: { expectedHttpStatus: 200 } }, gateway);
    assert.ok(["PASSED", "COMPLETED"].includes(res.status), `unexpected status: ${res.status}`);
    assert.ok(calledUrls.some((u) => u.endsWith("/v1/custom/sign-service")));

    const mismatchProvider = { ...provider, data: { ...provider.data, signatureServiceUrl: "/api/v1.0/utilities/signature-auth" } };
    await assert.rejects(
      runClientSimulator(db, [mismatchProvider, service, snapUser], { id: "op-1", name: "QA" }, { providerId: "prov-1", serviceId: "svc-1", scenarioId: "CUSTOM", snapUserId: "snap-1", overrides: { expectedHttpStatus: 200 } }, gateway),
      (err) => err?.status === 400 && /signature-auth/i.test(err.error),
    );
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
});

test("HBL-03: applyRemoteSnapSignatures 401 fallback respects configured hex encoding", async () => {
  const service = require("../backend/dist/api-service.js");
  const codec = { encrypt: (v) => `enc:${v}`, decrypt: (v) => v.replace(/^enc:/, "") };
  const draft = service.normalizeServiceDraft({
    code: "hex-service", name: "Hex Service", method: "POST", endpoint: "https://bank.example/api/v1.0/transfer",
    config: {
      auth: { type: "bearer" },
      scripts: [{ fn: "snap_service", header: "X-SIGNATURE", payload: "hit_api", encoding: "hex", variable: "/api/v1.0/utilities/signature-service", secret: "client-secret" }],
      body: { mode: "json", template: "{\"a\":1}" },
    },
  });
  const sealed = service.sealServiceConfig(draft.config, { config: { scripts: [{ fn: "snap_service", header: "X-SIGNATURE", secret: "client-secret" }] } }, codec);
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ responseCode: "4010001", responseMessage: "Access Token Invalid" }, { status: 401 });
  try {
    const req = service.buildManagedRequest(draft.endpoint, draft.method, sealed, { headers: { authorization: "bad-token", "X-TIMESTAMP": "2026-12-03T15:00:00+07:00" } }, codec);
    await service.applyRemoteSnapSignatures({ ...req, method: "POST" }, sealed.scripts, codec);
    assert.match(req.headers.get("X-SIGNATURE") ?? "", /^[0-9a-f]{128}$/, "hex HMAC-SHA512 must be 128 lowercase hex chars");
  } finally {
    globalThis.fetch = original;
  }
});

test("HBL-04 & HBL-05: DEFAULT_SNAP_CHANNEL_ID and configuration-driven duplicateExternalIdAllowed", () => {
  const { DEFAULT_SNAP_CHANNEL_ID, withSentProfile } = require("../backend/dist/header-profile.js");
  const { duplicateExternalIdAllowed } = require("../backend/dist/client-simulator-scenarios.js");
  assert.equal(DEFAULT_SNAP_CHANNEL_ID, "95221");
  const filled = withSentProfile({ data: { clientId: "c1" } });
  assert.equal(filled.data.channelId, DEFAULT_SNAP_CHANNEL_ID);

  assert.equal(duplicateExternalIdAllowed("https://api.bank.co.id", false, "sandbox"), true);
  assert.equal(duplicateExternalIdAllowed("https://api.bank.co.id", false, "sit"), true);
  assert.equal(duplicateExternalIdAllowed("https://sandbox.bank.co.id", false, "production"), false);
  assert.equal(duplicateExternalIdAllowed("https://snap-sit.bank.co.id", false), true);
  assert.equal(duplicateExternalIdAllowed("https://staging.bank.co.id", false), true);
  assert.equal(duplicateExternalIdAllowed("https://api.bank.co.id", false), false);
  assert.equal(duplicateExternalIdAllowed("https://api.bank.co.id", true, "production"), true);
});

test("HBL-06: API Workspace service save preserves scenario.body and existing managed scripts", () => {
  const service = require("../backend/dist/api-service.js");
  const draft = service.normalizeServiceDraft({
    name: "Dynamic Service", method: "POST", endpoint: "https://api.example.test/v1/orders",
    config: {
      headers: [{ id: "legacy:x-external-id", name: "X-EXTERNAL-ID", required: true, visible: true, source: "generator", generator: "external_id" }],
      body: { mode: "json", template: "{\"default\":true}" },
      response: {
        scenarios: [{ id: "scen-1", name: "Custom Body Scenario", httpStatus: 201, body: "{\"custom\":42}" }],
      },
    },
  });
  assert.equal(draft.config.response.scenarios[0].body, "{\"custom\":42}");
  assert.equal(draft.config.scripts.some((s) => s.fn === "external_id"), true);

  // Re-saving with preserved valueSource (omitted source when not cleared) and scenario.body keeps both intact
  const resaved = service.normalizeServiceDraft({
    name: "Dynamic Service Renamed", method: "POST", endpoint: "https://api.example.test/v1/orders",
    config: {
      headers: [{ id: "legacy:x-external-id", name: "X-EXTERNAL-ID", required: true, visible: true }],
      body: draft.config.body,
      response: {
        scenarios: [{ id: "scen-1", name: "Custom Body Scenario", httpStatus: 201, body: "{\"custom\":42}" }],
      },
    },
  }, draft.config);
  assert.equal(resaved.config.response.scenarios[0].body, "{\"custom\":42}");
  assert.equal(resaved.config.scripts.some((s) => s.fn === "external_id"), true);
});
