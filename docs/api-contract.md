# LegacyLedger — Frontend API Contract

- **Backend Base URL:** `http://127.0.0.1:8000` (Swagger UI at `/docs`)
- **CORS Origin:** `http://localhost:5173`
- **Session Auth (`ADR 0029`):** Always pass `credentials: "include"` in `fetch` (or `withCredentials: true` in Axios). Call `GET /auth/me` on app load to hydrate `{account_id, person_id, username, display_name, role}`. Demo accounts are defined in `seed/001_demo_seed.sql`.

## Endpoints by Group

### Auth & System
- `POST /auth/login` — `{username, password}` → `{status, user}`
- `GET /auth/me` — returns current authenticated user (`401` if unauthenticated)
- `POST /auth/logout` — clears session
- `GET /health` — PostgreSQL + MongoDB health counts

### Owner Portal (`OWNER`)
- `POST /owner/estate` — create or return the current owner’s estate
- `GET /owner/estate` — `{estate, assets, nominations, designations, ownership_shares, institutions, people}`
- `POST /owner/assets` — `{institution_id, asset_type, raw_identifier}`
- `PATCH /owner/assets/{asset_id}` — `{asset_type?, account_mask?}`
- `POST /owner/assets/{asset_id}/ownership` — `{person_id, ownership_share}`
- `POST /owner/assets/{asset_id}/nominations` — `{nominee_person_id, appointee_person_id?, allocation_pct, is_minor}`
- `POST /owner/assets/{asset_id}/designations` — assign a claimant or update their claim route
- `DELETE /owner/assets/{asset_id}/designations/{claimant_id}` — remove the assignment before release

### Documents, AES-256-GCM Vault & OCR
- `GET /owner/documents` — lists owner documents with `asset_ids`, `filename`, `version_id`, `uploaded_at`
- `POST /owner/documents` — multipart (`document_type`, `asset_ids`, `file`). Files failing validation return `422`. Supporting documents return `extraction_id: null`.
- `DELETE /owner/documents/{document_id}` — deletes document and fires `ADR 0012` integrity trigger
- `GET /owner/extractions` — pending MongoDB extraction candidates
- `POST /owner/extractions/{extraction_id}/confirm` — promotes candidate to PostgreSQL & purges temp candidate
- `GET /documents/{document_id}/download` — RBAC-checked decrypted download + audit log

### Release Request & Owner Veto
- `GET /claimant/release-requests` — claimant's requests with `owner_name`, `status`, `certificate_check_outcome`, `veto_started_at`, `veto_deadline_at`
- `POST /claimant/release-requests` — multipart (`estate_id`, `certificate`). Certificate uploads accept PDF, PNG, or JPEG. Submitting a corrected certificate updates the same pending request. The veto window starts after a passing certificate for a synthetic demo estate. Real-record release is disabled.
- `GET /owner/release-alerts` — owner's release alerts + `notifications` (`IN_APP`, `EMAIL`, `WHATSAPP`)
- `POST /owner/release-requests/{request_id}/veto` — row-locked owner veto on a pending request that passed basic checks, before the veto deadline if a window has started

### Claimant Workflows, Summary & Privacy
- `GET /claimants/me/assets` — scoped rows from `v_authorized_claimant_assets`
- `GET /release-summary` — `{scope, items}`
- `GET /workflows/{workflow_id}` — workflow detail + `next_item`, `allowed_transitions`, `can_edit_checklist` + `checklist` (`title`, `description`, `required`, `waiver`, `source_url`) + `corrections` (`proposed_note`, `unverified`) + `documents` (`document_id`, `document_type`, `filename`)
- `PATCH /workflows/{workflow_id}/checklist/{item_id}` — `{status: "PENDING" | "COMPLETED"}` (`403` on `WAIVED`)
- `POST /workflows/{workflow_id}/status` — `{status}`
- `POST /workflows/{workflow_id}/corrections` — `{proposed_note}` (persisted append-only)
- `GET /privacy/audit` — read-only audit trail for the authenticated user
- `POST /privacy/requests` — `{request_type: "DATA_ERASURE" | "DATA_EXPORT", reason}`

### Cited Guidance Q&A (`pgvector`)
- `GET /qa/sources` — indexed guidance sources with `url` and passage counts
- `POST /qa/ask` — `{question, asset_class?, top_k?}` → `{answer_summary, citations}`. Each citation includes its `source_url`. Weak matches return an empty citation list.
