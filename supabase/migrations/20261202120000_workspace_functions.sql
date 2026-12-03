-- Keep historical service identifiers and grants; existing rows are HTTP services.
SET search_path TO autosnap, public;
ALTER TABLE autosnap.autosnap_api_services
  ADD COLUMN IF NOT EXISTS entry_type TEXT NOT NULL DEFAULT 'service',
  ALTER COLUMN code DROP NOT NULL,
  ALTER COLUMN method DROP NOT NULL,
  ALTER COLUMN endpoint DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'autosnap_api_services_entry_type_check') THEN
    ALTER TABLE autosnap.autosnap_api_services
      ADD CONSTRAINT autosnap_api_services_entry_type_check CHECK (entry_type IN ('service','function'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'autosnap_workspace_entry_shape') THEN
    ALTER TABLE autosnap.autosnap_api_services
      ADD CONSTRAINT autosnap_workspace_entry_shape CHECK (
        (entry_type='service' AND method IS NOT NULL AND endpoint IS NOT NULL)
        OR (entry_type='function' AND method IS NULL AND endpoint IS NULL)
      );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS autosnap_workspace_entries_name_idx ON autosnap.autosnap_api_services(name,id);
