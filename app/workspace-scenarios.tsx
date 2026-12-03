import IconButton from "./icon-button";
import { useEffect, useRef, useState } from "react";
import CopyButton from "./copy-button";
import JsonValueTable from "./json-value-table";
import Tabs from "./tabs";
import type { ParamField } from "./api-workspace";
import UiIcon from "./ui-icon";
import type { Scenario } from "./service-scenarios";
import type { ApiTransportError } from "./api-request-diagnostics";

export type WorkspaceHeader = { id: string; name: string; description?: string; sensitive?: boolean; required?: boolean; visible?: boolean; configured?: boolean; editable?: boolean; value?: string; valueSource?: string; variable?: string; generator?: string };
export type ProfilePreview = { id: string; name: string; values: Record<string, string>; secrets: string[] };
type HeaderRow = { key: string; value: string };
export type ScenarioRun = {
  status: string;
  durationMs: number;
  responseBytes: number;
  httpStatus: number | null;
  expectedHttpStatus: number | null;
  headerRows: HeaderRow[];
  body: string;
  bodyRedacted: boolean;
  transportError: ApiTransportError | null;
};
type Draft = { params: Record<string, string>; values: Record<string, string>; dirty: Record<string, true>; body: string };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function httpExpectationClass(status: string | number) {
  const code = Number(status);
  if (code >= 500 && code < 600) return "http-5";
  if (code >= 400 && code < 500) return "http-4";
  if (code >= 300 && code < 400) return "http-3";
  if (code >= 200 && code < 300) return "http-2";
  return "http-n";
}

function baseline(scenario: Scenario, header: WorkspaceHeader) {
  if (scenario.values) return scenario.values[header.id] ?? "";
  return header.sensitive ? "" : header.value ?? "";
}


