import { validateHeaderProfile } from "./balance";
import { decrypt } from "./security";
import { normalizeEndpointPath, normalizeHitApiPrivateKey, normalizeRsaPem, normalizeSignatureMode } from "./simulator-signing";

/** Same key normalization as Penyedia Client Simulator. Blank or the mask keeps the stored secret. */
export function normalizeCredentialSecrets(incoming: Record<string, unknown>, previous?: Record<string, unknown>) {
  const typedKey = incoming.privateKey;
  if (typeof typedKey === "string" && typedKey && typedKey !== "••••••••") incoming.privateKey = normalizeRsaPem(typedKey);
  const typedHit = incoming.signatureAuthPrivateKey;
  if (typeof typedHit === "string" && typedHit && typedHit !== "••••••••") {
    let related = typeof incoming.privateKey === "string" && incoming.privateKey.includes("BEGIN") ? incoming.privateKey : "";
    if (!related && previous?.privateKey) {
      try { related = decrypt(String(previous.privateKey)); } catch { related = ""; }
    }
    incoming.signatureAuthPrivateKey = normalizeHitApiPrivateKey(typedHit, related);
  }
}

/**
 * Field rules shared with Penyedia Client Simulator.
 * `partnerTaken` is checked only after the partner id itself is valid.
 * Caller decides uniqueness: providers against providers, profiles against profiles.
 */
export function assertCredentialProfile(data: Record<string, unknown>, noun: "penyedia" | "profil" | "service", partnerTaken: (partner: string) => boolean) {
  const label = noun === "penyedia" ? "penyedia" : noun === "service" ? "service" : "profil";
  try {
    if (new URL(String(data.baseUrl ?? "")).protocol !== "https:") throw { error: `Base URL ${label} wajib HTTPS.`, status: 400 };
  } catch (error) {
    if (error && typeof error === "object" && "error" in error) throw error;
    throw { error: `Base URL ${label} wajib HTTPS.`, status: 400 };
  }
  const clientId = String(data.clientId ?? "").trim();
  const legacyKey = String(data.clientKey ?? "").trim();
  if (clientId && legacyKey && clientId !== legacyKey) throw { error: "Client ID dan Client Key lama berbeda. Simpan ulang dengan satu nilai Client ID yang benar.", status: 400 };
  const resolved = clientId || legacyKey;
  if (!resolved) throw { error: `Client ID ${label} wajib diisi.`, status: 400 };
  data.clientId = resolved;
  delete data.clientKey;
  const partner = String(data.partnerId ?? "").trim();
  if (!partner) throw { error: `X-PARTNER-ID ${label} wajib diisi.`, status: 400 };
  if (!/^[A-Za-z0-9._-]{1,36}$/.test(partner)) throw { error: "X-PARTNER-ID maksimal 36 karakter tanpa spasi.", status: 400 };
  if (partnerTaken(partner)) throw { error: `X-PARTNER-ID sudah dipakai ${noun === "penyedia" ? "penyedia lain" : noun === "service" ? "service lain" : "profil lain"}.`, status: 409 };
  data.partnerId = partner;
  const channelId = String(data.channelId ?? "").trim();
  const deviceId = String(data.deviceId ?? "").trim();
  if (!channelId) throw { error: `CHANNEL-ID ${label} wajib diisi.`, status: 400 };
  if (channelId.length > 5) throw { error: "CHANNEL-ID maksimal 5 karakter.", status: 400 };
  if (data.requireDeviceId !== false && !deviceId) throw { error: `X-DEVICE-ID ${label} wajib diisi.`, status: 400 };
  data.channelId = channelId;
  data.deviceId = deviceId;
  for (const field of ["origin", "ipAddress", "latitude", "longitude"] as const) if (field in data) data[field] = String(data[field] ?? "").trim();
  const headerErrors = validateHeaderProfile(data);
  if (headerErrors.length) throw { error: headerErrors.join(" "), status: 400 };
  try {
    data.signatureAccessTokenMode = normalizeSignatureMode(data.signatureAccessTokenMode ?? "FUNCTION");
    data.signatureServiceMode = normalizeSignatureMode(data.signatureServiceMode ?? "FUNCTION");
  } catch (error) {
    const message = error && typeof error === "object" && "error" in error ? String((error as { error: unknown }).error) : "Mode signature tidak valid.";
    throw { error: message, status: 400 };
  }
  if (data.signatureAccessTokenMode === "HIT_API" && !String(data.signatureAccessTokenUrl ?? "").trim()) throw { error: "Endpoint Signature Authentication wajib untuk mode HIT_API.", status: 400 };
  if (data.signatureServiceMode === "HIT_API" && !String(data.signatureServiceUrl ?? "").trim()) throw { error: "Endpoint Signature Service wajib untuk mode HIT_API.", status: 400 };
  if (data.signatureAccessTokenMode === "FUNCTION" && !data.privateKey) throw { error: "Private Key PEM wajib untuk Function Signature Authentication.", status: 400 };
  if (data.signatureAccessTokenMode === "HIT_API" && !data.signatureAuthPrivateKey) throw { error: "Private Key wajib untuk Hit API Signature Authentication.", status: 400 };
  if (data.signatureServiceMode !== "NONE" && !data.clientSecret) throw { error: "Client Secret wajib untuk Signature Service.", status: 400 };
  if (data.rsaEncoding && !["hex", "base64"].includes(String(data.rsaEncoding))) throw { error: "Encoding RSA harus hex atau base64.", status: 400 };
  if (data.hmacEncoding && !["hex", "base64"].includes(String(data.hmacEncoding))) throw { error: "Encoding HMAC harus hex atau base64.", status: 400 };
  const baseUrl = String(data.baseUrl ?? "").trim();
  try {
    data.accessTokenUrl = normalizeEndpointPath(String(data.accessTokenUrl ?? "").trim() || "/api/v1.0/access-token/b2b", baseUrl);
    data.signatureAccessTokenUrl = normalizeEndpointPath(String(data.signatureAccessTokenUrl ?? ""), baseUrl);
    data.signatureServiceUrl = normalizeEndpointPath(String(data.signatureServiceUrl ?? ""), baseUrl);
  } catch (error) {
    const message = error && typeof error === "object" && "error" in error ? String((error as { error: unknown }).error) : "Endpoint tidak valid.";
    throw { error: message, status: 400 };
  }
  const ts = data.timestampConfig && typeof data.timestampConfig === "object" && !Array.isArray(data.timestampConfig) ? data.timestampConfig as Record<string, unknown> : { offsetMinutes: 420, includeMillis: false };
  const offset = Number(ts.offsetMinutes ?? 420);
  if (!Number.isFinite(offset) || Math.abs(offset) > 14 * 60) throw { error: "Offset timezone timestamp tidak valid.", status: 400 };
  data.timestampConfig = { offsetMinutes: Math.trunc(offset), includeMillis: ts.includeMillis === true };
  delete data.portalUrl;
  delete data.config;
  delete data.allowPrivateKeyToSigner;
}
