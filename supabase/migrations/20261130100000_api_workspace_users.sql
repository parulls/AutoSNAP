-- Attribute every API Workspace execution to a managed business user.
-- The actor account (owner_id) remains for authorization; the selected user is snapshotted for audit history.

ALTER TABLE autosnap.autosnap_api_request_history
  ADD COLUMN IF NOT EXISTS workspace_user_id TEXT REFERENCES autosnap.autosnap_records(id) ON DELETE SET NULL;

ALTER TABLE autosnap.autosnap_api_request_history
  ADD COLUMN IF NOT EXISTS workspace_user_name TEXT NOT NULL DEFAULT '';

ALTER TABLE autosnap.autosnap_api_request_history
  ADD COLUMN IF NOT EXISTS workspace_user_identifier TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS autosnap_api_history_workspace_user_idx
  ON autosnap.autosnap_api_request_history (workspace_user_id, created_at DESC);