export default function WorkspaceScenarios({
  headers, parameters, scenarios, bodyMode, bodyTemplate, sending, focusId, resetToken, profile,
  onRun, onError,
}: {
  headers: WorkspaceHeader[];
  parameters: ParamField[];
  scenarios: Scenario[];
  bodyMode: string;
  bodyTemplate: string;
  sending: boolean;
  focusId: string;
  resetToken: number;
  profile: ProfilePreview | null;
  onRun: (scenarioId: string, headerOverrides: Record<string, string>, params: Record<string, string>, body: string | undefined) => Promise<Record<string, unknown>>;
  onError: (message: string) => void;
}) {
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const [seenReset, setSeenReset] = useState(resetToken);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [runs, setRuns] = useState<Record<string, ScenarioRun>>({});
  const [responseTab, setResponseTab] = useState<Record<string, "body" | "header">>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, Record<string, string>>>({});
  const [runningId, setRunningId] = useState("");
  const runLock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const emptyDraft: Draft = { values: {}, dirty: {}, params: {}, body: bodyTemplate };
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    if (focusId) setOpenIds(ids => [...new Set([...ids, focusId])]);
  }
  if (resetToken !== seenReset) {
    setSeenReset(resetToken);
    setDrafts({});
  }

  function draftFor(scenario: Scenario): Draft {
    if (drafts[scenario.id]) return drafts[scenario.id];
    const baseBody = typeof scenario.body === "string" && scenario.body.trim() ? scenario.body : bodyTemplate;
    return { values: {}, dirty: {}, params: {}, body: baseBody };
  }
  function shown(scenario: Scenario, header: WorkspaceHeader, draft: Draft) {
    return draft.dirty[header.id] ? draft.values[header.id] ?? "" : baseline(scenario, header);
  }
  function clearFieldError(scenarioId: string, key: string) {
    setFieldErrors(current => {
      const existing = current[scenarioId];
      if (!existing || !existing[key]) return current;
      const next = { ...existing };
      delete next[key];
      return { ...current, [scenarioId]: next };
    });
  }

  function change(scenario: Scenario, headerId: string, value: string) {
    clearFieldError(scenario.id, `header:${headerId}`);
    setDrafts(current => {
      const draft = current[scenario.id] ?? emptyDraft;
      return { ...current, [scenario.id]: { ...draft, values: { ...draft.values, [headerId]: value }, dirty: { ...draft.dirty, [headerId]: true } } };
    });
  }

  const visibleHeaders = headers.filter(header => header.visible !== false);

  async function run(scenario: Scenario) {
    if (sending || runLock.current) return;
    const draft = draftFor(scenario);
    const nextErrors: Record<string, string> = {};
    let firstMessage = "";
    for (const header of visibleHeaders) {
      if (!header.required) continue;
      const storedSecret = !header.valueSource && header.sensitive && (scenario.configuredValueIds?.includes(header.id) || (header.configured && !scenario.values));
      const autoSource = header.valueSource === "generator" || header.valueSource === "profile";
      const hasFallback = !draft.dirty[header.id] && (storedSecret || autoSource);
      const currentValue = shown(scenario, header, draft).trim();
      if (!hasFallback && !currentValue) {
        const message = `Header wajib (${header.name}) belum diisi. Isi nilai ${header.name} sebelum menjalankan request.`;
        nextErrors[`header:${header.id}`] = message;
        if (!firstMessage) firstMessage = message;
      }
    }
    for (const param of parameters) {
      if (!param.required) continue;
      const value = (draft.params[param.name] ?? param.defaultValue ?? "").trim();
      if (!value) {
        const message = `Parameter wajib (${param.name}) belum diisi. Isi nilai ${param.name} sebelum menjalankan request.`;
        nextErrors[`param:${param.name}`] = message;
        if (!firstMessage) firstMessage = message;
      }
    }
    if (firstMessage) {
      setFieldErrors(current => ({ ...current, [scenario.id]: nextErrors }));
      onError("");
      return;
    }
    setFieldErrors(current => {
      if (!current[scenario.id]) return current;
      const next = { ...current };
      delete next[scenario.id];
      return next;
    });
    runLock.current = true;
    setRunningId(scenario.id);
    const visibleIds = new Set(visibleHeaders.map(header => header.id));
    const headerOverrides = Object.fromEntries(Object.entries(draft.dirty).filter(([id]) => visibleIds.has(id)).map(([id]) => [id, draft.values[id] ?? ""]));
    setDrafts(current => {
      const next = current[scenario.id] ?? emptyDraft;
      const values = { ...next.values };
      const dirty = { ...next.dirty };
      for (const header of headers) if (header.valueSource === "runtime") { delete values[header.id]; delete dirty[header.id]; }
      return { ...current, [scenario.id]: { ...next, values, dirty } };
    });
    try {
      const params = Object.fromEntries(parameters.map(param => [param.name, draft.params[param.name] ?? param.defaultValue ?? ""]));
      const response = await onRun(scenario.id, headerOverrides, params, bodyMode === "none" ? undefined : draft.body);
      if (!alive.current) return;
      const listed = Array.isArray(response.headerRows) ? response.headerRows.filter(object).map(row => ({ key: String(row.key ?? ""), value: String(row.value ?? "") })) : [];
      const rows = listed.length || !object(response.headers) ? listed : Object.entries(response.headers).map(([key, value]) => ({ key, value: String(value ?? "") }));
      setRuns(current => ({
        ...current,
        [scenario.id]: {
          status: String(response.status ?? ""),
          durationMs: Number(response.durationMs ?? 0),
          responseBytes: Number(response.responseBytes ?? 0),
          httpStatus: response.httpStatus == null ? null : Number(response.httpStatus),
          expectedHttpStatus: response.expectedHttpStatus == null ? Number(scenario.httpStatus) : Number(response.expectedHttpStatus),
          headerRows: rows,
          body: String(response.body ?? ""),
          bodyRedacted: response.bodyRedacted === true,
          transportError: object(response.transportError) ? response.transportError as ApiTransportError : null,
        },
      }));
    } catch (error) { onError((error as Error).message); }
    finally { runLock.current = false; if (alive.current) setRunningId(""); }
  }

  if (!scenarios.length) return <p className="empty-note">Service ini belum memiliki skenario. Tambahkan skenario di Master Data.</p>;

  return <div className="scenario-accordion">
    {scenarios.map((scenario, index) => {
      const open = openIds.includes(scenario.id);
      const draft = draftFor(scenario);
      const result = runs[scenario.id];
      const tone = result?.status.toLowerCase() ?? "";
      const tab = responseTab[scenario.id] ?? "body";
      const scenarioErrors = fieldErrors[scenario.id] ?? {};
      const httpClass = httpExpectationClass(scenario.httpStatus);
      return <section key={scenario.id} className={`scenario-panel ${httpClass}${open ? " open" : ""}${runningId === scenario.id ? " is-running" : ""}`}>
        <button type="button" className="scenario-panel-toggle" aria-expanded={open} onClick={() => setOpenIds(ids => open ? ids.filter(id => id !== scenario.id) : [...ids, scenario.id])}>
          <span className="scenario-index">{index + 1}</span>
          <span className="scenario-panel-title"><strong>{scenario.name}</strong><small>Expected HTTP {scenario.httpStatus}</small></span>
          {!open && result && <span className={`status-badge ${tone}`}>{result.status}</span>}
          <UiIcon name="chevronDown" className="shrink-0 scenario-chevron" />
        </button>
        <div className="scenario-panel-body" inert={!open}><div>
          <div className="scenario-panel-content">
            <section>
              <h3>Request header</h3>
              {visibleHeaders.length ? <div className="table-wrap"><table className="header-kv">
                <thead><tr><th>Key</th><th>Value</th></tr></thead>
                <tbody>
                  {visibleHeaders.map(header => {
                    const secret = header.valueSource === "profile" && !!header.variable && profile?.secrets.includes(header.variable);
                    const preview = header.valueSource === "profile" && header.variable && !secret ? profile?.values[header.variable] : "";
                    const storedSecret = !header.valueSource && header.sensitive && (scenario.configuredValueIds?.includes(header.id) || (header.configured && !scenario.values));
                    const autoSource = header.valueSource === "generator" || header.valueSource === "profile";
                    const placeholder = header.valueSource === "generator" && !draft.dirty[header.id] ? "Otomatis"
                      : header.valueSource === "profile" && !draft.dirty[header.id] ? (secret ? "Dikelola sistem" : "Kosong")
                      : header.valueSource === "runtime" && !draft.dirty[header.id] ? "Tempel untuk pengujian ini"
                      : !draft.dirty[header.id] && storedSecret ? "Rahasia tersimpan"
                      : draft.dirty[header.id] && !(draft.values[header.id] ?? "").trim() ? "Tidak dikirim"
                      : header.required ? "Wajib diisi"
                      : "Kosong";
                    return <tr key={header.id}>
                      <td className="header-key"><span>{header.name}{header.required ? " *" : ""}</span>{header.description && <small>{header.description}</small>}{header.name.toLowerCase() === "authorization" && <small>Untuk Bearer, isi Bearer diikuti token aktual.</small>}</td>
                      <td>
                        <div className="field-input-row">
                          <input type={header.sensitive || header.valueSource === "runtime" ? "password" : "text"} aria-label={header.name} aria-invalid={scenarioErrors[`header:${header.id}`] ? true : undefined} readOnly={header.editable === false} value={shown(scenario, header, draft)} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={event => change(scenario, header.id, event.target.value)} />
                          {!draft.dirty[header.id] && (storedSecret || autoSource) && <IconButton action="clear" size="sm" label="Kosongkan untuk request ini" onClick={() => change(scenario, header.id, "")} />}
                        </div>
                        {scenarioErrors[`header:${header.id}`] && <small className="field-error" role="alert">{scenarioErrors[`header:${header.id}`]}</small>}
                        {preview && !draft.dirty[header.id] && <small className="helper">Profil: {preview}</small>}
                        {secret && !draft.dirty[header.id] && <small className="helper">Dikelola sistem</small>}
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table></div> : <p className="helper">{headers.length ? "Semua request header disembunyikan oleh Master Data." : "Service ini tidak memiliki request header."}</p>}
            </section>
            {parameters.length > 0 && <section>
              <h3>Parameter URL</h3>
              <div className="table-wrap"><table className="header-kv">
                <thead><tr><th>Key</th><th>Value</th></tr></thead>
                <tbody>
                  {parameters.map(param => <tr key={`${param.in}-${param.name}`}>
                    <td className="header-key"><span>{param.name}{param.required ? " *" : ""}</span><small>{param.in === "path" ? "Path" : "Query"}{param.description ? ` · ${param.description}` : ""}</small></td>
                    <td>
                      <input type="text" aria-label={param.name} aria-invalid={scenarioErrors[`param:${param.name}`] ? true : undefined} readOnly={!param.editable} required={param.required} value={draft.params[param.name] ?? param.defaultValue ?? ""}
                        onChange={event => { const value = event.target.value; clearFieldError(scenario.id, `param:${param.name}`); setDrafts(current => { const previous = current[scenario.id] ?? emptyDraft; return { ...current, [scenario.id]: { ...previous, params: { ...previous.params, [param.name]: value } } }; }); }} />
                      {scenarioErrors[`param:${param.name}`] && <small className="field-error" role="alert">{scenarioErrors[`param:${param.name}`]}</small>}
                    </td>
                  </tr>)}
                </tbody>
              </table></div>
            </section>}
            {bodyMode !== "none" && <label className="form-field">
              <span>Body</span>
              <textarea className="json-editor" spellCheck={false} aria-label={`Body ${scenario.name}`} value={draft.body} onChange={event => { const value = event.target.value; setDrafts(current => ({ ...current, [scenario.id]: { ...(current[scenario.id] ?? emptyDraft), body: value } })); }} />
            </label>}
            <div className="inline-actions scenario-actions">
              <IconButton action="reset" label={`Reset ke nilai bawaan ${scenario.name}`} disabled={sending} onClick={() => { setFieldErrors(current => { const next = { ...current }; delete next[scenario.id]; return next; }); setDrafts(current => { const next = { ...current }; delete next[scenario.id]; return next; }); }} />
              <IconButton action="run" label={`Jalankan ${scenario.name}`} busy={runningId === scenario.id} disabled={sending} onClick={() => void run(scenario)} />
            </div>
            {result && <section className={`scenario-result${tone ? ` ${tone}` : ""}`} aria-live="polite">
              <div className="scenario-result-head">
                <span className={`status-badge ${tone}`}>{result.status}</span>
                <span>Waktu <strong>{result.durationMs} ms</strong></span>
                <span>Ukuran <strong>{result.responseBytes} B</strong></span>
                {result.status === "FAILED" && <span>Expected HTTP {result.expectedHttpStatus ?? "-"} · Actual HTTP {result.httpStatus ?? "-"}</span>}
              </div>
              {result.transportError && <p className="form-error" role="alert">{result.transportError.title}. {result.transportError.message}</p>}
              <Tabs label={`Response ${scenario.name}`} tabs={["Response Body", "Response Header"] as const}
                value={tab === "body" ? "Response Body" : "Response Header"}
                onChange={next => setResponseTab(current => ({ ...current, [scenario.id]: next === "Response Body" ? "body" : "header" }))}>
              {tab === "body" ? <div className="response-body-wrap">
                {result.bodyRedacted && <p className="helper">Sebagian isi response disamarkan untuk melindungi kredensial.</p>}
                <CopyButton text={result.body} label={`Salin body ${scenario.name}`} />
                <ResponseBody text={result.body} />
              </div> : <div className="table-wrap response-header-table">
                <table>
                  <thead><tr><th>Key</th><th>Value</th></tr></thead>
                  <tbody>{result.headerRows.map((row, rowIndex) => <tr key={`${row.key}-${rowIndex}`}><td>{row.key}</td><td>{row.value}</td></tr>)}</tbody>
                </table>
                {!result.headerRows.length && <p className="empty-note">Tidak ada header.</p>}
              </div>}
              </Tabs>
            </section>}
          </div>
        </div></div>
      </section>;
    })}
  </div>;
}

function ResponseBody({ text }: { text: string }) {
  let pretty = text;
  let parsed: unknown = undefined;
  let json = false;
  try {
    parsed = JSON.parse(text);
    pretty = JSON.stringify(parsed, null, 2);
    json = true;
  } catch {
    pretty = text;
  }
  if (!json) return <pre className="snippet-code workspace-response-body">{pretty || "Tidak ada body."}</pre>;
  // Keep large responses selectable without creating a DOM node for every JSON token.
  const rawBlock = pretty.length > 65536
    ? <pre className="snippet-code workspace-response-body">{pretty}</pre>
    : (() => {
      const parts = pretty.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g);
      return <pre className="snippet-code workspace-response-body">{parts.map((part, index) => {
        const kind = part.startsWith("\"") ? (part.endsWith(":") || part.endsWith(": ") ? "key" : "string") : part === "true" || part === "false" || part === "null" ? "literal" : /^-?\d/.test(part) ? "number" : "";
        return kind ? <span key={index} className={`json-${kind}`}>{part}</span> : <span key={index}>{part}</span>;
      })}</pre>;
    })();
  return <>
    {rawBlock}
    <JsonValueTable value={parsed} primitiveLabel="Response Body" />
  </>;
}
