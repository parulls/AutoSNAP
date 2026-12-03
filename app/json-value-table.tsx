"use client";

import { useId, useState } from "react";
import IconButton from "./icon-button";

export type JsonValueKind = "string" | "number" | "boolean" | "null" | "undefined" | "array" | "object";

export function jsValueKind(value: unknown, isUndefined = false): JsonValueKind {
  if (isUndefined || value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "string";
}

export function formatJsValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value, null, 2) ?? ""; }
  catch { return String(value); }
}

export function jsonObjectFields(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value).map(([name, item]) => ({
    name,
    kind: jsValueKind(item),
    text: formatJsValue(item),
  }));
}

export function jsonArrayItems(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => ({
    index,
    label: `[${index}]`,
    kind: jsValueKind(item),
    text: formatJsValue(item),
  }));
}

function OutputValueControl({ id, label, value, multiline }: { id: string; label: string; value: string; multiline: boolean }) {
  if (multiline) {
    const rows = Math.min(8, Math.max(2, value.split("\n").length));
    return <textarea id={id} readOnly rows={rows} aria-label={label} className="json-editor function-output-cell-input" value={value} />;
  }
  return <input id={id} type="text" readOnly aria-label={label} className="function-output-cell-input" value={value} />;
}

export default function JsonValueTable({
  value,
  isUndefined = false,
  primitiveLabel = "Hasil",
  onCopied,
}: {
  value: unknown;
  isUndefined?: boolean;
  primitiveLabel?: string;
  onCopied?: (message: string) => void;
}) {
  const [notice, setNotice] = useState("");
  const baseId = useId();
  const kind = jsValueKind(value, isUndefined);
  const fields = jsonObjectFields(value);
  const items = jsonArrayItems(value);
  const text = formatJsValue(value);

  async function copy(raw: string, label: string) {
    try {
      await navigator.clipboard.writeText(raw);
      const msg = `${label} disalin.`;
      if (onCopied) onCopied(msg);
      else setNotice(msg);
    } catch {
      const msg = "Pilih teks hasil lalu salin secara manual.";
      if (onCopied) onCopied(msg);
      else setNotice(msg);
    }
  }

  if (kind === "undefined") return null;

  return (
    <>
      {kind === "object" && (fields.length > 0 ? <div className="table-wrap"><table className="header-kv function-output-table">
        <thead><tr><th>Key</th><th>Tipe</th><th>Value</th><th>Aksi</th></tr></thead>
        <tbody>
          {fields.map(field => {
            const inputId = `${baseId}-field-${field.name}`;
            const multiline = field.kind === "object" || field.kind === "array" || field.text.includes("\n");
            return <tr key={field.name}>
              <td className="header-key"><label htmlFor={inputId}>{field.name}</label></td>
              <td className="function-type-cell"><span className={`type-badge type-${field.kind}`}>{field.kind}</span></td>
              <td><OutputValueControl id={inputId} label={field.name} value={field.text} multiline={multiline} /></td>
              <td className="function-copy-cell"><IconButton action="copy" size="sm" label={`Salin ${field.name}`} onClick={() => void copy(field.text, field.name)} /></td>
            </tr>;
          })}
        </tbody>
      </table></div> : <p className="empty-note">Objek kosong ({"{}"}).</p>)}

      {kind === "array" && (items.length > 0 ? <div className="table-wrap"><table className="header-kv function-output-table">
        <thead><tr><th>Index</th><th>Tipe</th><th>Value</th><th>Aksi</th></tr></thead>
        <tbody>
          {items.map(item => {
            const inputId = `${baseId}-item-${item.index}`;
            const multiline = item.kind === "object" || item.kind === "array" || item.text.includes("\n");
            return <tr key={item.index}>
              <td className="header-key"><label htmlFor={inputId}>{item.label}</label></td>
              <td className="function-type-cell"><span className={`type-badge type-${item.kind}`}>{item.kind}</span></td>
              <td><OutputValueControl id={inputId} label={`Item ${item.label}`} value={item.text} multiline={multiline} /></td>
              <td className="function-copy-cell"><IconButton action="copy" size="sm" label={`Salin item ${item.index}`} onClick={() => void copy(item.text, `Item ${item.label}`)} /></td>
            </tr>;
          })}
        </tbody>
      </table></div> : <p className="empty-note">Daftar kosong ([]).</p>)}

      {(kind === "string" || kind === "number" || kind === "boolean" || kind === "null") && <div className="table-wrap"><table className="header-kv function-output-table">
        <thead><tr><th>Key</th><th>Tipe</th><th>Value</th><th>Aksi</th></tr></thead>
        <tbody>
          <tr>
            <td className="header-key"><label htmlFor={`${baseId}-primitive`}>{primitiveLabel}</label></td>
            <td className="function-type-cell"><span className={`type-badge type-${kind}`}>{kind}</span></td>
            <td><OutputValueControl id={`${baseId}-primitive`} label={primitiveLabel} value={text} multiline={text.includes("\n") || text.length > 140} /></td>
            <td className="function-copy-cell"><IconButton action="copy" size="sm" label="Salin nilai" onClick={() => void copy(text, primitiveLabel)} /></td>
          </tr>
        </tbody>
      </table></div>}

      {!onCopied && notice && <p role="status" className="helper">{notice}</p>}
    </>
  );
}
