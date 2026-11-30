-- Link API Workspace executions to the shared History Testing table.
-- Existing workspace history rows are copied; nothing is deleted.

ALTER TABLE autosnap.autosnap_api_request_history
  ADD COLUMN IF NOT EXISTS run_id TEXT REFERENCES autosnap.autosnap_runs(id) ON DELETE SET NULL;

INSERT INTO autosnap.autosnap_runs (
  id, operator_id, client_id, project_id, environment_id, user_id, service_id, endpoint_id,
  scenario_id, mode, status, http_status, response_code, expected_code, duration_ms,
  request_json, response_json, notes, created_at
)
SELECT
  h.id,
  h.owner_id,
  'api-workspace',
  COALESCE(h.collection_id, 'api-workspace'),
  'api-workspace',
  h.workspace_user_id,
  COALESCE(h.request_id, 'api-workspace'),
  'api-workspace',
  NULL,
  'api_workspace',
  CASE LOWER(h.validation_status)
    WHEN 'passed' THEN 'PASSED'
    WHEN 'failed' THEN CASE WHEN h.http_status IS NULL THEN 'AUTOMATION_ERROR' ELSE 'FAILED' END
    WHEN 'warning' THEN 'COMPLETED'
    ELSE 'COMPLETED'
  END,
  h.http_status,
  NULL,
  NULL,
  h.duration_ms,
  jsonb_build_object(
    'mode', 'api_workspace',
    'operator', jsonb_build_object('id', h.owner_id),
    'context', jsonb_build_object(
      'service', h.api_name,
      'environment', h.environment_name,
      'endpoint', h.endpoint,
      'method', h.method,
      'workspaceUser', h.workspace_user_name,
      'workspaceUserId', h.workspace_user_id,
      'validation', h.validation_status,
      'requestId', h.request_id
    ),
    'request', h.request_redacted
  ),
  COALESCE(h.response_redacted, '{}'::jsonb),
  LEFT(h.method || ' ' || h.api_name, 500),
  h.created_at
FROM autosnap.autosnap_api_request_history h
WHERE h.run_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM autosnap.autosnap_runs r WHERE r.id = h.id);

UPDATE autosnap.autosnap_api_request_history h
SET run_id = h.id
WHERE h.run_id IS NULL
  AND EXISTS (SELECT 1 FROM autosnap.autosnap_runs r WHERE r.id = h.id);

CREATE INDEX IF NOT EXISTS autosnap_api_history_run_idx
  ON autosnap.autosnap_api_request_history (run_id);
