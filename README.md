# LegacyLedger

LegacyLedger is an India-focused digital estate continuity and claim-workflow system: owners declare assets and evidence, then authorized family/executors receive source-grounded, asset-specific claim guidance after a controlled release.

Built as a DBMS project, it organizes people, assets, institutions, documents, permissions, workflows, and audit records.

## Estate setup and release

Start PostgreSQL and MongoDB with `docker compose up -d`. On an existing installation,
apply new numbered SQL migrations in order. Migration `011_estate_lifecycle.sql`
preserves earlier release and workflow history. Claimants can retry a pending
synthetic demo request after an upgrade. The demo reset script
recreates the local databases and vault from scratch.

Run the API, background worker, and frontend in separate terminals:

```sh
.venv/bin/python -m uvicorn api.main:app --reload
.venv/bin/python -m worker.main
npm --prefix frontend run dev
```

1. In the owner portal, choose **Set up my estate**, register assets, attach
   supporting documents, and assign each asset to the appropriate claimant.
2. In the claimant portal, submit a synthetic certificate for a seeded demo estate.
   If the file checks fail, select the same estate and upload a correction. A passing
   certificate starts the owner’s veto window. Set `DEMO_AUTO_VERIFY=false` to disable
   releases. Estates created in the app cannot release real records.
3. The owner can veto a pending passing request from **Estate Release**. If the
   window expires, the worker creates checklists for assigned claimants. Deferred
   assets show the reason in **Release Summary**.
4. Claimants complete their checklists, record filing with their institution, and
   track outcomes. The worker lapses inactive claims and archives eligible estates.
