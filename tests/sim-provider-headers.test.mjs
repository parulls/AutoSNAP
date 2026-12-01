import { createRequire as __createRequireHttp } from "node:module";
const __requireHttp = __createRequireHttp(import.meta.url);
const { RunEvidenceService } = __requireHttp("../backend/dist/run-evidence.js");
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createPrivateKey, generateKeyPairSync, randomBytes } from "node:crypto";

const require = createRequire(import.meta.url);
const { DatabaseService } = require("../backend/dist/database.service.js");
const { AutoSnapController } = require("../backend/dist/app.js");
const { RunEngine } = require("../backend/dist/run-engine.js");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

async function withController(run) {
  process.env.NODE_ENV = "test";
  process.env.AUTOSNAP_TEST_PGLITE = "memory://";
  process.env.AUTOSNAP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.AUTOSNAP_RECAPTCHA_SITE_KEY = "test-site";
  process.env.AUTOSNAP_RECAPTCHA_SECRET_KEY = "test-secret";
  process.env.AUTOSNAP_RECAPTCHA_HOSTNAMES = "localhost";
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true, hostname: "localhost" }) });
  const db = new DatabaseService();
  await db.onModuleInit();
  const controller = new AutoSnapController(db, new RunEngine(), null, null, new RunEvidenceService(db, null));
  let session = "";
  const call = async (action, payload = {}) => {
    const req = { headers: { cookie: session }, hostname: "localhost", body: { action, ...payload } };
    const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { return { status: this.code, body }; }, cookie(k, v) { session = `${k}=${v}`; }, clearCookie() {} };
    return controller.action(req, res);
  };
  try {
    await call("setup", { username: "cs-admin", email: "cs-admin@example.test", password: "long-password-123", recaptchaToken: "test-token" });
    await run(call, db);
  } finally {
    globalThis.fetch = savedFetch;
    await db.onModuleDestroy();
  }
}

const baseProvider = {
  kind: "sim_provider",
  name: "Bank SUMUT",
  data: {
    baseUrl: "https://dev.banksumut.co.id",
    clientId: "client-1",
    clientSecret: "secret",
    privateKey,
    partnerId: "9296",
    channelId: "0001",
    deviceId: "device-1",
    signatureAccessTokenMode: "FUNCTION",
    signatureServiceMode: "FUNCTION",
  },
};

