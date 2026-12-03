"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import AppModal from "./app-modal";
import Button from "./button";
import IconButton from "./icon-button";
import UiIcon from "./ui-icon";
import JsonValueTable, { formatJsValue, jsonArrayItems, jsonObjectFields, jsValueKind, type JsonValueKind } from "./json-value-table";
import type { Api } from "./model";
import { navigateTabs } from "./tabs";

type Parameter = {
  name: string;
  type?: "text" | "secret" | "timestamp";
  value?: string;
  configured?: boolean;
  visible?: boolean;
  required?: boolean;
};
type Definition = { description?: string; parameters: Parameter[]; body: string };

function maskParameterInput(parameter: Parameter) {
  if (parameter.type === "secret" || parameter.value?.includes("PRIVATE KEY-----")) return true;
  return /(?:privatekey(?:pem)?|secret(?:key)?|password|token|apikey|authorization)$/i.test(parameter.name.replaceAll("_", ""));
}

function parameterTypeLabel(parameter: Parameter) {
  if (maskParameterInput(parameter)) return "Rahasia";
  if (parameter.type === "timestamp" || /^(?:x_?)?timestamp$/i.test(parameter.name)) return "Timestamp";
  return "Teks";
}

function preserveMultilinePaste(event: ClipboardEvent<HTMLInputElement>, onChangeValue: (next: string) => void) {
  const pasted = event.clipboardData.getData("text");
  if (!/[\r\n]/.test(pasted)) return;
  event.preventDefault();
  const input = event.currentTarget;
  // Keep explicit \n escapes for PEM blocks; collapse newlines to spaces for JSON or general text so JSON.parse stays valid.
  const replacement = /PRIVATE KEY-----/.test(pasted) ? pasted.replace(/\r\n?|\n/g, "\\n") : pasted.replace(/\r\n?|\n/g, " ");
  input.setRangeText(replacement, input.selectionStart ?? 0, input.selectionEnd ?? input.value.length, "end");
  onChangeValue(input.value);
}

export type FunctionEntry = { entryType: "function"; id: string; name: string; updatedAt: string; functionDefinition: Definition };
export type FunctionOutput = { value: unknown; resultType?: "undefined" };
export type JsValueKind = JsonValueKind;
export { formatJsValue, jsValueKind, jsonObjectFields as functionResultFields, jsonArrayItems as functionResultItems };

export function functionResultText(output: FunctionOutput) {
  if (output.resultType === "undefined") return "";
  if (typeof output.value === "string") return output.value;
  try { return JSON.stringify(output.value, null, 2) ?? ""; }
  catch { return ""; }
}

const emptyDefinition: Definition = {
  description: "",
  parameters: [],
  body: "",
};

const bodyPlaceholder = `// Tulis isi logika langsung (tanpa function nama() { })
// Contoh:
// const hasil = Number(a) * Number(b);
// return { hasil };`;

function CodeEditorWithLines({ id, value, disabled, placeholder, onChange }: {
  id: string;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (next: string) => void;
}) {
  const gutterRef = useRef<HTMLDivElement>(null);
  const lineCount = Math.max(12, value.split("\n").length);
  return (
    <div className="code-editor-lines">
      <div className="code-editor-gutter" aria-hidden="true" ref={gutterRef}>
        {Array.from({ length: lineCount }, (_, index) => <span key={index + 1}>{index + 1}</span>)}
      </div>
      <textarea
        id={id}
        className="json-editor code-editor-input"
        rows={12}
        maxLength={16384}
        spellCheck={false}
        wrap="off"
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onScroll={event => {
          if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
        }}
        onChange={event => onChange(event.target.value)}
      />
    </div>
  );
}

function CodePreviewWithLines({ code }: { code: string }) {
  const lines = (code || "-").split("\n");
  return (
    <div className="code-preview-lines" role="region" aria-label="Kode Body JavaScript">
      <div className="code-editor-gutter" aria-hidden="true">
        {lines.map((_, index) => <span key={index + 1}>{index + 1}</span>)}
      </div>
      <pre className="snippet-code code-preview-content">{code || "-"}</pre>
    </div>
  );
}

