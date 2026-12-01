import Button from "./button";
import { useEffect, useRef, useState } from "react";
import CopyButton from "./copy-button";
import Tabs from "./tabs";
import type { ParamField } from "./api-workspace";
import UiIcon from "./ui-icon";
import type { Scenario } from "./service-scenarios";
import type { ApiTransportError } from "./api-request-diagnostics";

export type WorkspaceHeader = { id: string; name: string; description?: string; sensitive?: boolean; configured?: boolean; value?: string };
type HeaderRow = { key: string; value: string };
export type ScenarioRun = {
  status: string;
  durationMs: number;
  responseBytes: number;
  httpStatus: number | null;
  expectedHttpStatus: number | null;
  headerRows: HeaderRow[];
  body: string;
  transportError: ApiTransportError | null;
};
type Draft = { params: Record<string, string>; values: Record<string, string>; dirty: Record<string, true>; body: string };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function baseline(scenario: Scenario, header: WorkspaceHeader) {
  if (scenario.values) return scenario.values[header.id] ?? "";
  return header.sensitive ? "" : header.value ?? "";
}

function verdict(status: string) {
  if (status === "PASSED") return { label: "Lulus", tone: "passed" };
  if (status === "FAILED") return { label: "Gagal", tone: "failed" };
  if (status === "AUTOMATION_ERROR") return { label: "Eksekusi Gagal", tone: "failed" };
  return { label: status || "Selesai", tone: "" };
}

export default function WorkspaceScenarios({
  headers, parameters, scenarios, bodyMode, bodyTemplate, active, sending, focusId, resetToken,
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
  onRun: (scenarioId: string, headerOverrides: Record<string, string>, params: Record<string, string>, body?: string) => Promise<Record<string, unknown>>;
  onError: (message: string) => void;
}) {
  const [openId, setOpenId] = useState("");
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
  const emptyDraft: Draft = { values: {}, dirty: {}, params: {}, body: bodyTemplate };
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    if (focusId) setOpenId(focusId);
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
    const headerOverrides = Object.fromEntries(Object.entries(draft.dirty).map(([id]) => [id, draft.values[id] ?? ""]));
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
          transportError: object(response.transportError) ? response.transportError as ApiTransportError : null,
        },
      }));
    } catch (error) { onError((error as Error).message); }
    finally { runLock.current = false; if (alive.current) setRunningId(""); }
  }

  if (!scenarios.length) return <p className="empty-note">Service ini belum memiliki skenario. Tambahkan skenario di Master Data.</p>;

  return <div className="scenario-accordion">
    {scenarios.map((scenario, index) => {
      const open = openId === scenario.id;
      const draft = draftFor(scenario);
      const result = runs[scenario.id];
      const outcome = result ? verdict(result.status) : null;
      const tab = responseTab[scenario.id] ?? "header";
      return <section key={scenario.id} className={open ? "scenario-panel open" : "scenario-panel"}>
        <button type="button" className="scenario-panel-toggle" aria-expanded={open} onClick={() => setOpenId(open ? "" : scenario.id)}>
          <span className="scenario-index">{index + 1}</span>
          <span className="scenario-panel-title"><strong>{scenario.name}</strong><small>Expected HTTP {scenario.httpStatus}</small></span>
          {!open && outcome && <span className={`status-badge ${outcome.tone}`}>{outcome.label}</span>}
          <UiIcon name="chevronDown" className="shrink-0 scenario-chevron" />
        </button>
        <div className="scenario-panel-body" inert={!open}><div>
          <div className="scenario-panel-content">
            <section>
              <h3>Request header</h3>
              {headers.length ? <div className="scenario-header-grid">
                {headers.map(header => <label key={header.id} className="form-field">
                  <span>{header.name}</span>
                  {header.description ? <small>{header.description}</small> : null}
                  <input type={header.sensitive ? "password" : "text"} aria-label={header.name} value={shown(scenario, header, draft)} placeholder={header.sensitive && header.configured && !scenario.values ? "Rahasia tersimpan" : "Kosong"} autoComplete="off" spellCheck={false} onChange={event => change(scenario, header.id, event.target.value)} />
                </label>)}
              </div> : <p className="helper">Service ini tidak memiliki request header.</p>}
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
            {result && <section className="scenario-result" aria-live="polite">
              <div className="scenario-result-head">
                <span className={`status-badge ${outcome?.tone ?? ""}`}>{outcome?.label}</span>
                <span>Waktu <strong>{result.durationMs} ms</strong></span>
                <span>Ukuran <strong>{result.responseBytes} B</strong></span>
                {result.status === "FAILED" && <span>Expected HTTP {result.expectedHttpStatus ?? "—"} · Actual HTTP {result.httpStatus ?? "—"}</span>}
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
