export type ScriptRow = {
  fn: string;
  header: string;
  payload: string;
  secret: string;
  variable?: string;
  basePath?: string;
  secretConfigured?: boolean;
};

const secretFns = new Set(["snap_access_token", "snap_service", "hmac_sha256", "hmac_sha512"]);

export function scriptNeedsSecret(fn: string) {
  return secretFns.has(fn);
}

/** Recognizes SNAP calls inside a Postman pre-request script. The script text itself is stored and is not executed. */
export function deriveBeforeScripts(text: string, previous: ScriptRow[], endpoint = ""): ScriptRow[] {
  const access = /getXSignatureAccessToken\s*\(/.test(text);
  const service = /getXSignatureService\s*\(/.test(text);
  const kept = previous.filter(row => row.fn !== "snap_access_token" && row.fn !== "snap_service");
  const remote = previous.filter(row => row.payload === "hit_api" && (row.fn === "snap_access_token" || row.fn === "snap_service"));
  if (!access && !service) return [...kept, ...remote];
  const fn = access ? "snap_access_token" : "snap_service";
  const prior = previous.find(row => row.fn === fn) ?? previous.find(row => row.fn === "snap_access_token" || row.fn === "snap_service");
  const literal = text.match(/endPointUrl\s*=\s*["'](\/[^"']{1,300})["']/)?.[1] ?? "";
  let basePath = prior?.basePath ?? "";
  if (fn === "snap_service" && literal) {
    try {
      const pathname = new URL(endpoint).pathname;
      if (pathname.endsWith(literal)) basePath = pathname.slice(0, -literal.length);
    } catch { /* endpoint can still be incomplete */ }
  }
  return [...kept, {
    fn,
    header: "X-SIGNATURE",
    payload: prior?.payload || "base64",
    secret: prior?.secret ?? "",
    variable: prior?.variable,
    basePath,
    secretConfigured: prior?.secretConfigured,
  }];
}

export function bodyPathsFromScript(text: string) {
  const paths: string[] = [];
  for (const match of text.matchAll(/requestBody((?:\.[A-Za-z_][A-Za-z0-9_]*)+)\s*=/g)) {
    const path = match[1].slice(1);
    if (path && !paths.includes(path)) paths.push(path);
  }
  return paths;
}

/** Reads assertions Postman puts in the Tests tab. Other lines stay as script text. */
export function assertionsFromTestScript(text: string) {
  const status = text.match(/\.have\.status\(\s*(\d{3})\s*\)/)?.[1] ?? "";
  const code = text.match(/responseCode[\s\S]{0,80}?(?:eql|equal|===)\s*["'](\d{3}(?:\d{2}|xx)\d{2})["']/)?.[1] ?? "";
  return { expectedHttpStatus: status, expectedResponseCode: code };
}
