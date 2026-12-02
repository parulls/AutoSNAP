import { schemaFields } from "./api-service-documentation";
import AppModal from "./app-modal";
import type { Item } from "./model";
import type { EndpointConfig } from "../backend/src/endpoint-config";

export function endpointDocumentation(service: Item): EndpointConfig | null {
  const config = service.data.config as Partial<EndpointConfig> | undefined;
  return config?.version === 1 && typeof config.sourceUrl === "string" && Array.isArray(config.parameters)
    && !!config.responses && typeof config.responses === "object" ? config as EndpointConfig : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function SchemaTable({ schema }: { schema: Record<string, unknown> }) {
  const rows = schemaFields(schema);
  return <>
    {rows.length > 0 && <div className="table-wrap"><table>
      <thead><tr><th>Field</th><th>Tipe</th><th>Wajib</th><th>Deskripsi</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.path}><th scope="row"><code>{row.path}</code></th><td>{row.type}</td><td>{row.required ? "Ya" : "Tidak"}</td><td>{row.description || "—"}</td></tr>)}</tbody>
    </table></div>}
    <details><summary>Schema lengkap (JSON)</summary><pre className="snippet-code">{JSON.stringify(schema, null, 2)}</pre></details>
  </>;
}

export default function EndpointDocumentation({ endpoint, services, onClose }: { endpoint: Item; services: Item[]; onClose: () => void }) {
  const documented = services.flatMap(service => {
    const config = endpointDocumentation(service);
    return config ? [{ service, config }] : [];
  });
  return <AppModal open title={endpoint.name} description={[endpoint.data.method, endpoint.data.path].filter(Boolean).join(" ")} onClose={onClose} size="xl">
    {!documented.length && <p className="empty-note">Dokumentasi belum tersedia untuk endpoint ini.</p>}
    {documented.map(({ service, config }) => {
      const example = String(service.data.requestBody ?? "");
      return <article className="service-doc-card endpoint-documentation" key={service.id}>
        <h3>{service.name}</h3>
        <dl className="endpoint-facts">
          <div><dt>Sumber dokumentasi</dt><dd><code>{config.sourceUrl}</code></dd></div>
          {config.operationId && <div><dt>Operation ID</dt><dd><code>{config.operationId}</code></dd></div>}
          {config.authFlow && <div><dt>Autentikasi</dt><dd>{{ none: "Tanpa autentikasi", b2b: "B2B", b2b2c: "B2B2C", unknown: "Belum ditentukan" }[config.authFlow]}</dd></div>}
          {config.expectedHttpStatus && <div><dt>Status HTTP yang diharapkan</dt><dd>{config.expectedHttpStatus}</dd></div>}
          {config.expectedCode && <div><dt>Kode SNAP yang diharapkan</dt><dd><code>{config.expectedCode}</code></dd></div>}
        </dl>
        {!!config.parameters.length && <section><h4>Header dan parameter</h4><div className="table-wrap"><table>
          <thead><tr><th>Nama</th><th>Lokasi</th><th>Tipe</th><th>Wajib</th><th>Deskripsi</th></tr></thead>
          <tbody>{config.parameters.map(param => <tr key={param.in + param.name}><th scope="row"><code>{param.name}</code></th><td>{param.in}</td><td>{param.type || "—"}</td><td>{typeof param.required === "boolean" ? (param.required ? "Ya" : "Tidak") : "—"}</td><td>{param.description || "—"}</td></tr>)}</tbody>
        </table></div></section>}
        {config.requestSchema && <section><h4>Struktur request</h4><SchemaTable schema={config.requestSchema}/></section>}
        {example && <details><summary>Contoh request tersimpan</summary><pre className="snippet-code">{example}</pre></details>}
        {!!Object.keys(config.responses).length && <section><h4>Response</h4>
          {Object.entries(config.responses).map(([status, response]) => {
            const { description, schema, ...metadata } = isRecord(response) ? response : { description: "", schema: null, data: response };
            return <details key={status}><summary>Response {status}</summary>
              {typeof description === "string" && description && <p>{description}</p>}
              {isRecord(schema) && <SchemaTable schema={schema}/>}
              {Object.keys(metadata).length > 0 && <pre className="snippet-code">{JSON.stringify(metadata, null, 2)}</pre>}
            </details>;
          })}
        </section>}
        {!config.requestSchema && !example && !config.parameters.length && !Object.keys(config.responses).length && <p className="helper">Dokumentasi tersimpan belum memuat rincian request atau response.</p>}
      </article>;
    })}
  </AppModal>;
}
