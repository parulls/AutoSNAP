import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";

function hostFromEnvFile() {
  const text = readFileSync(".env.local", "utf8");
  const line = text.split(/\r?\n/).find(item => item.startsWith("DATABASE_URL="));
  if (!line) return "";
  const raw = line.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
  return new URL(raw).hostname;
}

const host = hostFromEnvFile();
const names = [host, "aws-0-ap-southeast-1.pooler.supabase.com", "supabase.com", "one.one.one.one"].filter(Boolean);
for (const name of names) {
  try {
    const result = await lookup(name);
    console.log(`${name} ${result.address}`);
  } catch (error) {
    console.log(`${name} ${(error && error.code) || "FAIL"}`);
  }
}
