-- Credential profiles were cancelled. Each API Workspace service stores its own credential in config.
SET search_path TO autosnap, public;

DROP TABLE IF EXISTS autosnap_workspace_profile_services;
DROP TABLE IF EXISTS autosnap_workspace_profile_users;
DROP TABLE IF EXISTS autosnap_workspace_profiles;