test("sim_provider save requires CHANNEL-ID, X-DEVICE-ID, and valid X-PARTNER-ID like Dev Site headers", async () => {
  await withController(async (call, db) => {
    const missingKey = await call("save", { ...baseProvider, data: { ...baseProvider.data, privateKey: "" } });
    assert.equal(missingKey.status, 400);
    assert.match(missingKey.body.error, /Private Key PEM/);
    const hitApi = { ...baseProvider.data, signatureAccessTokenMode: "HIT_API", signatureAccessTokenUrl: "/signature-auth" };
    const invalidHit = await call("save", { ...baseProvider, data: { ...hitApi, signatureAuthPrivateKey: "invalid" } });
    assert.equal(invalidHit.status, 400);
    const missingHitKey = await call("save", { ...baseProvider, data: hitApi });
    assert.equal(missingHitKey.status, 400);
    assert.match(missingHitKey.body.error, /Private Key/);
    const pkcs8 = createPrivateKey(privateKey).export({ type: "pkcs8", format: "der" }).toString("base64");
    const pkcs1 = createPrivateKey(privateKey).export({ type: "pkcs1", format: "der" }).toString("base64");
    assert.notEqual(pkcs8, pkcs1);
    const hitSaved = await call("save", { ...baseProvider, name: "Bank HIT", data: { ...hitApi, clientId: "client-hit", partnerId: "9297", signatureAuthPrivateKey: pkcs8 } });
    assert.equal(hitSaved.status, 200);
    const { decrypt } = require("../backend/dist/security.js");
    const hitRow = await db.one("SELECT data FROM autosnap_records WHERE id=$1", [hitSaved.body.id]);
    assert.equal(decrypt(hitRow.data.signatureAuthPrivateKey), pkcs8);

    const missingChannel = await call("save", { ...baseProvider, data: { ...baseProvider.data, channelId: "" } });
    assert.equal(missingChannel.status, 400);
    assert.match(missingChannel.body.error, /CHANNEL-ID/);

    const missingDevice = await call("save", { ...baseProvider, data: { ...baseProvider.data, deviceId: "" } });
    assert.equal(missingDevice.status, 400);
    assert.match(missingDevice.body.error, /X-DEVICE-ID/);

    const longChannel = await call("save", { ...baseProvider, data: { ...baseProvider.data, channelId: "123456" } });
    assert.equal(longChannel.status, 400);
    assert.match(longChannel.body.error, /CHANNEL-ID maksimal 5/);

    const badPartner = await call("save", { ...baseProvider, data: { ...baseProvider.data, partnerId: "bad partner" } });
    assert.equal(badPartner.status, 400);
    assert.match(badPartner.body.error, /X-PARTNER-ID/);

    const ok = await call("save", baseProvider);
    assert.equal(ok.status, 200);
    const stored = await db.one("SELECT * FROM autosnap_records WHERE id=$1", [ok.body.id]);
    assert.equal(stored.partner_id, null, "sim_provider keeps partner_id column null to avoid UNIQUE clash with Dev Site");
    assert.equal(stored.data.partnerId, "9296");
    assert.equal(stored.data.channelId, "0001");
    assert.equal(stored.data.deviceId, "device-1");

    const pkcs1Full = createPrivateKey(privateKey).export({ type: "pkcs1", format: "der" }).toString("base64");
    const cutOff = await call("save", { ...baseProvider, name: "Bank cut", data: { ...hitApi, clientId: "client-cut", partnerId: "9298", privateKey: "", signatureAuthPrivateKey: pkcs1Full.slice(0, 50) } });
    assert.equal(cutOff.status, 400);
    assert.match(cutOff.body.error, /terpotong/);
    const completed = await call("save", { ...baseProvider, id: ok.body.id, data: { ...baseProvider.data, privateKey: "", signatureAccessTokenMode: "HIT_API", signatureAccessTokenUrl: "/signature-auth", signatureAuthPrivateKey: pkcs1Full.slice(0, 50) } });
    assert.equal(completed.status, 200);
    const completedRow = await db.one("SELECT data FROM autosnap_records WHERE id=$1", [ok.body.id]);
    assert.equal(decrypt(completedRow.data.signatureAuthPrivateKey), pkcs1Full);
    assert.equal(completedRow.data.privateKey, stored.data.privateKey);
    const retained = await call("save", { ...baseProvider, id: ok.body.id, data: { ...baseProvider.data, privateKey: "" } });
    assert.equal(retained.status, 200);
    assert.equal((await db.one("SELECT data FROM autosnap_records WHERE id=$1", [ok.body.id])).data.privateKey, stored.data.privateKey);
    const duplicate = await call("save", { ...baseProvider, name: "Bank lain", data: { ...baseProvider.data, clientId: "client-2" } });
    assert.equal(duplicate.status, 409);
    assert.match(duplicate.body.error, /X-PARTNER-ID sudah dipakai/);

    const serviceOk = await call("save", { kind: "sim_service", name: "Create VA", parentId: ok.body.id, data: { method: "POST", path: "/api/v1.0/transfer-va/create-va", defaultBody: "{}" } });
    assert.equal(serviceOk.status, 200);

    const serviceBadChannel = await call("save", { kind: "sim_service", name: "Create VA Bad", parentId: ok.body.id, data: { method: "POST", path: "/api/v1.0/x", channelId: "too-long", defaultBody: "{}" } });
    assert.equal(serviceBadChannel.status, 400);
    assert.match(serviceBadChannel.body.error, /CHANNEL-ID maksimal 5/);
  });
});

test("User API Workspace is no longer a Master Data kind", async () => {
  await withController(async (call) => {
    const created = await call("save", { kind: "api_workspace_user", name: "QA Integrasi", data: { username: "qa.integrasi", email: "qa@example.test" } });
    assert.equal(created.status, 400);
    const listed = await call("listMasterData", { kind: "api_workspace_user", page: 1, pageSize: 20 });
    assert.equal(listed.status, 400);
  });
});
