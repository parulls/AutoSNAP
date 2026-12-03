"use client";

import OptionalFields from "./optional-fields";
import PasswordInput from "./password-input";

function emptyCredential(): Record<string, unknown> {
  return {
    baseUrl: "", clientId: "", clientSecret: "", privateKey: "", signatureAuthPrivateKey: "",
    accessTokenUrl: "/api/v1.0/access-token/b2b", signatureAccessTokenMode: "FUNCTION", signatureServiceMode: "FUNCTION",
    signatureAccessTokenUrl: "", signatureServiceUrl: "", rsaEncoding: "base64", hmacEncoding: "base64",
    timestampConfig: { offsetMinutes: 420, includeMillis: false },
    channelId: "", deviceId: "", partnerId: "", origin: "", ipAddress: "", latitude: "", longitude: "",
  };
}

function credentialPath(raw: unknown, base: string) {
  const text = String(raw ?? "").trim();
  if (!text || !/^https?:\/\//i.test(text)) return text;
  try {
    const absolute = new URL(text);
    const baseUrl = base ? new URL(base) : null;
    if (baseUrl && absolute.origin === baseUrl.origin) {
      const prefix = baseUrl.pathname.replace(/\/$/, "") || "";
      const full = absolute.pathname + (absolute.search || "");
      if (prefix && prefix !== "/" && (full === prefix || full.startsWith(`${prefix}/`))) {
        const rest = full.slice(prefix.length) || "/";
        return rest.startsWith("/") ? rest : `/${rest}`;
      }
      return full || "/";
    }
    return absolute.pathname + (absolute.search || "");
  } catch { return text; }
}

/** Form state for a stored provider or profile. Secrets stay blank so an empty save keeps the ciphertext. */
export function presentCredential(source: Record<string, unknown> | null): Record<string, unknown> {
  if (!source) return emptyCredential();
  const base = String(source.baseUrl ?? "");
  const next: Record<string, unknown> = {
    ...emptyCredential(),
    ...source,
    clientId: String(source.clientId ?? source.clientKey ?? ""),
    clientSecret: "",
    privateKey: "",
    signatureAuthPrivateKey: "",
    accessTokenUrl: credentialPath(source.accessTokenUrl, base) || "/api/v1.0/access-token/b2b",
    signatureAccessTokenUrl: credentialPath(source.signatureAccessTokenUrl, base),
    signatureServiceUrl: credentialPath(source.signatureServiceUrl, base),
  };
  if (String(next.signatureAccessTokenMode ?? "") === "NONE") next.signatureAccessTokenMode = "FUNCTION";
  if (String(next.signatureServiceMode ?? "") === "NONE") next.signatureServiceMode = "FUNCTION";
  delete next.clientKey;
  delete next.allowPrivateKeyToSigner;
  return next;
}

type Props = {
  data: Record<string, unknown>;
  saved: (key: string) => boolean;
  onChange: (key: string, value: string | boolean | Record<string, unknown>) => void;
};

/** Credential inputs shared by Penyedia Client Simulator and the API Workspace service form. */
export default function CredentialProfileFields({ data, saved, onChange }: Props) {
  const ts = data.timestampConfig && typeof data.timestampConfig === "object" && !Array.isArray(data.timestampConfig)
    ? data.timestampConfig as { offsetMinutes?: number; includeMillis?: boolean }
    : { offsetMinutes: 420, includeMillis: false };
  const accessMode = String(data.signatureAccessTokenMode ?? "FUNCTION") === "NONE" ? "FUNCTION" : String(data.signatureAccessTokenMode ?? "FUNCTION");
  const serviceMode = String(data.signatureServiceMode ?? "FUNCTION") === "NONE" ? "FUNCTION" : String(data.signatureServiceMode ?? "FUNCTION");
  const needsSecret = serviceMode === "FUNCTION" || serviceMode === "HIT_API";
  const keyField = accessMode === "FUNCTION" ? "privateKey" : "signatureAuthPrivateKey";
  const text = (key: string, label: string, multiline = false, secret = false, maxLength?: number) => (
    <label className={`form-field${multiline ? " wide" : ""}`}><span>{label}</span>
      {multiline
        ? <textarea rows={6} required={label.endsWith("*")} spellCheck={false} value={String(data[key] ?? "")} onChange={event => onChange(key, event.target.value)} />
        : secret
          ? <PasswordInput required={label.endsWith("*")} autoComplete="off" value={String(data[key] ?? "")} onChange={event => onChange(key, event.target.value)} />
          : <input required={label.endsWith("*")} maxLength={maxLength} autoComplete="off" value={String(data[key] ?? "")} onChange={event => onChange(key, event.target.value)} />}
    </label>
  );
  const endpoint = (key: string, label: string, placeholder: string) => (
    <label className="form-field"><span>{label}</span>
      <input required={label.includes("*")} spellCheck={false} autoComplete="off" placeholder={placeholder} value={String(data[key] ?? "")} onChange={event => onChange(key, event.target.value)} />
    </label>
  );
  return <>
    {text("baseUrl", "Base URL (HTTPS) *")}
    {text("clientId", "Client ID *")}
    {text("clientSecret", !saved("clientSecret") && needsSecret ? "Client Secret *" : "Client Secret", false, true)}
    {text("partnerId", "X-PARTNER-ID *")}
    <div className="form-row-name-code">
      {text("deviceId", "X-DEVICE-ID *")}
      {text("channelId", "CHANNEL-ID *", false, false, 5)}
    </div>
    <div className="signing-pair wide">
      <label className="form-field"><span>Mode Signature Authentication *</span>
        <select required aria-label="Mode Signature Authentication *" value={accessMode} onChange={event => onChange("signatureAccessTokenMode", event.target.value)}>
          <option value="FUNCTION">Function</option>
          <option value="HIT_API">Hit API</option>
        </select>
      </label>
      {accessMode === "HIT_API" && endpoint("signatureAccessTokenUrl", "Endpoint Signature Authentication *", "/api/v1.0.0/utilities/signature-auth")}
      {accessMode === "FUNCTION"
        ? text("privateKey", `Private Key PEM${saved("privateKey") ? " (tersimpan)" : " *"}`, true)
        : <label className="form-field wide"><span>{`Private Key Signature Authentication${saved("signatureAuthPrivateKey") ? " (tersimpan)" : " *"}`}</span>
          <PasswordInput required={!saved("signatureAuthPrivateKey")} spellCheck={false} autoComplete="new-password" value={String(data.signatureAuthPrivateKey ?? "")} onChange={event => onChange("signatureAuthPrivateKey", event.target.value)} />
          <small className="helper">Tempel seluruh base64 sampai habis. Awalannya saja belum cukup karena kunci satu baris ini panjangnya ratusan karakter.</small>
        </label>}
      {saved(keyField) && <p className="helper wide">Isi hanya untuk mengganti kunci tersimpan. Kunci Function dan kunci Hit API disimpan terpisah.</p>}
    </div>
    <div className="signing-pair wide">
      <label className="form-field"><span>Mode Signature Service *</span>
        <select required aria-label="Mode Signature Service *" value={serviceMode} onChange={event => onChange("signatureServiceMode", event.target.value)}>
          <option value="FUNCTION">Function</option>
          <option value="HIT_API">Hit API</option>
        </select>
      </label>
      {serviceMode === "HIT_API" && endpoint("signatureServiceUrl", "Endpoint Signature Service *", "/api/v1.0.0/utilities/signature-service")}
    </div>
    <OptionalFields>
      <label className="form-field wide"><span>Endpoint Access Token</span>
        <input spellCheck={false} autoComplete="off" placeholder="/api/v1.0/access-token/b2b" value={String(data.accessTokenUrl ?? "")} onChange={event => onChange("accessTokenUrl", event.target.value)} />
      </label>
      <div className="form-row-compact-3">
        <label className="form-field"><span>RSA Encoding</span>
          <select aria-label="RSA Encoding" value={String(data.rsaEncoding ?? "base64")} onChange={event => onChange("rsaEncoding", event.target.value)}>
            <option value="base64">Base64</option><option value="hex">Hex</option>
          </select>
        </label>
        <label className="form-field"><span>HMAC Encoding</span>
          <select aria-label="HMAC Encoding" value={String(data.hmacEncoding ?? "base64")} onChange={event => onChange("hmacEncoding", event.target.value)}>
            <option value="base64">Base64</option><option value="hex">Hex</option>
          </select>
        </label>
        <label className="form-field"><span>Offset timezone (menit)</span>
          <input type="number" aria-label="Offset timezone (menit)" value={Number(ts.offsetMinutes ?? 420)} onChange={event => onChange("timestampConfig", { ...ts, offsetMinutes: Number(event.target.value) })} />
        </label>
      </div>
      <label className="form-field"><span>Milidetik timestamp</span>
        <select aria-label="Milidetik timestamp" value={ts.includeMillis ? "1" : "0"} onChange={event => onChange("timestampConfig", { ...ts, includeMillis: event.target.value === "1" })}>
          <option value="0">Tanpa milidetik</option><option value="1">Dengan milidetik</option>
        </select>
      </label>
      {text("origin", "ORIGIN")}
      {text("ipAddress", "X-IP-ADDRESS")}
      {text("latitude", "X-LATITUDE")}
      {text("longitude", "X-LONGITUDE")}
    </OptionalFields>
  </>;
}
