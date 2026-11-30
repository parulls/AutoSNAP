-- A service grant implies that the account must be able to open API Workspace.
-- Preserve every existing privilege and only append the missing module key.
SET search_path TO autosnap, public;

UPDATE autosnap_users AS users
SET privileges = COALESCE(users.privileges, '[]'::jsonb) || '["api_workspace"]'::jsonb
WHERE users.role <> 'admin'
  AND EXISTS (
    SELECT 1
    FROM autosnap_api_service_grants AS grants
    WHERE grants.user_id = users.id
  )
  AND NOT (COALESCE(users.privileges, '[]'::jsonb) @> '["api_workspace"]'::jsonb);
