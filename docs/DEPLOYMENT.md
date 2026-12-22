# Deployment and recovery plan

**Updated:** 2026-12-19

**Status:** Local Docker installation, backup/restore and encrypted off-site backup tooling are implemented and verified locally. Real off-site destination/key custody, VPS isolation and staff-confirmed workflow evidence remain open.

## Hosting options

| | Local lab server | VPS |
| --- | --- | --- |
| Application and database | Inside the lab | On the VPS |
| Staff access | Local network through browsers | Internet through browsers |
| Internet outage | Core local work continues if server/network/power remain available | Switch to backup internet; otherwise access stops |
| Main availability dependency | Local hardware, power and networking | VPS and internet |
| Backup destination | Encrypted storage outside the local server, including off-site/cloud copies | Encrypted storage outside the VPS |

Use the same release with different configuration. Bundle frontend assets and resources needed for local operation. Browser printing uses the staff device's configured printer; validate actual report/receipt printers during the pilot.

## Installation checklist

- Assign one Compose project, private application/database network, credential set and persistent volume set per customer.
- Configure the public origin, database, storage and lab settings; keep secrets outside Git and application images.
- Configure HTTPS. Local installations need a hostname/certificate trust procedure for staff devices; do not require staff to ignore certificate warnings.
- Route each VPS hostname to its intended deployment. Keep database ports private and restrict administration access.
- Run versioned migrations and secure initial administrator setup.
- Configure restart policies, readiness checks, disk/backup monitoring and resource limits.
- Verify access, reports, printing and backup restoration with synthetic records.
- For local service, document startup after reboot, UPS coverage and recovery from hardware failure.

Server operating system, sizing, certificate approach and detailed commands remain implementation/client setup decisions. Docker packages services; it does not supply backups or automatic failover.

## Local Docker installation (pilot)

Prerequisites: Docker Engine or Docker Desktop with Compose v2, plus Git Bash on Windows for the shell scripts. For the `.env` files and variable groups, see [Configuration](CONFIGURATION.md).

```bash
cd deploy
cp env/.env.local.example .env
# Edit .env: HOST_PORT, DB_PASSWORD, JWT_SECRET, LAB_NAME, TIMEZONE, CURRENCY.
docker compose build
docker compose up -d
docker compose ps
```

On first start the API creates the schema automatically. Seeding is only for a demo/training installation, never for live patient data:

```bash
docker compose exec api node packages/db/dist/seeds/run.js
```

Open `http://localhost:8080` (or the configured `HOST_PORT`). The web container proxies `/api/*` to the API, so the browser uses same-origin requests without a separate API hostname.

Verify the running services:

```bash
docker compose ps
docker compose exec api wget -qO- http://localhost:5000/health
curl -I http://localhost:8080/
```

For a VPS, use the Caddy override so TLS and `/api/*` routing are handled centrally:

```bash
cd deploy
cp env/.env.vps.example .env
# Set DOMAIN, DB_PASSWORD, JWT_SECRET and lab identity.
docker compose -f docker-compose.yml -f docker-compose.override.vps.yml up -d --build
```

## Backup and restore commands

### Encrypted off-site backups

`deploy/scripts/offsite-backup.sh` encrypts each local backup with GPG symmetric AES-256 using a passphrase key file held outside the repository and backup directories. Configure it in `deploy/.env` (see `deploy/env/*.example`):

```bash
# Generate the key once on an operator machine; keep a separate copy for recovery.
openssl rand -base64 48 > /secure/path/lab-backup.key

# deploy/.env
BACKUP_ENCRYPTION_KEY_FILE=/secure/path/lab-backup.key
OFFSITE_BACKUP_DIR=/mnt/lab-offsite-backups   # mounted USB/network/off-site directory
# or, instead of a mounted directory:
OFFSITE_RCLONE_REMOTE=b2:lab-backups/site1
OFFSITE_MAX_AGE_HOURS=24
BACKUP_MIN_FREE_MB=500
```

Commands (run from any directory using Git Bash on Windows; `gpg` is required):

