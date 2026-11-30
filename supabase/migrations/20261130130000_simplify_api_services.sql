-- API Service is self-contained. Preserve any old environment label in archived JSON,
-- then remove the redundant column from the active service model.
SET search_path TO autosnap, public;

UPDATE autosnap.autosnap_api_services
SET config = config || jsonb_build_object('_legacyEnvironmentLabel', environment_label)
WHERE environment_label <> '';

ALTER TABLE autosnap.autosnap_api_services
  DROP COLUMN IF EXISTS environment_label;

-- User API Workspace is no longer part of the execution model. The previous
-- migration already copied historical labels into autosnap_runs.request_json.
DROP INDEX IF EXISTS autosnap.autosnap_api_history_workspace_user_idx;
ALTER TABLE autosnap.autosnap_api_request_history
  DROP COLUMN IF EXISTS workspace_user_id,
  DROP COLUMN IF EXISTS workspace_user_name,
  DROP COLUMN IF EXISTS workspace_user_identifier;
