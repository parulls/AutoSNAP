import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

process.loadEnvFile(".env.local");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL belum diisi.");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  allowExitOnIdle: true,
  options: "-c search_path=autosnap,public",
});

const version = "20261202100000";
const name = "workspace_profiles";
const file = "supabase/migrations/20261202100000_workspace_profiles.sql";

async function counts() {
  const check = await pool.query(`
    SELECT
      to_regclass('autosnap.autosnap_workspace_profiles') IS NOT NULL AS profiles,
      to_regclass('autosnap.autosnap_workspace_profile_users') IS NOT NULL AS profile_users,
      to_regclass('autosnap.autosnap_workspace_profile_services') IS NOT NULL AS profile_services,
      (SELECT count(*)::int FROM autosnap.autosnap_api_services) AS services,
      (SELECT count(*)::int FROM autosnap.autosnap_users) AS users,
      (SELECT count(*)::int FROM autosnap.autosnap_records) AS records
  `);
  return check.rows[0];
}

try {
  const before = await counts();
  console.log("before", JSON.stringify(before));
  if (before.profiles && before.profile_users && before.profile_services) {
    console.log("skip", version, "tables already exist");
  } else {
    const sql = readFileSync(join(process.cwd(), file), "utf8");
    await pool.query("BEGIN");
    try {
      await pool.query(sql);
      const history = await pool.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations' AND table_name = 'schema_migrations'
      `).catch(() => ({ rows: [] }));
      const columns = new Set(history.rows.map(row => row.column_name));
      if (columns.has("version") && columns.has("name")) {
        await pool.query(
          `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
          [version, name],
        );
      }
      await pool.query("COMMIT");
      console.log("applied", version, name);
    } catch (error) {
      await pool.query("ROLLBACK");
      throw error;
    }
  }
  const after = await counts();
  console.log("after", JSON.stringify(after));
  if (after.services !== before.services || after.users !== before.users || after.records !== before.records) {
    throw new Error("Jumlah data existing berubah. Periksa transaksi.");
  }
  if (!after.profiles || !after.profile_users || !after.profile_services) {
    throw new Error("Tabel profil kredensial belum lengkap.");
  }
} finally {
  await pool.end();
}