```bash
# Create a local backup, encrypt it and upload it off-site
bash deploy/scripts/offsite-backup.sh run

# Encrypt and upload an existing local backup directory
bash deploy/scripts/offsite-backup.sh upload deploy/backups/<timestamp>

# Retry queued uploads after the destination becomes reachable again
bash deploy/scripts/offsite-backup.sh flush

# Check the latest off-site copy age and pending queue (non-zero exit when missing/stale/pending)
bash deploy/scripts/offsite-backup.sh status

# Decrypt, extract and verify an off-site archive before restore.sh
bash deploy/scripts/offsite-backup.sh restore <archive>.tar.gz.gpg /tmp/restored-backup
```

Behavior:

- Before encrypting, the script verifies the local backup checksums and requires at least `BACKUP_MIN_FREE_MB` free space.
- If the off-site destination is unavailable (for example internet outage or unmounted drive), the local backup is kept, the encrypted archive stays in `deploy/backups/offsite-queue/`, the command exits non-zero, and `flush`/the next `run` uploads the queue in order.
- Successful uploads update `deploy/backups/offsite-state.env`; `status` reports the last upload time, destination and age, and fails when the queue is non-empty or the copy is older than `OFFSITE_MAX_AGE_HOURS`.
- Off-site copies are copied atomically and re-hashed before replacing the target file; `rclone copyto` is used when `OFFSITE_RCLONE_REMOTE` is configured.
- Schedule `offsite-backup.sh run` (for example daily via cron/Task Scheduler) and alert on non-zero exit from it and from `status`. Agree frequency, retention and RPO/RTO with the pilot lab; retention pruning is intentionally left for that decision.
- Keep the key file and a recovery copy separate from the backups; without it off-site archives cannot be restored.

Automated checks: `bash scripts/verify-offsite-backup.sh` (20 checks covering missing key, encryption, offline queue/flush, stale status, low disk space, corrupt local backup, tampered archive and restore round-trip).

Run the local backup/restore scripts from any directory using Git Bash on Windows (they preserve container paths):

```bash
bash deploy/scripts/backup.sh
```

The script refuses to run unless the `db` and `api` services are up. It writes `db.dump`, `storage.tar.gz`, `SHA256SUMS` and `manifest.json` under `deploy/backups/<UTC timestamp>/`. The manifest records the installation identifier, application version, schema version, every migration/schema source checksum, backup time and each referenced file's SHA-256 and size.

Restore is destructive and intended for an isolated installation while staff are signed out:

```bash
bash deploy/scripts/restore.sh deploy/backups/<timestamp> --yes
```

