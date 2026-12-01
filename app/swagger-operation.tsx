"use client";

import { useEffect, useRef } from "react";
import SwaggerUI from "swagger-ui-dist/swagger-ui-bundle.js";
import "swagger-ui-dist/swagger-ui.css";
import type { ApiServiceDocumentationData } from "./api-service-documentation";

function operationSpec(service: ApiServiceDocumentationData) {
  const endpoint = new URL(service.endpoint);
  const parameters = [
    ...service.parameters.map(p => ({ name: p.name, in: p.in, required: p.in === "path" || p.required, description: p.description, schema: { type: p.dataType } })),
    ...service.headers.filter(h => !["authorization", "accept", "content-type"].includes(h.name.toLowerCase())).map(h => ({ name: h.name, in: "header", required: h.required, schema: { type: "string" } })),
  ];
  const security = service.authType === "apikey" ? { type: "apiKey", in: service.authIn ?? "header", name: service.authHeader || "X-API-KEY" }
    : ["basic", "bearer"].includes(service.authType) ? { type: "http", scheme: service.authType } : null;
  const responses = new Map<string, string[]>();
  const describe = (status: string, description: string) => responses.set(status, [...(responses.get(status) ?? []), description]);
  const { response } = service;
  for (const row of response.scenarios ?? []) describe(String(row.httpStatus), [row.name, row.description, row.code, row.message].filter(Boolean).join(" · "));
  for (const row of response.responseCodes ?? []) describe(String(row.httpStatus || "default"), [row.code, row.message, row.description].filter(Boolean).join(" · "));
  if (response.expectedHttpStatus || !responses.size) describe(String(response.expectedHttpStatus || "default"), response.expectedResponseCode || "Response service");
  const schema = typeof response.schema === "string" ? response.schema && JSON.parse(response.schema) : response.schema;
  const path = endpoint.pathname.replace(/%7B/gi, "{").replace(/%7D/gi, "}").replace(/:([A-Za-z_]\w*)/g, "{$1}");
  const bodyType = service.body.mode === "json" ? "application/json" : "text/plain";
  return {
    openapi: "3.1.0", info: { title: service.name, version: service.code },
    ...(security && { components: { securitySchemes: { serviceAuth: security } }, security: [{ serviceAuth: [] }] }),
    servers: [{ url: endpoint.origin }],
    paths: { [path]: { [service.method.toLowerCase()]: {
      summary: service.name, description: service.description, operationId: service.code, parameters,
      ...(service.body.mode !== "none" && { requestBody: { content: { [bodyType]: { example: service.body.mode === "json" && service.body.template ? JSON.parse(service.body.template) : service.body.template } } } }),
      responses: Object.fromEntries([...responses].map(([status, lines]) => [status, {
        description: lines.join("\n\n"),
        ...(schema && (status === String(response.expectedHttpStatus) || status === "default" || status.startsWith("2")) && { content: { "application/json": { schema } } }),
      }])),
    } } },
  };
}

export default function SwaggerOperation({ service }: { service: ApiServiceDocumentationData }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const node = document.createElement("div");
    container.replaceChildren(node);
    try {
      SwaggerUI({ domNode: node, spec: operationSpec(service), validatorUrl: null, supportedSubmitMethods: [], docExpansion: "full",
        defaultModelsExpandDepth: -1, requestInterceptor: () => { throw new Error("Gunakan form API Workspace untuk mengirim request."); } });
    } catch { node.textContent = "Spesifikasi belum dapat ditampilkan. Periksa endpoint, body, dan schema service."; }
    return () => node.remove();
  }, [service]);
  return <div className="swagger-operation" ref={host} />;
}
