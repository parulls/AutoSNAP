-- Centrally managed API Workspace services and per-user grants.
-- History rows are not referenced, so deactivating or deleting a service keeps old runs.

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_services (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL CHECK (method IN ('GET','POST','PUT','PATCH','DELETE')),
  endpoint TEXT NOT NULL,
  environment_label TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL,
  created_by TEXT REFERENCES autosnap.autosnap_users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS autosnap_api_services_code_idx ON autosnap.autosnap_api_services (LOWER(code));
CREATE INDEX IF NOT EXISTS autosnap_api_services_list_idx ON autosnap.autosnap_api_services (active, category, name);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_service_grants (
  user_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_services(id) ON DELETE CASCADE,
  granted_by TEXT REFERENCES autosnap.autosnap_users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, service_id)
);
CREATE INDEX IF NOT EXISTS autosnap_api_service_grants_service_idx ON autosnap.autosnap_api_service_grants (service_id);

ALTER TABLE autosnap.autosnap_api_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_service_grants ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE autosnap.autosnap_api_services FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_service_grants FROM anon, authenticated;
