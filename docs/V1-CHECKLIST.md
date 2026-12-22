# v1.0 pilot readiness — simple checklist

**Updated:** 2026-12-22
**Status:** v0.1–v0.5 are implemented and verified. v1.0 is the remaining readiness work before supervised lab use.
**Scope reference:** [Release specifications](RELEASE-SPECIFICATIONS.md#v10--supervised-pilot), [Deployment plan](DEPLOYMENT.md), [database gate](database/V0.5-V1.0.md#v10-database-and-operational-gate).

No new clinical or billing features belong in v1.0. The remaining work is operational readiness and lab sign-off.

## Already done

- [x] v0.1–v0.5 features implemented and verified (`npm run build`, `npm run verify:v05` — 43/43 checks).
- [x] Local Docker stack builds and starts; migrations run automatically; `/health` and UI respond.
- [x] Local `backup.sh` creates `db.dump`, `storage.tar.gz`, `SHA256SUMS` and `manifest.json` with installation ID, versions, migration checksums and file hashes.
- [x] Local `restore.sh` verifies checksums, restores DB/files, revokes restored sessions and restores baseline data (verified 2026-12-05).

## Remaining work

### 1. Off-site encrypted backup
**Implemented locally 2026-12-19:** `deploy/scripts/offsite-backup.sh` (run/upload/flush/status/restore) and `bash scripts/verify-offsite-backup.sh` (20/20 checks); see [Deployment evidence](DEPLOYMENT.md#off-site-encrypted-backup-exercise--2026-12-19).

- [x] Encrypt backup archives with a key kept outside the repository and backup folders.
- [x] Copy encrypted archives to a separate off-site location (mounted off-site directory or optional rclone remote).
- [x] Queue encrypted backups when the off-site destination is unreachable and upload them on the next run.
- [x] Report the age of the latest off-site copy and pending queue; fail/alert when missing, stale or disk space is low.
- [x] Provide a restore helper that decrypts, extracts and verifies checksums before `restore.sh`.
- [ ] Run a live off-site backup with the lab's real destination, key custody and schedule; record evidence in `DEPLOYMENT.md`.

### 2. Upgrade and migration checks
**Implemented and verified locally 2026-12-22:** `npm run verify:migrations` (95/95 checks) using disposable local databases; see [Deployment evidence](DEPLOYMENT.md#migration-and-upgrade-exercise--2026-12-22).

- [x] Fresh install of all migrations on an empty database (with and without seed data).
- [x] Stepwise upgrade from each earlier version using synthetic historical data (v0.1, v0.2, v0.3, v0.4, v0.5 → current; migration re-run is idempotent).
- [x] Confirm catalog/patient/lab edits leave approved results, issued invoices and released report files intact.
- [x] Rehearse an interrupted upgrade and document the tested recovery path (failed migration rolls back all DDL and data; rerun succeeds after removing the conflict). Record the operational recovery procedure in [Deployment](DEPLOYMENT.md#updates) before live upgrades; image rollback does not undo schema changes.

### 3. VPS deployment and migration
- [ ] Verify two independent installations on one shared VPS stay isolated (compose project, network, volumes, credentials, backups).
- [ ] Validate HTTPS/Caddy routing and private database ports on a real VPS.
- [ ] Rehearse local-to-VPS cutover with exactly one writable source at a time and record cutover time.

### 4. Restore and disconnected-operation drills
**Local rehearsals done 2026-12-22:** fresh-stack restore from an encrypted off-site archive (recovery 8 s) and disconnected-operation simulation; see [Deployment evidence](DEPLOYMENT.md#restore-from-encrypted-off-site-archive-onto-a-fresh-isolated-stack--2026-12-22) and [disconnected-operation drill](DEPLOYMENT.md#disconnected-operation-drill--2026-12-22).

- [ ] Restore DB and files from an off-site copy onto a fresh isolated server; verify counts, balances, numbering counters, permissions, report versions and file hashes; record recovery time. **Local rehearsal passed; still open for a real separate server/VPS and the real off-site destination.**
- [x] Demonstrate core local workflow with internet disconnected (including queued off-site transfer and visible backup age). Verified locally on an isolated app network with no internet route: 20/20 workflow checks from patient registration through payment, queued encrypted backup during outage, status showing backup age and pending queue, and flush on reconnect. **Simulated at Docker network level; host internet remained up.**
- [ ] Validate report/receipt printers and expected workload performance.

### 5. Staff validation and pilot policies
- [ ] Complete the end-to-end workflow with lab staff: registration → sample → results → approval → report → invoice → payment.
- [ ] Admin confirms final clinical, release and payment policies in Settings (version-checked and audited).
- [ ] Settle the open pilot-lab details in [Requirements](REQUIREMENTS.md#details-to-settle-with-the-pilot-lab): catalog/ranges, reviewer rules, report/receipt format, unpaid-report policy, server/device/printer inventory, backup frequency/retention/RPO/RTO, and data correction/export/retention responsibilities.
- [ ] Record all acceptance evidence in [MVP checklist](MVP-CHECKLIST.md) and [Deployment evidence](DEPLOYMENT.md#pilot-release-evidence).
