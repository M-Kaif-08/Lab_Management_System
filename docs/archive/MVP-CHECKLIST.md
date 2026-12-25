# MVP delivery checklist

**Updated:** 2026-12-07  
**Current state:** v0.1–v0.5 implemented and v0.5 verified against a migrated database. Results, reports, billing and the v0.5 administration screens — operational dashboard, financial summaries, audit search, staff/access management and version-checked policy confirmation — are in the codebase.

## Delivery order

The [version roadmap](VERSION-ROADMAP.md) defines release scope, demonstrations and completion criteria. This checklist tracks delivery progress.

Milestones build on each other. All items remain unchecked until implemented and verified. Each milestone includes permissions, input validation, safe errors, audit coverage and tests for its critical behavior.

| Milestone | Scope | Completion evidence |
| --- | --- | --- |
| v0.1 Foundation | Workspace, database foundation, account setup/recovery, sessions, staff roles, lab settings, initial Docker configuration | Pass the [foundation acceptance checks](V0.1-SPECIFICATION.md#acceptance-checklist) |
| v0.2 Registration and ordering | Patients, catalog/parameters/ranges/panels, orders and sample tracking | Create a multi-test order; retain price/definition snapshots; exercise rejected sample/recollection; prove concurrent identifiers remain unique |
| v0.3 Results and reports | Typed results, review/approval, partial release, PDF printing and amendments | Block unapproved release; retain approved revisions and earlier reports; display correct patient/lab identity |
| v0.4 Billing | Invoices, discounts, full/partial payments, receipts and reversals | Verify exact totals/balances, permissions, concurrent payments and duplicate-action protection |
| v0.5 Administration | Complete settings/staff screens, operational dashboard, collection summaries and audit viewer | Totals reconcile to records; permissions apply to all views/actions |
| v1.0 Pilot readiness | Local/VPS installation, monitoring, backups, recovery, updates, migration and training | Restore on a fresh installation, validate both hosting modes and complete the workflow with lab staff |

Stages v0.2 through v0.4 together deliver the first complete patient-to-report-and-payment workflow. Billing follows results in development order; staff can collect payment earlier in the operational workflow.

## Progress

- [x] v0.1 Foundation
- [x] v0.2 Registration and ordering
- [x] v0.3 Results and reports
- [x] v0.4 Billing
- [x] v0.5 Administration
- [ ] v1.0 Pilot readiness

v1.0 denotes supervised pilot readiness, not an automatic commercial launch. Client-specific clinical/operational validation remains required.

## v0.5 verification evidence

Run on 2026-12-03 against a migrated local PostgreSQL 19 database:

```text
npm run build
npm run db:migrate
npm run db:seed
npm run verify:v05
```

`npm run verify:v05` starts the built API if needed, inserts an isolated non-zero invoice/payment/refund fixture, and removes it afterwards. All **43 checks passed**, covering:

- Dashboard work queue, daily activity and recent orders reconcile to source records.
- Dashboard and financial-summary collections, returns, net movement, payment methods and outstanding balances reconcile to source records (verified with a non-zero 400/100/700 fixture).
- Payment event dates and capture dates are bucketed in the lab timezone.
- Local-day ranges are half-open and DST-safe: 24h in Karachi, 23h on US spring-forward, 25h on US fall-back.
- Technician role receives `403` on financial summaries, audit events, staff administration and policy settings.
- Policy edits increment the row version, clear confirmation, require a reason, reject stale versions with `409`, record actor/time, and write audit entries.
- Role changes, financial grants and financial revokes invalidate existing sessions immediately; the last active administrator cannot be deactivated.

The verification restores policy and staff state, including the pre-run confirmation state. The pilot still requires a real administrator to review and confirm the final clinical, release and payment policies in Settings.

## v1.0 progress evidence

Local Docker deployment and backup/restore were exercised on 2026-12-05 with `deploy/docker-compose.yml` and the scripts in `deploy/scripts/`:

- Fresh stack built and started; API migrations ran automatically; `/health` and the web UI returned successfully.
- `backup.sh` produced a database dump, storage archive, `SHA256SUMS` and a manifest with installation ID, application/schema versions, 12 migration/schema checksums, backup time and per-file SHA-256/size.
- After the backup, a synthetic payment, patient-name change and storage-file change were added.
- `restore.sh <backup> --yes` verified checksums, restored DB/files, matched baseline counts, balances (`600.00` invoiced, `250.00` paid, `350.00` outstanding), numbering counters and 28 role permissions, removed the mutated file, restored the original file hash, rejected the pre-restore token with `401`, and incremented every staff `token_version` from `1` to `2`. Recovery took 11.1 seconds.

Still required for v1.0: real off-site destination with key custody/schedule, GitHub/VPS deployment isolation and cutover, real fresh-server off-site restore (local isolated-stack rehearsal passed 2026-12-22), printer/workload validation, complete staff-confirmed workflow and final policy confirmation. Encrypted off-site backup tooling (20/20 checks), migration/upgrade checks including interrupted-upgrade rollback (95/95 checks), the local fresh-stack restore drill and the local disconnected-operation drill (20/20 workflow checks with queued off-site backup) are verified locally; see [Deployment evidence](../DEPLOYMENT.md#pilot-release-evidence) and the [v1.0 checklist](../V1-CHECKLIST.md).

## Policy decisions

- **2026-12-07 — Administrator is a superuser.** `lab_administrator` receives every role permission, including `result:approve` and `report:release`, and the initial admin account is seeded with all four financial grants (`discount`, `invoice_adjust`, `refund`, `payment_reverse`). Upgrades re-grant every existing permission to the role. This supersedes the earlier "administrative access alone does not grant clinical approval" rule. The self-review policy still applies to non-admin staff; the lab administrator may always self-review, and such self-review is marked in the audit entry. Sensitive actions remain audited, and removing a permission from the administrator requires an explicit policy change. Verified with `npm run verify:v05` (43/43 checks passed) and an API `/auth/me` check returning 16 permissions.

## Next action

Complete the remaining [v1.0 pilot readiness](RELEASE-SPECIFICATIONS.md#v10--pilot-readiness) items: installation/configuration for VPS hosting, upgrade and migration checks, monitoring, disconnected-operation drill and staff training. Confirm the [pilot lab details](../REQUIREMENTS.md#details-to-settle-with-the-pilot-lab) before the supervised workflow run. Track the open items in the [v1.0 checklist](../V1-CHECKLIST.md).

## Scope references

- [Requirements](../REQUIREMENTS.md): workflows, roles and exclusions.
- [Architecture](../ARCHITECTURE.md): application structure and configuration.
- [Database design](../DATABASE-SCHEMA.md): records and integrity.
- [Deployment](../DEPLOYMENT.md): local/VPS operation, updates and recovery.
