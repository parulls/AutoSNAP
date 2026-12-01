"use client";

import { useState } from "react";
import { scriptNeedsSecret, type ScriptRow } from "./service-script";

const beforePlaceholder = `const endPointUrl = "/api/v1.0.0/transfer-va/create-vagov"

pm.collectionVariables.set("endPointUrl", endPointUrl)

let requestBody = JSON.parse(pm.request.body.raw);

const prefixVa = pm.collectionVariables.get("prefixVa")
const prefixReal = pm.collectionVariables.get("prefixReal")
const clientIdGov = pm.collectionVariables.get("clientIdGov")

if (requestBody.partnerServiceId !== undefined) {
    requestBody.partnerServiceId = prefixVa;
}

if (requestBody.additionalInfo !== undefined) {
    if (requestBody.additionalInfo.clientid !== undefined) {
        requestBody.additionalInfo.clientid = clientIdGov
    }
    if (requestBody.additionalInfo.prefix_real !== undefined) {
        requestBody.additionalInfo.prefix_real = prefixReal
    }
}

pm.request.body.raw = JSON.stringify(requestBody);

eval(pm.collectionVariables.get("getXSignatureServiceFunction"));
getXSignatureService()`;

const afterPlaceholder = `pm.test("Status code is 200", function () {
    pm.response.to.have.status(200);
});

pm.test("Response code", function () {
    const json = pm.response.json();
    pm.expect(json.responseCode).to.eql("2000000");
});`;

export default function ServiceScriptEditor({ before, after, rows, active, onBefore, onAfter, onSecret }: {
  before: string;
  after: string;
  rows: ScriptRow[];
  active: boolean;
  onBefore: (text: string) => void;
  onAfter: (text: string) => void;
  onSecret: (fn: string, header: string, secret: string) => void;
}) {
  const [part, setPart] = useState<"before" | "after">("before");
  const secrets = rows.filter(row => scriptNeedsSecret(row.fn));

  return <div className="script-editor-panel">
    <div className="tabs" role="tablist" aria-label="Script">
      <button type="button" role="tab" aria-selected={part === "before"} className={part === "before" ? "active" : ""} onClick={() => setPart("before")}>Before Request</button>
      <button type="button" role="tab" aria-selected={part === "after"} className={part === "after" ? "active" : ""} onClick={() => setPart("after")}>After Response</button>
    </div>
    {part === "before" ? <>
      <p className="helper">Pre-request script, sama seperti di Postman. getXSignatureService() dan getXSignatureAccessToken() dijalankan sebagai function SNAP.</p>
      {rows.some(row => row.payload === "hit_api") && <p className="helper">X-SIGNATURE untuk service ini diambil dari layanan signature bank, memakai private key atau client secret di bawah. Private key tidak dihitung ulang di aplikasi.</p>}
      <textarea className="json-editor script-editor" aria-label="Before Request" spellCheck={false} value={before} placeholder={beforePlaceholder} onChange={event => onBefore(event.target.value)} />
      {secrets.map(row => <label key={`${row.fn}-${row.header}`} className="form-field script-secret">
        <span>{row.fn === "snap_access_token" ? "Private key" : "Secret"} {row.header}{active && !row.secretConfigured ? " *" : ""}</span>
        {row.fn === "snap_access_token"
          ? <textarea rows={4} spellCheck={false} autoComplete="off" required={active && !row.secretConfigured} value={row.secret} placeholder={row.secretConfigured ? "Tersimpan" : "-----BEGIN PRIVATE KEY-----"} onChange={event => onSecret(row.fn, row.header, event.target.value)} />
          : <input type="password" autoComplete="off" required={active && !row.secretConfigured} value={row.secret} placeholder={row.secretConfigured ? "Tersimpan" : ""} onChange={event => onSecret(row.fn, row.header, event.target.value)} />}
      </label>)}
    </> : <>
      <p className="helper">Tests script. pm.response.to.have.status() dan responseCode mengisi kontrak response.</p>
      <textarea className="json-editor script-editor" aria-label="After Response" spellCheck={false} value={after} placeholder={afterPlaceholder} onChange={event => onAfter(event.target.value)} />
    </>}
  </div>;
}
