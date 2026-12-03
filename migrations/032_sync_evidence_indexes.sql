-- Synchronize evidence verification indexes with Supabase migration 20261120140000_evidence_verification.sql.
CREATE INDEX IF NOT EXISTS autosnap_evidence_pdfs_verification_idx ON autosnap_evidence_pdfs (verification_status);
CREATE INDEX IF NOT EXISTS autosnap_evidence_pdfs_fingerprint_idx ON autosnap_evidence_pdfs (content_fingerprint);
CREATE INDEX IF NOT EXISTS autosnap_evidence_pdfs_backup_run_idx ON autosnap_evidence_pdfs_backup (run_id, activity_id);
