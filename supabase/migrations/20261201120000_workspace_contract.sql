-- Applied in the migration runner transaction. Archive only retired metadata.
SET search_path TO autosnap, public;
LOCK TABLE autosnap_api_services IN ACCESS EXCLUSIVE MODE;
CREATE TABLE autosnap_workspace_metadata_archive (
  service_id text PRIMARY KEY,
  description text NOT NULL,
  category text NOT NULL,
  body_rules jsonb NOT NULL
);
ALTER TABLE autosnap_workspace_metadata_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON autosnap_workspace_metadata_archive FROM PUBLIC;

INSERT INTO autosnap_workspace_metadata_archive(service_id, description, category, body_rules)
SELECT id, description, category, jsonb_strip_nulls(jsonb_build_object(
  'requiredFields', config #> '{body,requiredFields}', 'readOnlyFields', config #> '{body,readOnlyFields}'))
FROM autosnap_api_services
WHERE description <> '' OR category <> '' OR (config->'body') ?| ARRAY['requiredFields','readOnlyFields'];

DROP INDEX IF EXISTS autosnap_api_services_list_idx;
ALTER TABLE autosnap_api_services DROP COLUMN description, DROP COLUMN category;
CREATE INDEX autosnap_api_services_list_idx ON autosnap_api_services (active DESC, name);
UPDATE autosnap_api_services SET config = config #- '{body,requiredFields}' #- '{body,readOnlyFields}'
WHERE (config->'body') ?| ARRAY['requiredFields','readOnlyFields'];

-- Historical scenario defaults can contain credentials. History needs only the scenario identity.
UPDATE autosnap_runs SET request_json = request_json #- '{context,scenario,values}'
WHERE mode = 'api_workspace' AND (request_json #> '{context,scenario}') ? 'values';
