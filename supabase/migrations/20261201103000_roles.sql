-- Named roles map menus and API services. Existing user grants stay until a role is saved.

CREATE TABLE IF NOT EXISTS autosnap.autosnap_roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  privileges JSONB NOT NULL DEFAULT '[]'::jsonb,
  system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS autosnap_roles_name_idx ON autosnap.autosnap_roles (LOWER(name));

CREATE TABLE IF NOT EXISTS autosnap.autosnap_role_services (
  role_id TEXT NOT NULL REFERENCES autosnap.autosnap_roles(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES autosnap.autosnap_api_services(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, service_id)
);

ALTER TABLE autosnap.autosnap_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap.autosnap_role_services ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE autosnap.autosnap_roles FROM anon, authenticated;
REVOKE ALL ON TABLE autosnap.autosnap_role_services FROM anon, authenticated;

INSERT INTO autosnap.autosnap_roles (id, name, description, privileges, system, created_at, updated_at)
VALUES
  ('admin', 'Admin', 'Seluruh menu dan seluruh service.', '["dashboard","dev_site","client_simulator","master_data","user_management","history_all","api_workspace"]'::jsonb, TRUE, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
  ('petugas', 'Petugas', 'Dev Site Client dan Client Simulator.', '["dashboard","dev_site","client_simulator"]'::jsonb, TRUE, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
  ('qa_tester', 'Tester', 'Pengujian pada API Workspace.', '["dashboard","api_workspace"]'::jsonb, TRUE, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;
