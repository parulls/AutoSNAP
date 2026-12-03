-- Drop legacy unused/write-only API Workspace v1 tables.
-- Active API Workspace services live in autosnap.autosnap_api_services, and all execution history lives in autosnap.autosnap_runs.
DROP TABLE IF EXISTS autosnap.autosnap_api_test_results;
DROP TABLE IF EXISTS autosnap.autosnap_api_request_history;
DROP TABLE IF EXISTS autosnap.autosnap_api_environment_variables;
DROP TABLE IF EXISTS autosnap.autosnap_api_environments;
DROP TABLE IF EXISTS autosnap.autosnap_api_requests;
DROP TABLE IF EXISTS autosnap.autosnap_api_spec_operations;
DROP TABLE IF EXISTS autosnap.autosnap_api_specifications;
DROP TABLE IF EXISTS autosnap.autosnap_api_collections;
