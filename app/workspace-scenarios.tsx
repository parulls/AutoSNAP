import Button from "./button";
import { useEffect, useRef, useState } from "react";
import CopyButton from "./copy-button";
import Tabs from "./tabs";
import type { ParamField } from "./api-workspace";
import UiIcon from "./ui-icon";
import type { Scenario } from "./service-scenarios";
import type { ApiTransportError } from "./api-request-diagnostics";

export type WorkspaceHeader = { id: string; name: string; description?: string; sensitive?: boolean; configured?: boolean; editable?: boolean; value?: string; valueSource?: string; variable?: string; generator?: string };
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
type Draft = { params: Record<string, string>; values: Record<string, string>; dirty: Record<string, true>; off: Record<string, true>; body: string };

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
  headers, parameters, scenarios, bodyMode, bodyTemplate, active, sending, focusId, resetToken, profile,
  onRun, onError,
}: {
  headers: WorkspaceHeader[];
  parameters: ParamField[];
  scenarios: Scenario[];
  bodyMode: string;
  bodyTemplate: string;
  active: boolean;
  sending: boolean;
  focusId: string;
  resetToken: number;
  profile: ProfilePreview | null;
  onRun: (scenarioId: string, headerOverrides: Record<string, string>, params: Record<string, string>, body: string | undefined, disabledHeaderIds: string[]) => Promise<Record<string, unknown>>;
  onError: (message: string) => void;
}) {
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const [seenReset, setSeenReset] = useState(resetToken);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [runs, setRuns] = useState<Record<string, ScenarioRun>>({});
  const [responseTab, setResponseTab] = useState<Record<string, "header" | "body">>({});
  const [runningId, setRunningId] = useState("");
  const runLock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const emptyDraft: Draft = { values: {}, dirty: {}, off: {}, params: {}, body: bodyTemplate };
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    if (focusId) setOpenIds(ids => [...new Set([...ids, focusId])]);
  }
  if (resetToken !== seenReset) {
    setSeenReset(resetToken);
    setDrafts({});
  }

  function draftFor(scenario: Scenario): Draft {
    return drafts[scenario.id] ?? emptyDraft;
  }
  function shown(scenario: Scenario, header: WorkspaceHeader, draft: Draft) {
    return draft.dirty[header.id] ? draft.values[header.id] ?? "" : baseline(scenario, header);
  }
  function change(scenario: Scenario, headerId: string, value: string) {
    setDrafts(current => {
      const draft = current[scenario.id] ?? emptyDraft;
      return { ...current, [scenario.id]: { ...draft, values: { ...draft.values, [headerId]: value }, dirty: { ...draft.dirty, [headerId]: true } } };
    });
  }

  async function run(scenario: Scenario) {
    if (sending || runLock.current || !active) return;
    runLock.current = true;
    setRunningId(scenario.id);
    const draft = draftFor(scenario);
    const headerOverrides = Object.fromEntries(Object.entries(draft.dirty).flatMap(([id]) => {
      if (draft.off[id]) return [];
      const header = headers.find(item => item.id === id);
      const value = draft.values[id] ?? "";
      if ((header?.valueSource === "generator" || header?.valueSource === "profile") && !value.trim()) return [];
      return [[id, value]];
    }));
    const disabledHeaderIds = Object.keys(draft.off);
    setDrafts(current => {
      const next = current[scenario.id] ?? emptyDraft;
      const values = { ...next.values };
      const dirty = { ...next.dirty };
      for (const header of headers) if (header.valueSource === "runtime") { delete values[header.id]; delete dirty[header.id]; }
      return { ...current, [scenario.id]: { ...next, values, dirty } };
    });
    try {
      const params = Object.fromEntries(parameters.map(param => [param.name, draft.params[param.name] ?? param.defaultValue ?? ""]));
      const response = await onRun(scenario.id, headerOverrides, params, bodyMode === "none" ? undefined : draft.body, disabledHeaderIds);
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
      const tab = responseTab[scenario.id] ?? "header";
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
              {headers.length ? <div className="table-wrap"><table className="header-kv">
                <thead><tr><th></th><th>Key</th><th>Value</th></tr></thead>
                <tbody>
                  {headers.map(header => {
                    const secret = header.valueSource === "profile" && !!header.variable && profile?.secrets.includes(header.variable);
                    const preview = header.valueSource === "profile" && header.variable && !secret ? profile?.values[header.variable] : "";
                    const placeholder = header.valueSource === "generator" && !draft.dirty[header.id] ? "Otomatis"
                      : header.valueSource === "profile" && !draft.dirty[header.id] ? (secret ? "Dikelola sistem" : "Kosong")
                      : header.valueSource === "runtime" && !draft.dirty[header.id] ? "Tempel untuk pengujian ini"
                      : !draft.dirty[header.id] && (scenario.configuredValueIds?.includes(header.id) || (header.sensitive && header.configured && !scenario.values)) ? "Rahasia tersimpan"
                      : "Kosong";
                    return <tr key={header.id}>
                      <td><input type="checkbox" aria-label={`Kirim ${header.name}`} checked={!draft.off[header.id]} onChange={event => setDrafts(current => { const previous = current[scenario.id] ?? emptyDraft; const off = { ...previous.off }; if (event.target.checked) delete off[header.id]; else off[header.id] = true; return { ...current, [scenario.id]: { ...previous, off } }; })} /></td>
                      <td className="header-key"><span>{header.name}</span>{header.description && <small>{header.description}</small>}{header.name.toLowerCase() === "authorization" && <small>Untuk Bearer, isi Bearer diikuti token aktual.</small>}</td>
                      <td>
                        <input type={header.sensitive || header.valueSource === "runtime" ? "password" : "text"} aria-label={header.name} readOnly={header.editable === false} disabled={!!draft.off[header.id]} value={shown(scenario, header, draft)} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={event => change(scenario, header.id, event.target.value)} />
                        {preview && !draft.dirty[header.id] && <small className="helper">Profil: {preview}</small>}
                        {secret && !draft.dirty[header.id] && <small className="helper">Dikelola sistem</small>}
                        {!draft.dirty[header.id] && !header.valueSource && header.sensitive && (scenario.configuredValueIds?.includes(header.id) || (header.configured && !scenario.values)) && <button type="button" className="text-button" onClick={() => change(scenario, header.id, "")}>Kosongkan untuk request ini</button>}
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table></div> : <p className="helper">Service ini tidak memiliki request header.</p>}
            </section>
            {parameters.length > 0 && <section>
              <h3>Parameter URL</h3>
              <div className="scenario-header-grid">
                {parameters.map(param => <label key={`${param.in}-${param.name}`} className="form-field">
                  <span>{param.name}{param.required ? " *" : ""}</span>
                  <input aria-label={param.name} readOnly={!param.editable} required={param.required} value={draft.params[param.name] ?? param.defaultValue ?? ""}
                    onChange={event => { const value = event.target.value; setDrafts(current => { const previous = current[scenario.id] ?? emptyDraft; return { ...current, [scenario.id]: { ...previous, params: { ...previous.params, [param.name]: value } } }; }); }} />
                  <small className="helper">{param.in === "path" ? "Path" : "Query"}{param.description ? ` · ${param.description}` : ""}</small>
                </label>)}
              </div>
            </section>}
            {bodyMode !== "none" && <label className="form-field">
              <span>Body</span>
              <textarea className="json-editor" spellCheck={false} aria-label={`Body ${scenario.name}`} value={draft.body} onChange={event => { const value = event.target.value; setDrafts(current => ({ ...current, [scenario.id]: { ...(current[scenario.id] ?? emptyDraft), body: value } })); }} />
            </label>}
            <div className="inline-actions scenario-actions">
              <Button variant="secondary" aria-label={`Reset ke nilai bawaan ${scenario.name}`} disabled={sending} onClick={() => setDrafts(current => { const next = { ...current }; delete next[scenario.id]; return next; })}><UiIcon name="refresh" />Reset ke nilai bawaan</Button>
              <Button aria-label={`Jalankan ${scenario.name}`} busy={runningId === scenario.id} disabled={sending || !active} onClick={() => void run(scenario)}><UiIcon name="testing" />Jalankan</Button>
            </div>
            {result && <section className={`scenario-result${tone ? ` ${tone}` : ""}`} aria-live="polite">
              <div className="scenario-result-head">
                <span className={`status-badge ${tone}`}>{result.status}</span>
                <span>Waktu <strong>{result.durationMs} ms</strong></span>
                <span>Ukuran <strong>{result.responseBytes} B</strong></span>
                {result.status === "FAILED" && <span>Expected HTTP {result.expectedHttpStatus ?? "-"} · Actual HTTP {result.httpStatus ?? "-"}</span>}
              </div>
              {result.transportError && <p className="form-error" role="alert">{result.transportError.title}. {result.transportError.message}</p>}
              <Tabs label={`Response ${scenario.name}`} tabs={["Response Header", "Response Body"] as const}
                value={tab === "header" ? "Response Header" : "Response Body"}
                onChange={next => setResponseTab(current => ({ ...current, [scenario.id]: next === "Response Header" ? "header" : "body" }))}>
              {tab === "header" ? <div className="table-wrap response-header-table">
                <table>
                  <thead><tr><th>Key</th><th>Value</th></tr></thead>
                  <tbody>{result.headerRows.map((row, rowIndex) => <tr key={`${row.key}-${rowIndex}`}><td>{row.key}</td><td>{row.value}</td></tr>)}</tbody>
                </table>
                {!result.headerRows.length && <p className="empty-note">Tidak ada header.</p>}
              </div> : <div className="response-body-wrap">
                {result.bodyRedacted && <p className="helper">Sebagian isi response disamarkan untuk melindungi kredensial.</p>}
                <CopyButton text={result.body} label={`Salin body ${scenario.name}`} />
                <ResponseBody text={result.body} />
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
  let json = false;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); json = true; } catch { pretty = text; }
  if (!json) return <pre className="snippet-code workspace-response-body">{pretty || "Tidak ada body."}</pre>;
  // Keep large responses selectable without creating a DOM node for every JSON token.
  if (pretty.length > 65536) return <pre className="snippet-code workspace-response-body">{pretty}</pre>;
  const parts = pretty.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g);
  return <pre className="snippet-code workspace-response-body">{parts.map((part, index) => {
    const kind = part.startsWith("\"") ? (part.endsWith(":") || part.endsWith(": ") ? "key" : "string") : part === "true" || part === "false" || part === "null" ? "literal" : /^-?\d/.test(part) ? "number" : "";
    return kind ? <span key={index} className={`json-${kind}`}>{part}</span> : <span key={index}>{part}</span>;
  })}</pre>;
}