Restore verifies `SHA256SUMS` before stopping anything, recreates the database, restores stored files, increments every staff `token_version` so restored sessions cannot be reused, then starts the API and web containers. See [Pilot release evidence](#pilot-release-evidence) for the verification performed during the v1.0 gate.

Updates use `bash deploy/scripts/update.sh`; it pulls `main`, rebuilds the stack and keeps the Caddy override when `INSTALLATION_MODE=vps`. Always take a backup first.

## Backups and restoration

Back up the database, uploaded/generated files and required configuration using a consistent procedure. Encrypt off-site copies, protect keys separately and ensure authorized recovery operators can obtain them after server loss.

Choose backup frequency, retention, acceptable data loss and recovery time with the lab. Alert on failures and insufficient disk capacity. During internet loss, keep local backup jobs running where possible, queue off-site transfer and visibly report the age of the latest off-site copy.

Restore regularly onto a fresh isolated installation. Verify staff access, patient/order counts, reports, payments and file integrity. Revoke restored sessions and account tokens before reopening access. Record elapsed recovery time and the recovered backup timestamp. The [v1.0 database gate](database/V0.5-V1.0.md#v10-database-and-operational-gate) defines the backup manifest and cumulative upgrade checks. A backup on the same disk or an untested backup does not satisfy off-site recovery acceptance.

## Updates

Record installed application/schema versions. Test a release with representative synthetic data, take a recoverable backup and perform migrations during an appropriate maintenance window. Verify readiness and workflow smoke checks before restoring staff access.

A container image rollback may be incompatible with a changed database. Document a tested recovery path for each risky migration; do not assume reverting the image reverses the data schema.

## Moving between local and VPS hosting

1. Prepare the target with compatible application/database versions and configuration.
2. Restore a test copy of database and files; validate it privately with outbound integrations disabled.
3. Schedule cutover and stop new writes/jobs on the source.
4. Transfer the final consistent data/files and verify the target.
5. Direct staff to the new address and keep the source stopped or read-only.
6. Validate access, printing and backups; record the active installation and cutover time.

Only one location accepts writes. If the target has accepted new data, returning to the old source requires moving those changes back through a controlled recovery process. Never simply reopen a stale writable copy.

## Pilot release evidence

Demonstrate local operation without internet, deployment isolation on a shared VPS, a complete restore, an update recovery exercise and a local-to-VPS cutover. Staff must validate the lab workflow and recovery expectations before live use.

### Local Docker restore exercise — 2026-12-05

Environment: Docker Engine 29.9.3, Compose v5.7.1, `deploy-api:latest` (305 MB), `deploy-web:latest` (103 MB) and `postgres:16-alpine`, with fresh named volumes and `HOST_PORT=8080`.

Steps and results:

1. Built images with `docker compose build`, started the stack with `docker compose up -d`, and confirmed `lab_postgres` healthy, the API reported successful automatic migrations, `/health` returned `ok`, and `http://localhost:8080/` returned `200`.
2. Seeded the disposable demo installation with `docker compose exec api node packages/db/dist/seeds/run.js`.
3. Created a synthetic patient (`MRN-202612-0001`), order (`ORD-202612-0001`), invoice (`INV-00000001`, total `600.00`) and cash payment (`250.00`), leaving `350.00` outstanding. Added `/app/storage/evidence/restore-check.txt` with SHA-256 `e7e713538e0be786027addb7dbc35e41bd9b403a441f30cfff182ddd68b8cbf7`.
4. Ran `bash deploy/scripts/backup.sh`. It produced `deploy/backups/20261205T100657Z/` containing `db.dump` (106,483 bytes), `storage.tar.gz` (170 bytes), `SHA256SUMS` and `manifest.json`. The manifest recorded installation ID `7715758722801725474`, application version `0.1.0`, schema `v0.5`, backup time, 12 migration/schema file checksums and per-file SHA-256/size. `sha256sum -c SHA256SUMS` passed.
5. Mutated the live installation after the backup: added a second `50.00` payment (outstanding became `300.00`), renamed the patient to `MUTATED AFTER BACKUP`, changed the stored file hash to `67f16b...`, and added `mutated.txt`.
6. Ran `bash deploy/scripts/restore.sh deploy/backups/20261205T100657Z --yes`. It verified checksums before stopping services, recreated the database, restored storage, incremented every staff `token_version`, and restarted the API/web containers in **11.1 seconds**.
7. Post-restore checks all passed:
   - The pre-restore admin token returned `401`; a fresh login succeeded.
   - Patient name, patient/order/invoice/payment counts, invoice total `600.00`, net paid `250.00`, outstanding `350.00`, numbering counters, 28 role permissions and report-version count matched the baseline.
   - `mutated.txt` was gone and `restore-check.txt` returned to the original hash `e7e7135...`.
   - All five staff `token_version` values increased from `1` to `2`.

This proves local deployment, manifest generation, checksum validation, database/storage rollback and session invalidation. Not yet evidenced here: a stepwise upgrade recovery, VPS isolation/cutover, disconnected operation and the staff-confirmed end-to-end workflow.

### Migration and upgrade exercise — 2026-12-22

Automated check: `npm run verify:migrations` (`scripts/verify-migrations.mjs`) against disposable local PostgreSQL 19 databases created and dropped by the script. **95/95 checks passed**:

- Fresh install of the current migration on an empty database, followed by seeding (default admin created, administrator role covers all seeded permissions, all four financial grants present, policy row stays a singleton, demo catalog created) and an idempotent migration re-run.
- Stepwise upgrade from the actual historical migration code at v0.1 (`86a132f`), v0.2 (`e56c2bd`), v0.3 (`cae7a00`), v0.4 (`7fdeac4`) and v0.5 (`82e5e5b`) with synthetic historical patient, catalog, order, sample, approved result, released report/file, invoice, payment and receipt rows. Each upgrade preserved all historical rows and snapshots, produced 37 tables, 30 required columns, 22 named indexes and 35 expected foreign keys, created the default unconfirmed policy row, granted the administrator every permission and all four financial grants, and stayed unchanged when the migration was re-run.
- Catalog, patient and lab edits did not alter approved result values, report content snapshots, invoice snapshots or stored-file hashes.
- Database constraints rejected duplicate usernames, released report versions without a file, result values with two value types, invoice total mismatches and two in-progress result sets for one order item.
- Interrupted upgrade rehearsal on a v0.4 database: a conflicting `lab_settings` table made the migration fail mid-transaction; every earlier DDL change (including `staff_members.token_version`) and all historical data rolled back intact. After removing the conflict, the migration succeeded and all historical data remained intact.

Operational recovery note: the migration runs in a single transaction, so a failed upgrade leaves the previous schema and data unchanged; fix the reported cause, restore from a verified backup if needed, then rerun the migration. Never assume reverting the application image reverses schema changes. Runtime credential restrictions described in the v0.1 design are not part of the current implementation; schema verification tracks the implemented table names (`staff_members`, `audit_logs`) rather than the early planning names in `docs/database/V0.1.md`.

### Off-site encrypted backup exercise — 2026-12-19

Local tooling verification (a disposable key, local backup root and local directory standing in for off-site storage):

1. `bash scripts/verify-offsite-backup.sh` passed **20/20 checks**: missing key rejected, unreachable destination queues an encrypted archive and keeps the local backup, ciphertext contains no plaintext sentinel, `status` fails while pending/stale, `flush` uploads queued archives, restore round-trip matches original file bytes, tampered archive is rejected without partial files, low disk space and corrupt local backups are rejected before queuing.
2. Live drill against the running local Docker stack with `bash deploy/scripts/offsite-backup.sh run`: created a backup (`20261219T070854Z`), verified local checksums, encrypted it to `lab-backup-20261219T070854Z.tar.gz.gpg` and uploaded it to the off-site target; `status` reported age `0.00` hours and `0` pending; `restore` decrypted, extracted and verified `SHA256SUMS` (`db.dump: OK`, `storage.tar.gz: OK`).

Still required for the lab: configure the real off-site destination, key custody/recovery copy, schedule, alerting and retention targets, then run and record a real off-site restore drill.

### Restore from encrypted off-site archive onto a fresh isolated stack — 2026-12-22

Local rehearsal using disposable key, backup root and off-site directory (standing in for off-site storage), the running local `lab_*` stack on port 8080 as the source, and a separate Docker Compose project `fresh-deploy` on port 8082 with its own network, PostgreSQL volume and storage volume and the same images (`deploy-api:latest`, `deploy-web:latest`, `postgres:16-alpine`).

Steps and results:

1. Encrypted and uploaded a fresh backup with `deploy/scripts/offsite-backup.sh run`: backup `20261222T091059Z`, archive `lab-backup-20261222T091059Z.tar.gz.gpg` (35,420 bytes). Manifest recorded installation ID `7715758722801725474`, application version `0.1.0` and schema `v0.5`.
2. `offsite-backup.sh restore <archive> <dest>` decrypted, extracted and verified the archive (`sha256sum -c SHA256SUMS`: `db.dump: OK`, `storage.tar.gz: OK`).
3. Started the fresh isolated stack, confirmed it was empty (login returned `401`), then ran `restore.sh <decrypted> --yes` from the fresh deployment directory. Restore verified checksums, stopped services, recreated the database, restored database and storage, incremented restored `token_version` values and restarted services in **8 seconds**.
4. Baseline comparisons (source → restored), all identical:
   - Counts: `3` patients, `3` orders, `2` invoices, `3` payments, `1` report version, `5` staff, `16` permissions, `34` role permissions, `4` staff permissions.
   - Balances: `2200.00` invoiced, `1850.00` paid, `350.00` outstanding.
   - Numbering counters: `invoice:all:2`, `order:202612:3`, `receipt:all:3`, `sample_barcode:202612:4`.
   - Stored files: both SHA-256 hashes matched (`e6a04205...` released report PDF, `e7e71353...` restore-check file).
5. Session and access checks on the restored stack:
   - A source session token captured before restore returned `401`; all five staff `token_version` values moved from `2` to `3`.
   - Fresh admin login and `/auth/me` returned `200` with `16` permissions.
   - `GET /api/v1/patients` returned `200` with `3` patients; `GET /api/v1/reports/orders` returned `200` with `3` orders; downloading the released report file returned `200` with a SHA-256 matching `stored_files.sha256`.
6. The disposable stack, volumes, decrypted copy and temporary credentials were removed afterwards; the source stack was not modified.

Limitations: the target was a fresh isolated Compose project on the same host, the off-site destination was a local directory, and images were pre-built locally. This is not evidence for real VPS isolation/cutover or a real remote off-site destination; those remain open in the [v1.0 checklist](V1-CHECKLIST.md).

### Disconnected-operation drill — 2026-12-22

Local simulation on a disposable Docker Compose project `offline-drill` (port 8083, separate volumes and network) using the same images (`deploy-api:latest`, `deploy-web:latest`, `postgres:16-alpine`). The database, API and web containers were attached only to an internal Docker network with no external route; a thin reverse-proxy container exposed the UI to the test host on port 8083. Host internet remained up and the proxy control container could reach `https://example.com` (`200`), while the application network could not.

Steps and results:

1. Seeded a fresh disposable installation (`admin`, `reception`, `tech`, `reviewer`, `cashier` accounts and demo catalog).
2. Network isolation confirmed: `fetch('https://example.com')` from the API container failed with `TimeoutError`, and `wget` from the web container failed (`API_INTERNET_BLOCKED`, `WEB_INTERNET_BLOCKED`); the control request from the proxy container returned `200` (`EDGE_CONTROL_INTERNET_REACHED`).
3. Core local workflow ran through the locally exposed edge while the application network had no internet access — **20/20 checks passed**:
   - UI served locally (`200`); all five role accounts signed in.
   - Receptionist registered patient `MRN-202612-0001` and booked order `ORD-202612-0001` for `CBC`, creating pending sample `SMP-1-202612-0001`.
   - Technician collected, received and processed the sample, entered all 3 CBC parameters as a draft, and submitted for review.
   - Reviewer approved the result set and released report v1; the released PDF downloaded locally (`4,332` bytes, starts with `%PDF`).
   - Cashier issued invoice `INV-00000001` (`1200.00`), recorded cash payment `1200.00` with receipt `RCT-00000001`; the invoice settled (`outstanding=0.00`, `netPaid=1200.00`, `paymentState=paid`); the receipt PDF downloaded locally (`3,998` bytes, starts with `%PDF`).
   - Admin dashboard returned `200`.
4. Online phase: `offsite-backup.sh run` created backup `20261222T094757Z` and uploaded `lab-backup-20261222T094757Z.tar.gz.gpg`; `status` exited `0` with age `0.00` hours and `0` pending.
5. Outage phase: the off-site directory was detached (simulating an unmounted network/USB share or unreachable destination). `offsite-backup.sh run` created local backup `20261222T094811Z`, kept it, failed the upload (exit `1`), and queued the encrypted archive `lab-backup-20261222T094811Z.tar.gz.gpg` (`29,302` bytes; first bytes `8c 0d 04 09 03` OpenPGP, not plaintext). Both local backups passed `sha256sum -c SHA256SUMS`.
6. Local workflow continued during the outage: a second full workflow run passed **20/20 checks** (patient `MRN-202612-0002`, order `ORD-202612-0002`, invoice `INV-00000002`, receipt `RCT-00000002`).
7. `offsite-backup.sh status` while disconnected exited `1` and visibly reported: latest off-site backup timestamp `2026-12-22T09:48:07Z`, pending uploads `1`, and `Off-site backup age: 0.00 hours (limit 24 hours)`.
8. After reattaching the off-site directory, `offsite-backup.sh flush` uploaded the queued archive; the queue became empty, both archives were off-site, and `status` exited `0` with `0` pending and age reported. `offsite-backup.sh restore` decrypted and verified the flushed archive (`db.dump: OK`, `storage.tar.gz: OK`).
9. The disposable stack, volumes, key, backups and decrypted copy were removed afterwards; the running `lab_*` stack was not modified.

Limitations: this is a network-level simulation of WAN loss on the same host (host internet and the thin edge proxy remained connected); it does not cover physical power/network hardware loss, printer availability or workload performance, which remain open in the [v1.0 checklist](V1-CHECKLIST.md).