export function FunctionEditor({ entry, readOnly = false, api, onClose, onSaved }: {
  entry?: FunctionEntry; readOnly?: boolean; api: Api; onClose: () => void; onSaved: () => void;
}) {
  const definition = entry?.functionDefinition ?? emptyDefinition;
  const [name, setName] = useState(entry?.name ?? "");
  const [description, setDescription] = useState(definition.description ?? "");
  const [parameters, setParameters] = useState(() => definition.parameters.map(p => ({
    ...p,
    visible: p.visible !== undefined ? p.visible : true,
    required: !!p.required,
    id: crypto.randomUUID(),
    previousName: entry ? p.name : undefined,
  })));
  const [body, setBody] = useState(definition.body);
  const [tab, setTab] = useState("Parameter");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const descriptionId = useId();
  const bodyId = useId();

  function clearFieldError(key: string) {
    setFieldErrors(current => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function update(id: string, change: Partial<Parameter>) {
    if ("name" in change) clearFieldError(`param-name:${id}`);
    if ("value" in change || "visible" in change || "required" in change) clearFieldError(`param-value:${id}`);
    setParameters(rows => rows.map(row => row.id === id ? { ...row, ...change } : row));
  }

  async function save() {
    const nextErrors: Record<string, string> = {};
    let firstError = "";
    if (!name.trim()) {
      nextErrors.name = "Nama Function wajib diisi.";
      firstError = "Isi nama Function.";
    }
    for (const p of parameters) {
      const paramName = p.name.trim();
      if (!paramName) {
        nextErrors[`param-name:${p.id}`] = "Nama parameter wajib diisi.";
        if (!firstError) firstError = "Nama parameter wajib diisi.";
        continue;
      }
      const hidden = p.visible === false;
      const hasValue = !!(p.value ?? "").trim() || (p.configured && p.value === undefined);
      if (p.required && hidden && !hasValue) {
        const message = `Nilai parameter wajib (${paramName}) harus diisi di Master Data karena disembunyikan di tab Request.`;
        nextErrors[`param-value:${p.id}`] = message;
        if (!firstError) firstError = message;
      }
    }
    if (firstError) {
      setFieldErrors(nextErrors);
      setError("");
      if (Object.keys(nextErrors).some(key => key.startsWith("param-"))) setTab("Parameter");
      return;
    }
    setFieldErrors({});
    setBusy(true);
    setError("");
    try {
      await api("workspaceAdminSave", {
        id: entry?.id,
        expectedVersion: entry?.updatedAt,
        entryType: "function",
        name: name.trim(),
        functionDefinition: {
          description: description.trim(),
          parameters: parameters.map(p => ({
            name: p.name.trim(),
            previousName: p.previousName,
            value: p.value,
            visible: p.visible !== false,
            required: !!p.required,
          })),
          body,
        },
      });
      onSaved();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  if (readOnly) {
    return <AppModal open title={entry?.name ?? "Detail Function"} size="xl" className="service-detail-modal" onClose={onClose}
      footer={<Button onClick={onClose}>Selesai</Button>}>
      <div className="function-fields">
        <section className="detail-summary" aria-label="Informasi Function">
          <dl>
            <dt>Nama Function</dt><dd>{name || "-"}</dd>
            <dt>Deskripsi</dt><dd className="function-detail-description">{description.trim() || "-"}</dd>
            <dt>Jumlah parameter</dt><dd>{parameters.length}</dd>
          </dl>
        </section>
        <section className="function-fields" aria-label="Daftar parameter">
          <h3>Parameter</h3>
          {parameters.length ? <div className="table-wrap"><table className="header-kv">
            <thead><tr><th>Nama parameter</th><th>Tipe</th><th>Sifat</th><th>Status Tampil</th><th>Nilai bawaan</th></tr></thead>
            <tbody>
              {parameters.map(row => <tr key={row.id}>
                <td className="header-key"><span>{row.name}</span></td>
                <td className="function-type-cell">{parameterTypeLabel(row)}</td>
                <td className="function-type-cell"><span className={`visibility-pill ${row.required ? "is-required" : "is-hidden"}`}>{row.required ? "Wajib" : "Opsional"}</span></td>
                <td className="function-type-cell"><span className={`visibility-pill ${row.visible !== false ? "is-visible" : "is-hidden"}`}><UiIcon name={row.visible !== false ? "eye" : "eyeOff"} size={14} />{row.visible !== false ? "Tampil" : "Sembunyi"}</span></td>
                <td>{maskParameterInput(row) ? (row.configured ? "Nilai tersimpan" : "-") : (row.value || (row.configured ? "Nilai tersimpan" : "-"))}</td>
              </tr>)}
            </tbody>
          </table></div> : <p className="empty-note">Function ini tidak menggunakan parameter.</p>}
        </section>
        <section className="function-fields" aria-label="Body JavaScript">
          <h3>Body JavaScript</h3>
          <CodePreviewWithLines code={body} />
        </section>
      </div>
    </AppModal>;
  }

  return <AppModal open title={entry ? "Edit Function" : "Tambah Function"} size="xl" className="service-editor-modal" busy={busy}
    onClose={() => { if (!busy) onClose(); }} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Batal</Button><Button busy={busy} onClick={() => void save()}>Simpan</Button></>}>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-grid">
      <label className="form-field wide"><span>Nama Function *</span><input disabled={busy} aria-invalid={fieldErrors.name ? true : undefined} value={name} maxLength={120} onChange={e => { clearFieldError("name"); setName(e.target.value); }} />{fieldErrors.name && <small className="field-error" role="alert">{fieldErrors.name}</small>}</label>
      <div className="form-field wide"><label htmlFor={descriptionId}>Deskripsi</label><textarea id={descriptionId} rows={2} disabled={busy} maxLength={1000} placeholder="Jelaskan kegunaan Function dan format input/output (opsional)" value={description} onChange={e => setDescription(e.target.value)} /></div>
    </div>
    <p className="helper form-footnote">* wajib diisi</p>
    <div className="editor-tab-bar">
      <div className="tabs service-editor-tabs" role="tablist" aria-label="Konfigurasi Function" onKeyDown={navigateTabs}>
        {["Parameter", "Body Function"].map(item => <button key={item} type="button" role="tab" aria-selected={item === tab} tabIndex={item === tab ? 0 : -1} className={item === tab ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}
      </div>
      {tab === "Parameter" && <IconButton action="add" label="Tambah parameter" disabled={busy || parameters.length >= 24} onClick={() => setParameters(rows => [...rows, { id: crypto.randomUUID(), name: "", previousName: undefined, value: "", visible: true, required: false }])} />}
    </div>
    {tab === "Parameter" ? <section role="tabpanel" className="service-header-editor">
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nama parameter</th><th>Nilai</th><th>Sifat</th><th>Status Tampil</th><th>Aksi</th></tr></thead>
          <tbody>
            {parameters.map(row => {
              const shownInRequest = row.visible !== false;
              const isRequired = !!row.required;
              return <tr key={row.id}>
                <td>
                  <input aria-label="Nama parameter" aria-invalid={fieldErrors[`param-name:${row.id}`] ? true : undefined} value={row.name} disabled={busy} spellCheck={false} placeholder="namaParameter" onChange={e => update(row.id, { name: e.target.value })} />
                  {fieldErrors[`param-name:${row.id}`] && <small className="field-error" role="alert">{fieldErrors[`param-name:${row.id}`]}</small>}
                </td>
                <td>
                  <div className="field-input-row">
                    <input id={row.id} aria-label="Nilai" aria-invalid={fieldErrors[`param-value:${row.id}`] ? true : undefined} type={maskParameterInput(row) ? "password" : "text"}
                      disabled={busy} maxLength={16384} autoComplete="off" spellCheck={false}
                      placeholder={row.configured && row.value === undefined ? "Nilai tersimpan" : "Opsional"}
                      value={row.value ?? ""} onChange={e => update(row.id, { value: e.target.value })}
                      onPaste={e => preserveMultilinePaste(e, next => update(row.id, { value: next }))} />
                    {row.configured && row.value === undefined && <IconButton action="clear" size="sm" label={"Kosongkan nilai " + row.name} disabled={busy} onClick={() => update(row.id, { value: "" })} />}
                  </div>
                  {fieldErrors[`param-value:${row.id}`] && <small className="field-error" role="alert">{fieldErrors[`param-value:${row.id}`]}</small>}
                </td>
                <td className="function-type-cell">
                  <button type="button" className={`visibility-toggle required-toggle${isRequired ? " is-required" : " is-hidden"}`}
                    aria-pressed={isRequired}
                    aria-label={`Tandai parameter ${row.name || "ini"} sebagai wajib`}
                    title={isRequired ? "Wajib diisi" : "Opsional"}
                    disabled={busy}
                    onClick={() => update(row.id, { required: !isRequired })}>
                    {isRequired ? "Wajib" : "Opsional"}
                  </button>
                </td>
                <td className="function-type-cell">
                  <button type="button" className={`icon-button icon-button-sm visibility-icon-toggle${shownInRequest ? " is-visible" : " is-hidden"}`}
                    aria-pressed={shownInRequest}
                    aria-label={shownInRequest ? `Sembunyikan parameter ${row.name || "ini"} di tab Request` : `Tampilkan parameter ${row.name || "ini"} di tab Request`}
                    title={shownInRequest ? "Tampil di tab Request" : "Sembunyi di tab Request"}
                    disabled={busy}
                    onClick={() => update(row.id, { visible: !shownInRequest })}>
                    <UiIcon name={shownInRequest ? "eye" : "eyeOff"} size={15} />
                  </button>
                </td>
                <td>
                  <div className="inline-actions">
                    <IconButton action="delete" size="sm" label={"Hapus parameter " + row.name} disabled={busy} onClick={() => setParameters(rows => rows.filter(p => p.id !== row.id))} />
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
        {!parameters.length && <p className="empty-note">Belum ada parameter. Anda bisa menambah parameter atau langsung menulis variabel di Body Function.</p>}
      </div>
    </section> : <section role="tabpanel" className="function-fields">
      <p className="helper">Parameter tersedia: {parameters.map(p => p.name.trim()).filter(Boolean).join(", ") || "Tidak ada parameter (gunakan variabel langsung di Body)"}</p>
      <div className="form-field"><label htmlFor={bodyId}>Body JavaScript</label><CodeEditorWithLines id={bodyId} placeholder={bodyPlaceholder} value={body} disabled={busy} onChange={setBody} /></div>
      <p className="helper">Tulis isi logikanya langsung tanpa pembuka function nama() {"{ }"}. Return mengikuti isi function: teks, angka, boolean, null, array, atau objek dengan beberapa field (termasuk penanda error). Primitif runtime tersedia: crypto.sign, crypto.hmac, crypto.digest, crypto.randomUUID, dan crypto.encode.</p>
    </section>}
  </AppModal>;
}

export function FunctionRunner({ entry, api, onResult }: { entry: FunctionEntry; api: Api; onResult: (result: FunctionOutput | null) => void }) {
  const { parameters, description } = entry.functionDefinition;
  const visibleParameters = parameters.filter(p => p.visible !== false);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(
    visibleParameters
      .filter(p => p.type !== "secret" && typeof p.value === "string" && p.value.length > 0)
      .map(p => [p.name, p.value as string]),
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const baseId = useId();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function run() {
    const nextErrors: Record<string, string> = {};
    let firstError = "";
    for (const p of visibleParameters) {
      const hasStoredSecret = p.type === "secret" && !!p.configured;
      if (p.required && !(values[p.name] ?? "").trim() && !hasStoredSecret) {
        const message = `Parameter wajib (${p.name}) belum diisi. Isi nilai ${p.name} sebelum menjalankan Function.`;
        nextErrors[p.name] = message;
        if (!firstError) firstError = message;
      }
    }
    if (firstError) {
      onResult(null);
      setFieldErrors(nextErrors);
      setError("");
      return;
    }
    setFieldErrors({});
    setBusy(true); onResult(null); setError("");
    try {
      const submittedValues = Object.fromEntries(
        visibleParameters
          .filter(p => Object.hasOwn(values, p.name))
          .map(p => [p.name, values[p.name]]),
      );
      const result = await api("workspaceFunctionRun", { functionId: entry.id, expectedVersion: entry.updatedAt, values: submittedValues });
      if (!mounted.current) return;
      onResult(result as FunctionOutput);
      setValues(current => Object.fromEntries(Object.entries(current).filter(([name]) => !parameters.some(p => p.name === name && p.type === "secret"))));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  const formId = `${baseId}-form`;
  return <section className="workspace-request function-fields">
    <div className="workspace-request-heading">
      <div>
        <h2>{entry.name}</h2>
        {!!description?.trim() && <p>{description.trim()}</p>}
      </div>
      <div className="inline-actions">
        <IconButton action="run" type="submit" form={formId} busy={busy} label="Jalankan Function" />
      </div>
    </div>
    <form id={formId} className="function-fields" autoComplete="off" onSubmit={e => { e.preventDefault(); if (!busy) void run(); }}>
      {visibleParameters.length > 0 && <div className="table-wrap"><table className="header-kv function-kv">
        <thead><tr><th>Key</th><th>Value</th></tr></thead>
        <tbody>
          {visibleParameters.map(p => {
            const inputId = `${baseId}-${p.name}`;
            const caption = [
              p.required ? "Wajib" : "",
              p.type === "secret" ? (p.configured ? "Rahasia · Nilai tersimpan" : "Rahasia") : "",
            ].filter(Boolean).join(" · ");
            const placeholder = p.type === "secret" && p.configured
              ? "Nilai tersimpan (kosongkan untuk pakai yang tersimpan)"
              : `Masukkan nilai ${p.name}`;
            return <tr key={p.name}>
              <td className="header-key"><label htmlFor={inputId}>{p.name}{p.required ? " *" : ""}</label>{caption && <small>{caption}</small>}</td>
              <td>
                <input id={inputId} type={p.type === "secret" ? "password" : "text"} aria-invalid={fieldErrors[p.name] ? true : undefined} disabled={busy} maxLength={16384}
                  autoComplete={p.type === "secret" ? "new-password" : "off"} spellCheck={false}
                  placeholder={placeholder}
                  value={Object.hasOwn(values, p.name) ? values[p.name] : ""}
                  onChange={e => { setValues({ ...values, [p.name]: e.target.value }); setFieldErrors(current => { if (!current[p.name]) return current; const next = { ...current }; delete next[p.name]; return next; }); setError(""); onResult(null); }}
                  onPaste={e => preserveMultilinePaste(e, next => { setValues(current => ({ ...current, [p.name]: next })); setFieldErrors(current => { if (!current[p.name]) return current; const copy = { ...current }; delete copy[p.name]; return copy; }); setError(""); onResult(null); })} />
                {fieldErrors[p.name] && <small className="field-error" role="alert">{fieldErrors[p.name]}</small>}
              </td>
            </tr>;
          })}
        </tbody>
      </table></div>}
    </form>
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}

export function FunctionResult({ output, onClear }: { output: FunctionOutput; name?: string; onClear: () => void }) {
  const [notice, setNotice] = useState("");
  const kind = jsValueKind(output.value, output.resultType === "undefined");
  const text = functionResultText(output);
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setNotice(label + " disalin."); }
    catch { setNotice("Pilih teks hasil lalu salin secara manual."); }
  }
  return <section className="function-fields workspace-request function-result-card" aria-label="Hasil Function">
    <div className="function-output-head">
      <strong className="function-response-title">Response JSON</strong>
      <div className="inline-actions">
        {kind !== "undefined" && <IconButton action="copy" size="sm" label="Salin hasil" onClick={() => void copy(text, "Hasil")} />}
        <IconButton action="delete" size="sm" label="Hapus hasil" onClick={onClear} />
      </div>
    </div>

    {kind === "undefined" && <p className="empty-note">Function selesai dijalankan tanpa mengembalikan nilai (undefined).</p>}

    {(kind === "object" || kind === "array") && <div className="function-raw-json">
      <textarea readOnly rows={Math.min(12, Math.max(3, text.split("\n").length))} aria-label="Response JSON" className="json-editor" value={text} />
    </div>}

    <JsonValueTable value={output.value} isUndefined={output.resultType === "undefined"} primitiveLabel="Hasil Function" onCopied={setNotice} />

    {notice && <p role="status" className="helper">{notice}</p>}
  </section>;
}
