"use client";

import IconButton from "./icon-button";
import UiIcon from "./ui-icon";

export type WorkspacePair = { key: string; value: string; enabled: boolean };

type Props = {
  rows: WorkspacePair[];
  onChange: (rows: WorkspacePair[]) => void;
  keyLabel?: string;
  valueLabel?: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  emptyText?: string;
  addLabel?: string;
  secret?: boolean;
};

export default function ApiKeyValueEditor({
  rows,
  onChange,
  keyLabel = "Key",
  valueLabel = "Value",
  keyPlaceholder = "parameter_name",
  valuePlaceholder = "Nilai atau {{VARIABLE}}",
  emptyText = "Belum ada data.",
  addLabel = "Tambah baris",
  secret = false,
}: Props) {
  const edit = (index: number, patch: Partial<WorkspacePair>) => onChange(rows.map((row, item) => item === index ? { ...row, ...patch } : row));
  return (
    <div className="kv-editor">
      <div className="kv-table" role="table" aria-label={`${keyLabel} dan ${valueLabel}`}>
        <div className="kv-row kv-head" role="row">
          <span role="columnheader" aria-label="Status" />
          <span role="columnheader">{keyLabel}</span>
          <span role="columnheader">{valueLabel}</span>
          <span role="columnheader" aria-label="Aksi" />
        </div>
        {rows.map((row, index) => (
          <div className="kv-row" role="row" key={`${index}-${row.key}`}>
            <label className="kv-enabled" title={row.enabled ? "Aktif" : "Nonaktif"}>
              <input type="checkbox" checked={row.enabled} onChange={event => edit(index, { enabled: event.target.checked })} aria-label={`Aktifkan ${keyLabel} ${index + 1}`} />
            </label>
            <input aria-label={`${keyLabel} ${index + 1}`} value={row.key} placeholder={keyPlaceholder} onChange={event => edit(index, { key: event.target.value })} />
            <input aria-label={`${valueLabel} ${index + 1}`} type={secret ? "password" : "text"} autoComplete="off" value={row.value} placeholder={valuePlaceholder} onChange={event => edit(index, { value: event.target.value })} />
            <IconButton action="delete" tone="danger" label={`Hapus baris ${index + 1}`} onClick={() => onChange(rows.filter((_row, item) => item !== index))} />
          </div>
        ))}
        {!rows.length && <p className="kv-empty">{emptyText}</p>}
      </div>
      <button type="button" className="text-button kv-add" onClick={() => onChange([...rows, { key: "", value: "", enabled: true }])}>
        <UiIcon name="plus" /> {addLabel}
      </button>
    </div>
  );
}
