import { parse } from "acorn";
import { workspaceError } from "./api-workspace-core";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { decrypt, encrypt } from "./security";

type Parameter = { name: string; type: "text" | "secret" | "timestamp"; sealed?: string; visible?: boolean; required?: boolean };
export type WorkspaceFunction = { runtimeVersion?: 2; description?: string; parameters: Parameter[]; body: string };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const reservedParameter = new Set(["crypto", "console"]);
function fail(message: string): never { throw workspaceError(message); }

function isParameterVisible(parameter: Parameter) {
  return parameter.visible !== undefined ? parameter.visible : !parameter.sealed;
}

function patternNames(pattern: unknown, into: string[]) {
  if (!record(pattern) || typeof pattern.type !== "string") return;
  if (pattern.type === "Identifier" && typeof pattern.name === "string") into.push(pattern.name);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, into);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, into);
  else if (pattern.type === "ArrayPattern" && Array.isArray(pattern.elements)) for (const item of pattern.elements) patternNames(item, into);
  else if (pattern.type === "ObjectPattern" && Array.isArray(pattern.properties)) for (const prop of pattern.properties) {
    if (!record(prop)) continue;
    patternNames(prop.type === "RestElement" ? prop.argument : prop.value, into);
  }
}

function walkAst(node: unknown, visit: (node: Record<string, unknown>) => void) {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit);
    return;
  }
  if (!record(node) || typeof node.type !== "string") return;
  visit(node);
  for (const value of Object.values(node)) walkAst(value, visit);
}

function validateBody(body: string, names: string[]) {
  try {
    const source = 'async function workspace(' + names.join(",") + ') {\n"use strict";\n' + body + '\n}';
    const program = parse(source, { ecmaVersion: 2022 });
    const fn = program.body[0];
    if (program.body.length !== 1 || fn?.type !== "FunctionDeclaration" || fn.end !== source.length) throw Error();
    if (fn.body.body.length === 2 && fn.body.body[1].type === "FunctionDeclaration") {
      fail("Isi Body Function langsung tanpa pembuka function nama() { }. Tulis pernyataannya langsung, lalu return hasilnya.");
    }
    walkAst(fn.body, node => {
      const bound: string[] = [];
      if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ClassDeclaration") && node.id) patternNames(node.id, bound);
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
        if (Array.isArray(node.params)) for (const param of node.params) patternNames(param, bound);
      }
      if (node.type === "VariableDeclarator") patternNames(node.id, bound);
      if (node.type === "CatchClause") patternNames(node.param, bound);
      if (node.type === "AssignmentExpression" && record(node.left) && node.left.type === "Identifier" && typeof node.left.name === "string") bound.push(node.left.name);
      for (const name of bound) if (reservedParameter.has(name)) {
        fail("Nama " + name + " milik runtime JavaScript. Jangan dideklarasikan ulang di dalam Body Function.");
      }
    });
  } catch (error) {
    if (record(error) && error.status === 400) throw error;
    const loc = record(error) && record(error.loc) && typeof error.loc.line === "number" ? Math.max(1, error.loc.line - 2) : null;
    fail(loc
      ? `Sintaks Body Function tidak valid di baris ${loc}. Periksa nama parameter, tanda kurung, dan pernyataan JavaScript.`
      : "Sintaks Body Function tidak valid. Periksa nama parameter, tanda kurung, dan pernyataan JavaScript.");
  }
}

function credentialAppears(text: string, secret: string) {
  if (secret.length < 8) return false;
  if (text.includes(secret)) return true;
  const compact = secret.replace(/\s+/g, "");
  if (compact.length >= 8 && text.includes(compact)) return true;
  if (compact.length < 64) return false;
  const sample = compact.slice(32, 80);
  return sample.length >= 32 && text.includes(sample);
}

