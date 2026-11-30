export type ApiTransportFailure = {
  kind: "request_timeout" | "connect_timeout" | "dns" | "connection_refused" | "connection_reset" | "tls" | "network";
  code: string;
  title: string;
  message: string;
  action: string;
};

type ErrorLike = { name?: unknown; code?: unknown; cause?: unknown };

function errorLike(value: unknown): ErrorLike | null {
  return value && typeof value === "object" ? value as ErrorLike : null;
}

function errorChain(error: unknown) {
  const chain: ErrorLike[] = [];
  let current = errorLike(error);
  for (let depth = 0; current && depth < 5; depth += 1) {
    chain.push(current);
    current = errorLike(current.cause);
  }
  return chain;
}

function value(chain: ErrorLike[], key: "name" | "code") {
  for (const item of chain) {
    const candidate = item[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim().slice(0, 80);
  }
  return "";
}

export function classifyApiTransportError(error: unknown): ApiTransportFailure {
  const chain = errorChain(error);
  const name = value(chain, "name");
  const detectedCode = value(chain, "code");
  const code = detectedCode || (name === "TimeoutError" || name === "AbortError" ? "REQUEST_TIMEOUT" : "NETWORK_ERROR");

  if (code === "UND_ERR_CONNECT_TIMEOUT" || code === "ETIMEDOUT") {
    return {
      kind: "connect_timeout", code, title: "Koneksi ke server timeout",
      message: "Server tujuan tidak menyelesaikan koneksi TCP/TLS, sehingga request belum menerima respons HTTP.",
      action: "Cocokkan public egress IP backend dengan allowlist dan pastikan port tujuan dapat dijangkau.",
    };
  }
  if (name === "TimeoutError" || name === "AbortError" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") {
    return {
      kind: "request_timeout", code, title: "Batas waktu request tercapai",
      message: "Koneksi atau respons API melewati batas waktu yang ditetapkan AutoSNAP.",
      action: "Periksa ketersediaan API tujuan dan waktu prosesnya sebelum mencoba kembali.",
    };
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return {
      kind: "dns", code, title: "Domain tidak dapat ditemukan",
      message: "Backend tidak dapat menerjemahkan hostname endpoint menjadi alamat IP.",
      action: "Periksa hostname, DNS, VPN, dan koneksi jaringan backend.",
    };
  }
  if (code === "ECONNREFUSED") {
    return {
      kind: "connection_refused", code, title: "Koneksi ditolak server",
      message: "Host dapat dijangkau, tetapi layanan pada port tujuan menolak koneksi.",
      action: "Pastikan service API aktif dan listening pada port yang benar.",
    };
  }
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") {
    return {
      kind: "connection_reset", code, title: "Koneksi diputus",
      message: "Koneksi ditutup oleh server tujuan atau perangkat jaringan sebelum respons selesai.",
      action: "Periksa firewall, reverse proxy, dan log server tujuan pada waktu pengujian.",
    };
  }
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|WRONG_VERSION/i.test(code)) {
    return {
      kind: "tls", code, title: "Validasi TLS gagal",
      message: "Koneksi HTTPS gagal ketika memverifikasi sertifikat atau melakukan TLS handshake.",
      action: "Periksa certificate chain, hostname sertifikat, system CA, dan inspeksi TLS pada proxy.",
    };
  }
  return {
    kind: "network", code, title: "Koneksi ke server gagal",
    message: "Request gagal pada lapisan jaringan sebelum menerima respons HTTP.",
    action: "Periksa koneksi backend, proxy, firewall, VPN, dan log server tujuan.",
  };
}

export function transportFailureText(failure: ApiTransportFailure) {
  return `[${failure.code}] ${failure.title}. ${failure.message} ${failure.action}`;
}
