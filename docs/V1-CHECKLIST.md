# v1.0 pilot readiness — progress checklist

**Updated:** 2026-12-25
**Status:** v0.1–v0.5 are implemented and verified. v1.0 is the remaining readiness work before supervised lab use.
**Related:** [Requirements](REQUIREMENTS.md), [Deployment](DEPLOYMENT.md), [Database schema](DATABASE-SCHEMA.md).

No new clinical or billing features belong in v1.0. Remaining work is operational readiness and lab sign-off.

## Version overview

| Version | Outcome | Status |
| --- | --- | --- |
| v0.1 | Installation setup and staff access | Implemented and verified |
| v0.2 | Patients, test catalog, orders and samples | Implemented and verified |
| v0.3 | Results, clinical review and reports | Implemented and verified |
| v0.4 | Invoices, payments and receipts | Implemented and verified |
| v0.5 | Routine administration, summaries and audit viewer | Implemented and verified |
| v1.0 | Supervised pilot readiness | In progress |

Release rules:
- Versions build one at a time: define scope and acceptance, implement, verify with synthetic data, record results/limits and migration notes.
- Use `v0.x.0` for a milestone and `v0.x.y` patches for fixes without expanding scope.
- Tag a release in Git only after acceptance evidence is recorded. Upgrades must be tested; rolling back an image does not undo a schema migration.
- Only one writable installation per customer at a time.

## Already done