function exposesCredential(value: unknown, secrets: readonly string[]): boolean {
  if (typeof value === "string") return secrets.some(secret => credentialAppears(value, secret));
  if (Array.isArray(value)) return value.some(item => exposesCredential(item, secrets));
  if (record(value)) return Object.values(value).some(item => exposesCredential(item, secrets));
  return false;
}

const privateKeyMarker = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const credentialName = /(?:privatekey(?:pem)?|secret(?:key)?|password|token|apikey|authorization)$/i;

export function normalizeWorkspaceFunction(raw: unknown, previous?: WorkspaceFunction): WorkspaceFunction {
  if (!record(raw) || !Array.isArray(raw.parameters) || raw.parameters.length > 24) fail("Gunakan maksimal 24 parameter.");
  if (typeof raw.body !== "string" || !raw.body.trim() || raw.body.length > 16384) fail("Isi Body Function dengan maksimal 16384 karakter.");
  if (privateKeyMarker.test(raw.body)) {
    fail("Masukkan private key di kolom Nilai parameter.");
  }
  const description = raw.description === undefined
    ? (previous?.description ?? "")
    : typeof raw.description === "string"
      ? raw.description.trim().slice(0, 1000)
      : fail("Deskripsi Function harus berupa teks.");
  if (privateKeyMarker.test(description)) {
    fail("Deskripsi Function tidak boleh berisi private key.");
  }
  const names = new Set<string>();
  const originals = new Set<string>();
  const parameters = raw.parameters.map((p): Parameter => {
    if (!record(p) || typeof p.name !== "string" || !/^[A-Za-z_$][\w$]{0,63}$/.test(p.name) || names.has(p.name)) fail("Nama parameter harus berupa identifier JavaScript yang unik.");
    if (reservedParameter.has(p.name)) fail("Nama parameter " + p.name + " dicadangkan untuk runtime Function.");
    try { parse("const " + p.name + " = '';", { ecmaVersion: 2022, sourceType: "module" }); }
    catch { return fail("Nama parameter merupakan kata yang dicadangkan JavaScript."); }
    if (p.value !== undefined && (typeof p.value !== "string" || p.value.length > 16384)) fail("Nilai parameter tidak valid: " + p.name);
    if (p.type !== undefined && p.type !== "text" && p.type !== "secret" && p.type !== "timestamp") fail("Tipe parameter tidak valid.");
    if (p.visible !== undefined && typeof p.visible !== "boolean") fail("Pengaturan tampil parameter tidak valid: " + p.name);
    if (p.required !== undefined && typeof p.required !== "boolean") fail("Pengaturan wajib parameter tidak valid: " + p.name);
    // A rename retains the value of its original row, including when two names are swapped.
    const originalName = p.previousName ?? (p.value === undefined ? p.name : undefined);
    const prior = previous?.parameters.find(item => item.name === originalName);
    if ((p.previousName !== undefined && !prior) || (prior && originals.has(prior.name))) fail("Parameter asal tidak sesuai. Muat ulang Function.");
    if (prior) originals.add(prior.name);
    const secret = prior?.type === "secret" || p.type === "secret" || credentialName.test(p.name.replaceAll("_", "")) || privateKeyMarker.test(p.value ?? "");
    const timestamp = /^(?:x_?)?timestamp$/i.test(p.name) || (prior?.type ?? p.type) === "timestamp";
    const type = secret ? "secret" : timestamp ? "timestamp" : "text";
    const sealed = p.value === undefined ? prior?.sealed : p.value ? encrypt(p.value) : undefined;
    const visible = p.visible !== undefined ? p.visible : prior !== undefined ? isParameterVisible(prior) : true;
    const required = p.required !== undefined ? p.required : prior?.required ?? false;
    if (required && !visible && !sealed) {
      fail("Nilai parameter wajib (" + p.name + ") harus diisi di Master Data karena disembunyikan di tab Request.");
    }
    names.add(p.name);
    return { name: p.name, type, visible, required, ...(sealed ? { sealed } : {}) };
  });
  const body = raw.body.trim();
  validateBody(body, [...names]);
  return { runtimeVersion: 2, description, parameters, body };
}

