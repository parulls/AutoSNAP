-- API Workspace. Credentials are encrypted environment variables, not a second secret table.
-- RLS denies PostgREST roles. The Nest service role remains the only client, same as evidence PDFs.

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_collections (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS autosnap_api_collections_owner_idx ON autosnap.autosnap_api_collections (owner_id, sort_order, name);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_specifications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1',
  format TEXT NOT NULL CHECK (format IN ('openapi-json','openapi-yaml','manual','pdf')),
  source_name TEXT NOT NULL DEFAULT '',
  document JSONB,
  pdf_data BYTEA,
  byte_size INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (format <> 'pdf' OR (pdf_data IS NOT NULL AND byte_size IS NOT NULL AND byte_size > 0 AND byte_size <= 120000)),
  CHECK (format = 'pdf' OR document IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS autosnap_api_specifications_owner_idx ON autosnap.autosnap_api_specifications (owner_id, updated_at);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_spec_operations (
  id TEXT PRIMARY KEY,
  specification_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_specifications(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  detail JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS autosnap_api_spec_operations_spec_idx ON autosnap.autosnap_api_spec_operations (specification_id, method, path);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_requests (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_collections(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  spec_operation_id TEXT REFERENCES autosnap.autosnap_api_spec_operations(id) ON DELETE SET NULL,
  draft JSONB NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS autosnap_api_requests_collection_idx ON autosnap.autosnap_api_requests (collection_id, sort_order, name);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_environments (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_production BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS autosnap_api_environments_owner_idx ON autosnap.autosnap_api_environments (owner_id, name);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_environment_variables (
  id TEXT PRIMARY KEY,
  environment_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_environments(id) ON DELETE CASCADE,
  var_key TEXT NOT NULL,
  value_encrypted TEXT NOT NULL,
  sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (environment_id, var_key)
);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_request_history (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES autosnap.autosnap_users(id) ON DELETE CASCADE,
  collection_id TEXT REFERENCES autosnap.autosnap_api_collections(id) ON DELETE SET NULL,
  request_id TEXT REFERENCES autosnap.autosnap_api_requests(id) ON DELETE SET NULL,
  api_name TEXT NOT NULL,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  environment_name TEXT NOT NULL DEFAULT '',
  http_status INTEGER,
  duration_ms INTEGER,
  response_bytes INTEGER,
  validation_status TEXT NOT NULL,
  error_message TEXT NOT NULL DEFAULT '',
  request_redacted JSONB NOT NULL,
  response_redacted JSONB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS autosnap_api_history_owner_idx ON autosnap.autosnap_api_request_history (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS autosnap_api_history_endpoint_idx ON autosnap.autosnap_api_request_history (endpoint);

CREATE TABLE IF NOT EXISTS autosnap.autosnap_api_test_results (
  id TEXT PRIMARY KEY,
  history_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_request_history(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS autosnap_api_test_results_history_idx ON autosnap.autosnap_api_test_results (history_id);

ALTER TABLE autosnap.autosnap_api_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_specifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_spec_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_environments ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_environment_variables ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_request_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_api_test_results ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE autosnap.autosnap_api_collections FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_specifications FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_spec_operations FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_requests FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_environments FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_environment_variables FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_request_history FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_api_test_results FROM anon, authenticated;
