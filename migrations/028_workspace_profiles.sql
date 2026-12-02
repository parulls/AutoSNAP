-- Credential profiles for API Workspace. Separate from Client Simulator providers and from login users.
SET search_path TO autosnap, public;

CREATE TABLE IF NOT EXISTS autosnap_workspace_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data JSONB NOT NULL,
  created_by TEXT REFERENCES autosnap_users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS autosnap_workspace_profiles_name_idx ON autosnap_workspace_profiles (LOWER(name));

CREATE TABLE IF NOT EXISTS autosnap_workspace_profile_users (
  profile_id TEXT NOT NULL REFERENCES autosnap_workspace_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES autosnap_users(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, user_id)
);

CREATE TABLE IF NOT EXISTS autosnap_workspace_profile_services (
  profile_id TEXT NOT NULL REFERENCES autosnap_workspace_profiles(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES autosnap_api_services(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, service_id)
);

ALTER TABLE autosnap_workspace_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap_workspace_profile_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE autosnap_workspace_profile_services ENABLE ROW LEVEL SECURITY;