- [x] v0.1–v0.5 features implemented and verified (`npm run build`, `npm run verify:v05` — 43/43 checks).
- [x] Local Docker stack builds and starts; migrations run automatically; `/health` and UI respond.
- [x] Local `backup.sh` creates `db.dump`, `storage.tar.gz`, `SHA256SUMS` and `manifest.json` (installation ID, versions, checksums, file hashes).
- [x] Local `restore.sh` verifies checksums, restores DB/files, revokes restored sessions and restores baseline data (verified 2026-12-05).
- [x] Encrypted off-site backup tooling (`deploy/scripts/offsite-backup.sh`, 20/20 checks) and upgrade/migration checks (`npm run verify:migrations`, 95/95 checks) verified locally.
- [x] Local restore drill from an encrypted off-site archive onto a fresh isolated stack (recovery 8 seconds) and disconnected-operation drill (20/20 workflow checks) passed locally on 2026-12-22. Details and limitations: [Deployment evidence](DEPLOYMENT.md#pilot-release-evidence).

## Remaining work

### 1. Off-site encrypted backup
Local tooling and drills are done (`offsite-backup.sh` run/upload/flush/status/restore; [evidence](DEPLOYMENT.md#off-site-encrypted-backup-exercise--2026-12-19)).

- [x] Encrypt backup archives with a key kept outside the repository and backup folders.
- [x] Copy encrypted archives to a separate off-site location (mounted directory or optional rclone remote).
- [x] Queue encrypted backups when the destination is unreachable and upload them on the next run.
- [x] Report the age of the latest off-site copy and pending queue; fail when missing, stale or disk space is low.
- [x] Provide a restore helper that decrypts, extracts and verifies checksums before `restore.sh`.
- [ ] Run a live off-site backup with the lab's real destination, key custody and schedule; record evidence in `DEPLOYMENT.md`.

### 2. Upgrade and migration checks
Automated checks are done ([evidence](DEPLOYMENT.md#migration-and-upgrade-exercise--2026-12-22)).

- [x] Fresh install of all migrations on an empty database (with and without seed data).
- [x] Stepwise upgrade from each earlier version with synthetic historical data; re-running migrations is idempotent.
- [x] Catalog/patient/lab edits leave approved results, issued invoices and released report files intact.
- [x] Interrupted upgrade rehearsal: failed migration rolls back all DDL and data; rerun succeeds after fixing the cause. Recovery note is in [Deployment](DEPLOYMENT.md#updates).

### 3. VPS deployment and migration
- [ ] Verify two independent installations on one shared VPS stay isolated (Compose project, network, volumes, credentials, backups).
- [ ] Validate HTTPS/Caddy routing and private database ports on a real VPS.
- [ ] Rehearse local-to-VPS cutover with exactly one writable source at a time and record cutover time.

### 4. Restore and disconnected-operation drills
Local rehearsals are done ([evidence](DEPLOYMENT.md#restore-from-encrypted-off-site-archive-onto-a-fresh-isolated-stack--2026-12-22) and [disconnected-operation drill](DEPLOYMENT.md#disconnected-operation-drill--2026-12-22)).

- [ ] Restore DB and files from an off-site copy onto a fresh isolated server; verify counts, balances, numbering counters, permissions, report versions and file hashes; record recovery time. **Local isolated-stack rehearsal passed; still open for a real separate server/VPS and real off-site destination.**
- [x] Demonstrate core local workflow with internet disconnected, including queued off-site transfer and visible backup age. **Simulated at Docker network level; host internet remained up — not a physical outage test.**
- [ ] Validate report/receipt printers and expected workload performance.

### 5. Staff validation and pilot policies
- [ ] Complete the end-to-end workflow with lab staff: registration → sample → results → approval → report → invoice → payment.
- [ ] Admin confirms final clinical, release and payment policies in Settings (version-checked and audited).
- [ ] Settle open pilot-lab details in [Requirements](REQUIREMENTS.md#to-settle-with-the-pilot-lab): catalog/ranges, reviewer rules, report/receipt format, unpaid-report policy, server/device/printer inventory, backup frequency/retention/RPO/RTO, data correction/export/retention responsibilities.
- [ ] Record all acceptance evidence in this checklist and in [Deployment](DEPLOYMENT.md#pilot-release-evidence).

## v0.5 verification

Run on 2026-12-03 against a migrated local PostgreSQL 19 database: `npm run build`, `npm run db:migrate`, `npm run db:seed`, `npm run verify:v05`.

`verify:v05` starts the built API if needed, inserts an isolated non-zero invoice/payment/refund fixture, and removes it afterwards. **43 checks passed**, covering:
- Dashboard work queue, daily activity and recent orders reconcile to source records.
- Dashboard and financial summaries (collections, returns, net movement, payment methods, outstanding) reconcile to source records with a non-zero 400/100/700 fixture.
- Payment event dates and capture dates bucket in the lab timezone; local-day ranges are half-open and DST-safe (24h Karachi, 23h US spring-forward, 25h US fall-back).
- Technician role gets `403` on financial summaries, audit events, staff administration and policy settings.
- Policy edits bump row version, clear confirmation, need a reason, reject stale versions with `409`, record actor/time and write audit entries.
- Role changes, financial grants/revokes invalidate existing sessions immediately; the last active administrator cannot be deactivated.

The check restores policy and staff state. The pilot still needs a real administrator to review and confirm the final policies in Settings.

## Policy decisions

- **2026-12-07 — Administrator is a superuser.** `lab_administrator` receives every role permission, including `result:approve` and `report:release`, and the initial admin account is seeded with all four financial grants (`discount`, `invoice_adjust`, `refund`, `payment_reverse`). Upgrades re-grant every existing permission to the role. The self-review policy still applies to non-admin staff; the lab administrator may always self-review, and such self-review is marked in the audit entry. Sensitive actions are still audited; removing a permission from the administrator requires an explicit policy change. Verified by `verify:v05` and `/auth/me` returning 16 permissions.
- Default setting (still needs pilot confirmation): routine report delivery is allowed without full payment (`require_full_payment_for_delivery=false`). Payment state never implies clinical approval.

## Next step

Complete the open v1.0 items above: real VPS/off-site setup with HTTPS and isolation, real fresh-server restore, printer/workload checks, staff end-to-end validation and final policy confirmation. Track evidence in [Deployment](DEPLOYMENT.md#pilot-release-evidence).
