import pg from "pg";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { sealScenarioDefaults } = require("../backend/dist/api-service.js");
const { encrypt } = require("../backend/dist/security.js");
const apply = process.argv.includes("--apply");
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL belum diisi.");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
let cursor = "";
let affected = 0;
let conflicts = 0;
try {
  while (true) {
    const { rows } = await client.query("SELECT id, config FROM autosnap.autosnap_api_services WHERE id > $1 ORDER BY id LIMIT 100", [cursor]);
    if (!rows.length) break;
    for (const { id, config } of rows) {
      cursor = id;
      const scenarios = sealScenarioDefaults(config, apply ? encrypt : () => "");
      if (!scenarios?.some((row, index) => row !== config.response.scenarios[index])) continue;
      affected++;
      if (apply) {
        // A concurrent edit takes priority. A subsequent run will recheck the row.
        const result = await client.query("UPDATE autosnap.autosnap_api_services SET config=jsonb_set(config,'{response,scenarios}',$1::jsonb) WHERE id=$2 AND config=$3::jsonb",
          [JSON.stringify(scenarios), id, JSON.stringify(config)]);
        if (!result.rowCount) conflicts++;
      }
    }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", affected, conflicts }));
  if (conflicts) process.exitCode = 1;
} finally { await client.end(); }