export function workspaceFunctionView(definition: WorkspaceFunction, forEditor: boolean) {
  return {
    description: definition.description ?? "",
    body: definition.body,
    parameters: definition.parameters.map(param => {
      const visible = isParameterVisible(param);
      const { name, type, sealed } = param;
      return {
        name, type, configured: !!sealed, visible, required: !!param.required,
        ...(sealed && type !== "secret" && (forEditor || visible) ? { value: decrypt(sealed) } : {}),
      };
    }),
  };
}

export type FunctionArgument = { name: string; value: string; secret: boolean };
type WorkerReply = { json: string; empty: boolean; logs?: string[] } | { error: string };
let activeWorkers = 0;

async function executeBody(body: string, args: FunctionArgument[]) {
  if (activeWorkers >= 4) throw workspaceError("Function lain sedang berjalan. Coba kembali sebentar.", 429);
  activeWorkers++;
  let worker: Worker | undefined;
  try {
    worker = new Worker(join(__dirname, "workspace-function-worker.js"), {
      workerData: { body, args }, env: {}, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 4 },
    });
    const workerThread = worker;
    const reply = await new Promise<WorkerReply>((resolve, reject) => {
      const timer = setTimeout(() => reject(workspaceError("Batas waktu Function terlampaui.")), 5000);
      workerThread.once("exit", () => { clearTimeout(timer); reject(workspaceError("Runtime Function berhenti.")); });
      workerThread.once("error", () => { clearTimeout(timer); reject(workspaceError("Runtime Function gagal dijalankan.")); });
      workerThread.once("message", (message: WorkerReply) => { clearTimeout(timer); resolve(message); });
    });
    const secrets = args.filter(item => item.secret && item.value).map(item => item.value);
    if ("error" in reply) {
      if (exposesCredential(reply.error, secrets)) {
        fail("Eksekusi Function gagal. Pesan error memuat nilai kredensial sehingga disamarkan.");
      }
      fail(reply.error);
    }
    const value = JSON.parse(reply.json) as unknown;
    if (!reply.empty && exposesCredential(value, secrets)) {
      fail("Hasil Function memuat nilai kredensial. Kembalikan hasil perhitungan atau penanda error, bukan isi parameter rahasia.");
    }
    const logs = (reply.logs ?? []).map(line => exposesCredential(line, secrets) ? "[Log disamarkan karena memuat kredensial]" : line);
    return { value, ...(reply.empty ? { resultType: "undefined" as const } : {}), ...(logs.length ? { logs } : {}) };
  } finally {
    try { await worker?.terminate(); } finally { activeWorkers--; }
  }
}

export async function runWorkspaceFunction(definition: WorkspaceFunction, raw: unknown = {}) {
  if (!record(raw)) fail("Nilai parameter tidak valid.");
  const args: FunctionArgument[] = [];
  for (const p of definition.parameters) {
    const visible = isParameterVisible(p);
    const supplied = Object.hasOwn(raw, p.name);
    if (!visible && supplied) fail("Parameter " + p.name + " disembunyikan dan dikelola di Master Data. Muat ulang Function.");
    let value: unknown;
    if (supplied) {
      const candidate = raw[p.name];
      if (typeof candidate !== "string" || candidate.length > 16384) fail("Nilai parameter tidak valid: " + p.name);
      value = p.type === "secret" && p.sealed && !candidate ? decrypt(p.sealed) : candidate;
    } else {
      value = p.sealed ? decrypt(p.sealed) : "";
    }
    if (typeof value !== "string" || value.length > 16384) fail("Nilai parameter tidak valid: " + p.name);
    if (p.required && !value.trim()) {
      fail("Parameter wajib (" + p.name + ") belum diisi. Isi nilai " + p.name + " sebelum menjalankan Function.");
    }
    args.push({ name: p.name, value, secret: p.type === "secret" });
  }
  return executeBody(definition.body, args);
}
