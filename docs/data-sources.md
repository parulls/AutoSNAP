# AutoSNAP data sources of truth

## Database (Supabase)

- **Production schema SoT:** `supabase/migrations/` applied with `npm run db:migrate`.
- **Nest mirror (PGlite/tests only):** `migrations/`. Do **not** set `AUTOSNAP_RUN_MIGRATIONS=true` against shared Supabase.
- **Runtime access:** Nest `DatabaseService` via `DATABASE_URL` (`search_path=autosnap,public`).
- **Master data:** `autosnap_records` EAV. Canonical relation: `endpoint` → `service` → `template`.
- **Account roles:** `autosnap_roles` contains the seeded Admin, Petugas, and Tester roles (IDs `admin`, `petugas`, and `qa_tester`). The five-role limit includes these system roles. Named role privileges are copied to members and service access is maintained through role and account grants. Legacy account role `tester` maps to `petugas`. `autosnap_captchas` and `autosnap_evidence_screenshots` are unused and archived in `autosnap_archive` before drop.
- **Service behavior:** `service.data.capabilities` (see `backend/src/service-capabilities.ts`).

## Bundled JSON

| File | Role |
|------|------|
| `app/scenario-catalog.json` | Scenario IDs (informational SNAP templates). |
| `app/snap-spec-catalog.json` | Spec enrichment for documentation import / seed. |

## API Workspace

The service configuration and scenarios live in `autosnap_api_services.config`. Grants are stored in `autosnap_api_service_grants`. A managed request writes its redacted exchange and shared run in one transaction. Scenario runs retain the expected values and description used at execution. A matching negative response can pass. See [Service API Workspace](api-service-workspace.md).

## Dev Site and Client Simulator status vocabulary (`autosnap_runs.status`)

Positive testing: if Expected SNAP `responseCode` is set, validate SNAP then HTTP (`SNAP_AND_HTTP`). If Expected SNAP is empty, use HTTP only (`HTTP_ONLY`). Negative testing always uses Expected HTTP only. `PASSED` still requires all required official ASPI PDFs.

| Status | Meaning |
|--------|---------|
| `PASSED` | Validation matched **and** all required ASPI PDFs stored |
| `COMPLETED` | Validation matched; ASPI PDFs incomplete |
| `FAILED` | SNAP and/or HTTP did not match expected (no HTTP fallback when SNAP was configured) |
| `AUTOMATION_ERROR` | No HTTP response from target API |
| `VALIDATION_ERROR` | Required config invalid before send |
| `CANCELLED` | User cancelled |
| `RUNNING` | In flight |

Evidence: official ASPI PDFs only (`autosnap_evidence_pdfs`). AutoSNAP-generated report PDFs removed.

Reprocessing: `retryAspiEvidence` downloads missing official PDFs only. It does not call the target API. A live evidence lease returns `PROCESSING` instead of `AUTOMATION_ERROR`. PDFs already stored are reconciled to `PASSED` when HTTP matched, left `COMPLETED` while any required PDF is missing, and left `FAILED` when HTTP did not match. Each attempt is appended to `request_json.reprocessAudit`. `resumeTesting` remains pre-HTTP, with explicit confirmation before a mutating retry. Same `run_id`; no duplicate history.

## ASPI live gaps (not covered by automated suite)

These need a real ASPI Developer Portal session and are intentionally left as integration gaps:

- Activity ID correlation against live portal UI / activity table changes
- Headless login session expiry mid-`resumeTesting`
- Full end-to-end official PDF download timing under production portal load
