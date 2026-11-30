-- Preserve the nested folder path when a Postman collection is imported.
ALTER TABLE autosnap.autosnap_api_requests
  ADD COLUMN IF NOT EXISTS folder_path TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS autosnap_api_requests_folder_idx
  ON autosnap.autosnap_api_requests (collection_id, folder_path, sort_order);
