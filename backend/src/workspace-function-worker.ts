import { createHash, createHmac, createPrivateKey, randomUUID, sign } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { getQuickJS, type QuickJSHandle } from "quickjs-emscripten";
import type { FunctionArgument } from "./workspace-function";

function normalizeRsaPem(value: string) {
  // Text inputs in older editors removed all newlines from pasted PEM.
  const text = value.replace(/\\r\\n|\\n|\\r/g, "\n").trim();
  const match = /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END \1-----$/.exec(text);
  if (match) {
    const pem = ["-----BEGIN " + match[1] + "-----", match[2].replace(/\s+/g, ""), "-----END " + match[1] + "-----"].join("\n");
    try { if (createPrivateKey(pem).asymmetricKeyType === "rsa") return pem; } catch { /* report a credential-safe error below */ }
  }
  throw { error: "Private Key PEM harus berupa kunci privat RSA PKCS#1 atau PKCS#8 lengkap tanpa passphrase.", status: 400 };
}

const input = workerData as { body: string; args: FunctionArgument[] };
const maxText = 32768;
const maxLogCount = 40;
const maxLogChars = 512;

type CryptoEncoding = "base64" | "hex";
type BufferEncodingChoice = "utf8" | "hex" | "base64" | "base64url";

// The body and its arguments execute entirely inside a fresh WebAssembly guest.
// Only low-level cryptographic/encoding primitives cross into Node; all business logic lives in the Function body.
async function execute() {
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(16 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + 1000;
  runtime.setInterruptHandler(() => Date.now() >= deadline);
  const vm = runtime.newContext();
  const owned: QuickJSHandle[] = [];
  const keep = (handle: QuickJSHandle) => { owned.push(handle); return handle; };
  let operations = 0;

  function text(handle: QuickJSHandle | undefined) {
    if (!handle || vm.typeof(handle) !== "string") throw Error("Argumen harus berupa teks.");
    const value = vm.getString(handle);
    if (value.length > maxText) throw Error("Argumen terlalu panjang.");
    return value;
  }

  function material(handle: QuickJSHandle | undefined) {
    return text(handle);
  }

  function message(handle: QuickJSHandle | undefined) {
    if (!handle || vm.typeof(handle) !== "object") return material(handle);
    // A bounded list lets a body join message parts before signing or hashing.
    const length = vm.getProp(handle, "length").consume(h => vm.typeof(h) === "number" ? vm.getNumber(h) : NaN);
    if (!Number.isInteger(length) || length < 0 || length > 64) throw Error("Pesan harus berupa teks atau daftar bagian pesan.");
    let result = "";
    for (let i = 0; i < length; i++) {
      result += vm.getProp(handle, i).consume(material);
      if (result.length > maxText) throw Error("Pesan terlalu panjang.");
    }
    return result;
  }

  function encoding(handle: QuickJSHandle | undefined, fallback: CryptoEncoding): CryptoEncoding {
    const value = handle && vm.typeof(handle) !== "undefined" ? text(handle).toLowerCase() : fallback;
    if (value !== "base64" && value !== "hex") throw Error("Encoding harus base64 atau hex.");
    return value;
  }

  function bufferEncoding(handle: QuickJSHandle | undefined, fallback: BufferEncodingChoice): BufferEncodingChoice {
    const value = handle && vm.typeof(handle) !== "undefined" ? text(handle).toLowerCase() : fallback;
    if (value === "utf-8") return "utf8";
    if (value !== "utf8" && value !== "hex" && value !== "base64" && value !== "base64url") {
      throw Error("Encoding harus utf8, hex, base64, atau base64url.");
    }
    return value;
  }

  function signAlgorithm(handle: QuickJSHandle | undefined) {
    const normalized = text(handle).trim().toLowerCase().replace(/[\s_]+/g, "");
    if (normalized === "rsa-sha256" || normalized === "sha256withrsa" || normalized === "rsasha256") return "RSA-SHA256";
    if (normalized === "rsa-sha384" || normalized === "sha384withrsa" || normalized === "rsasha384") return "RSA-SHA384";
    if (normalized === "rsa-sha512" || normalized === "sha512withrsa" || normalized === "rsasha512") return "RSA-SHA512";
    throw Error("Algoritme signing tidak didukung. Gunakan RSA-SHA256, RSA-SHA384, atau RSA-SHA512.");
  }

  function hashAlgorithm(handle: QuickJSHandle | undefined) {
    const normalized = text(handle).trim().toLowerCase().replace(/-/g, "");
    if (normalized !== "sha256" && normalized !== "sha384" && normalized !== "sha512") {
      throw Error("Algoritme hash tidak didukung. Gunakan sha256, sha384, atau sha512.");
    }
    return normalized;
  }

  function safeCryptoError(error: unknown, name: string): never {
    const raw = error && typeof error === "object" && "error" in error && typeof (error as { error: unknown }).error === "string"
      ? (error as { error: string }).error
      : error instanceof Error ? error.message : "";
    if (!raw || /-----BEGIN|-----END|MII[A-Za-z0-9+/]{12}/.test(raw)) {
      throw Error("Operasi crypto." + name + " gagal. Periksa algoritme, kunci, pesan, dan encoding.");
    }
    throw Error(raw.slice(0, 300));
  }

  try {
    const ops = keep(vm.newObject());
    function operation(name: string, fn: (...args: QuickJSHandle[]) => string) {
      vm.newFunction(name, (...args) => {
        if (++operations > 64 || Date.now() >= deadline) throw Error("Batas operasi kriptografi tercapai.");
        try { return vm.newString(fn(...args)); }
        catch (error) { safeCryptoError(error, name); }
      }).consume(handle => vm.setProp(ops, name, handle));
    }

    operation("sign", (alg, key, data, enc) => {
      const algorithm = signAlgorithm(alg);
      return sign(algorithm, Buffer.from(message(data)), normalizeRsaPem(material(key))).toString(encoding(enc, "base64"));
    });
    operation("hmac", (alg, key, data, enc) => createHmac(hashAlgorithm(alg), material(key)).update(message(data)).digest(encoding(enc, "base64")));
    operation("digest", (alg, data, enc) => createHash(hashAlgorithm(alg)).update(message(data)).digest(encoding(enc, "base64")));
    operation("randomUUID", () => randomUUID());
    operation("encode", (data, fromEnc, toEnc) => {
      const raw = material(data);
      const from = bufferEncoding(fromEnc, "utf8");
      const to = bufferEncoding(toEnc, "base64");
      if (from === "hex" && (raw.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(raw))) {
        throw Error("Teks hex tidak valid untuk dikonversi.");
      }
      const encoded = Buffer.from(raw, from).toString(to);
      if (encoded.length > maxText) throw Error("Hasil encoding terlalu panjang.");
      return encoded;
    });
    vm.setProp(vm.global, "crypto", ops);

    const args = input.args.map(p => keep(vm.newString(p.value)));
    const sourceArgs = [...input.args.map(p => p.name), '"use strict";\n' + input.body].map(value => JSON.stringify(value)).join(",");
    const source = `(async function(...args) {
      const stringify = JSON.stringify;
      const finite = Number.isFinite;
      const ErrorClass = Error;
      const logs = [];
      const formatLogPart = (part) => {
        if (typeof part === "string") return part;
        if (part instanceof ErrorClass) return String(part.name) + ": " + String(part.message);
        try { return stringify(part); } catch { return String(part); }
      };
      const recordLog = (level, parts) => {
        if (logs.length >= ${maxLogCount}) return;
        const prefix = level === "log" ? "" : "[" + level + "] ";
        logs.push((prefix + parts.map(formatLogPart).join(" ")).slice(0, ${maxLogChars}));
      };
      globalThis.console = Object.freeze({
        log: (...parts) => recordLog("log", parts),
        info: (...parts) => recordLog("info", parts),
        warn: (...parts) => recordLog("warn", parts),
        error: (...parts) => recordLog("error", parts),
      });
      const userFunction = (async function() {}).constructor(${sourceArgs});
      try {
        const result = await userFunction(...args);
        if (result === undefined) return "U" + stringify(logs);
        const encoded = stringify(result, (_key, value) => {
          if (value instanceof ErrorClass) return { name: String(value.name), message: String(value.message) };
          if (typeof value === "undefined") return value;
          if (typeof value === "symbol" || typeof value === "function" || typeof value === "bigint" || (typeof value === "number" && !finite(value))) {
            throw new ErrorClass("Hasil tidak dapat disalin sebagai JSON.");
          }
          return value;
        });
        return "J" + stringify({ valueJson: encoded, logs });
      } catch (error) {
        return "E" + String(error?.message ?? error).slice(0, 500);
      }
    })`;
    const compiled = vm.evalCode(source, "workspace.js", { type: "global" });
    if (compiled.error) { compiled.error.dispose(); throw Error("Body Function tidak dapat dikompilasi."); }
    const invoked = vm.callFunction(keep(compiled.value), vm.undefined, ...args);
    if (invoked.error) { invoked.error.dispose(); throw Error("Eksekusi Function gagal."); }
    const promise = keep(invoked.value);
    for (;;) {
      if (Date.now() >= deadline) throw Error("Batas waktu Function terlampaui.");
      const state = vm.getPromiseState(promise);
      if (state.type === "fulfilled") {
        const result = state.value.consume(h => vm.getString(h));
        if (result.startsWith("E")) throw Error(result.slice(1) || "Function melempar error.");
        if (result.length > maxText * 2) throw Error("Hasil Function terlalu panjang.");
        if (result.startsWith("U")) {
          const logs = JSON.parse(result.slice(1)) as string[];
          return { json: "null", empty: true, logs };
        }
        if (!result.startsWith("J")) throw Error("Hasil Function tidak valid.");
        const parsed = JSON.parse(result.slice(1)) as { valueJson: string; logs: string[] };
        if (parsed.valueJson.length > maxText) throw Error("Hasil Function terlalu panjang.");
        return { json: parsed.valueJson, empty: false, logs: Array.isArray(parsed.logs) ? parsed.logs : [] };
      }
      if (state.type === "rejected") { state.error.dispose(); throw Error("Function gagal menyelesaikan eksekusi."); }
      const jobs = runtime.executePendingJobs(32);
      if (jobs.error) { jobs.error.dispose(); throw Error("Eksekusi Function terhenti."); }
      if (!jobs.value) throw Error("Promise Function tidak menghasilkan nilai.");
    }
  } finally {
    for (const handle of owned.reverse()) handle.dispose();
    vm.dispose();
    runtime.dispose();
  }
}

void execute().then(result => parentPort!.postMessage(result), error => {
  parentPort!.postMessage({ error: error instanceof Error ? error.message.slice(0, 500) : "Eksekusi Function gagal." });
});
