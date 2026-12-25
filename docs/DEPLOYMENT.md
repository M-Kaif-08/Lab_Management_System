# Deployment and recovery

**Updated:** 2026-12-25
**Status:** Local Docker install, backup/restore and encrypted off-site backup tooling are implemented and verified locally. Real off-site destination/key custody, VPS isolation and staff-confirmed workflow remain open — see [v1.0 checklist](V1-CHECKLIST.md).

## Hosting options

| | Local lab server | VPS |
| --- | --- | --- |
| App and database | Inside the lab | On the VPS |
| Staff access | Local network via browser | Internet via browser |
| Internet outage | Core local work continues if server/network/power stay up | Use backup internet; otherwise access stops |
| Main dependency | Local hardware, power and network | VPS and internet |
| Backup destination | Encrypted storage outside the local server, including off-site/cloud copies | Encrypted storage outside the VPS |

Use the same release with different configuration. Bundle frontend assets needed for local use. Browser printing uses the staff device's printer; validate real report/receipt printers during the pilot.

## Installation checklist

- One Compose project, private network, credential set and persistent volumes per customer.
- Configure public origin, database, storage and lab settings; keep secrets out of Git and images.
- Configure HTTPS. Local installs need a documented certificate trust procedure; staff must not have to ignore warnings.
- On a VPS, route each hostname to its intended deployment; keep database ports private and restrict admin access.
- Run versioned migrations and secure initial administrator setup.
- Configure restart policies, health checks, disk/backup monitoring and resource limits.
- Verify access, reports, printing and restore with synthetic records.
- For a local server, document startup after reboot, UPS coverage and hardware-failure recovery.

Server OS, sizing, certificate approach and exact commands are decided per installation/client. Docker does not provide backups or automatic failover.

## Local Docker installation (pilot)

Prerequisites: Docker Engine or Docker Desktop with Compose v2, and Git Bash on Windows for shell scripts. For `.env` details see [Configuration](CONFIGURATION.md).

```bash
cd deploy
cp env/.env.local.example .env
# Edit .env: HOST_PORT, DB_PASSWORD, JWT_SECRET, LAB_NAME, TIMEZONE, CURRENCY.
docker compose build
docker compose up -d
docker compose ps
```

On first start the API creates the schema automatically. Seed only for demo/training — never for live patient data:

```bash
docker compose exec api node packages/db/dist/seeds/run.js
```

Open `http://localhost:8080` (or the configured `HOST_PORT`). The web container proxies `/api/*` to the API, so the browser uses same-origin requests.

Verify:

```bash
docker compose ps
docker compose exec api wget -qO- http://localhost:5000/health
curl -I http://localhost:8080/
```

For a VPS, use the Caddy override for TLS and `/api/*` routing:

```bash
cd deploy
cp env/.env.vps.example .env
# Set DOMAIN, DB_PASSWORD, JWT_SECRET and lab identity.
docker compose -f docker-compose.yml -f docker-compose.override.vps.yml up -d --build
```

## Backup and restore commands

Run the backup/restore scripts from any directory using Git Bash on Windows.

```bash
bash deploy/scripts/backup.sh
```

`backup.sh` requires the `db` and `api` services to be up. It writes `db.dump`, `storage.tar.gz`, `SHA256SUMS` and `manifest.json` under `deploy/backups/<UTC timestamp>/`. The manifest records installation ID, app version, schema version, migration/schema checksums, backup time and each referenced file's SHA-256/size.

Restore is destructive. Use it only for an isolated installation with staff signed out:

```bash
bash deploy/scripts/restore.sh deploy/backups/<timestamp> --yes
```

Restore checks `SHA256SUMS` before stopping anything, recreates the database, restores stored files, increments every staff `token_version` (old sessions cannot be reused), then starts the API and web containers.

Updates: `bash deploy/scripts/update.sh` pulls `main`, rebuilds the stack and keeps the Caddy override when `INSTALLATION_MODE=vps`. Take a backup first.

## Encrypted off-site backups

`deploy/scripts/offsite-backup.sh` encrypts each local backup with GPG symmetric AES-256 using a key file kept outside the repository and backup folders. Configure in `deploy/.env` (see `deploy/env/*.example`):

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

Commands (`gpg` is required):

```bash
# Create a local backup, encrypt it and upload off-site
bash deploy/scripts/offsite-backup.sh run

# Encrypt and upload an existing local backup directory
bash deploy/scripts/offsite-backup.sh upload deploy/backups/<timestamp>

# Retry queued uploads after the destination is reachable again
bash deploy/scripts/offsite-backup.sh flush

# Check latest off-site age and pending queue (non-zero exit if missing/stale/pending)
bash deploy/scripts/offsite-backup.sh status

# Decrypt, extract and verify an off-site archive before restore.sh
bash deploy/scripts/offsite-backup.sh restore <archive>.tar.gz.gpg /tmp/restored-backup
```

Behavior:
- Before encrypting, the script verifies local backup checksums and requires at least `BACKUP_MIN_FREE_MB` free space.
- If the destination is unavailable (internet outage, unmounted drive), the local backup is kept, the encrypted archive stays in `deploy/backups/offsite-queue/`, and the command exits non-zero. `flush` or the next `run` uploads the queue in order.
- Successful uploads update `deploy/backups/offsite-state.env`. `status` shows last upload time, destination and age, and fails when the queue is non-empty or the copy is older than `OFFSITE_MAX_AGE_HOURS`.
- Copies are replaced atomically and re-hashed; `rclone copyto` is used when `OFFSITE_RCLONE_REMOTE` is set.
- Schedule `offsite-backup.sh run` (for example daily via cron/Task Scheduler) and alert on non-zero exit from it and from `status`. Agree frequency, retention and RPO/RTO with the pilot lab; automatic pruning is left for that decision.
- Keep the key file and a recovery copy separate from backups; without it archives cannot be restored.

Automated checks: `bash scripts/verify-offsite-backup.sh` (20 checks: missing key, encryption, offline queue/flush, stale status, low disk space, corrupt local backup, tampered archive, restore round-trip).

## Backups and restoration rules

- Back up database, uploaded/generated files and required config consistently. Encrypt off-site copies, keep keys separate, and make sure authorized recovery operators can get the key after server loss.
- Agree frequency, retention, acceptable data loss and recovery time with the lab. Alert on failures and low disk space.
- During internet loss, keep local backups running where possible, queue off-site transfer and show the age of the latest off-site copy.
- Restore regularly onto a fresh isolated installation. Verify staff access, counts, reports, payments and file integrity. Revoke restored sessions/tokens before reopening access. Record recovery time and backup timestamp.
- A backup on the same disk, or an untested backup, is not enough for off-site recovery acceptance.

## Updates

Record installed app/schema versions. Test a release with synthetic data, take a recoverable backup, run migrations in a maintenance window, and smoke-check before restoring staff access.

Never assume rolling back an image undoes schema changes. Migrations run in one transaction: a failed upgrade leaves the previous schema and data unchanged. Fix the reported cause, restore from a verified backup if needed, then rerun the migration. Never edit a migration already applied to a customer installation.

## Moving between local and VPS hosting

1. Prepare the target with compatible app/database versions and config.
2. Restore a test copy of database and files; validate privately with outbound integrations disabled.
3. Schedule cutover and stop new writes/jobs on the source.
4. Transfer final consistent data/files and verify the target.
5. Point staff to the new address; keep the source stopped or read-only.
6. Validate access, printing and backups; record the active installation and cutover time.

Only one location may accept writes. If the target has accepted new data, returning to the old source requires moving those changes back through a controlled recovery. Never reopen a stale writable copy.

## Pilot release evidence

Still to demonstrate before live use: local operation without internet (physical outage), shared-VPS isolation, real fresh-server restore, update recovery, local-to-VPS cutover, printer/workload checks and staff workflow validation. Record evidence here and tick items in [v1.0 checklist](V1-CHECKLIST.md).

### Local Docker restore exercise — 2026-12-05

Environment: Docker Engine 29.9.3, Compose v5.7.1, `deploy-api:latest`, `deploy-web:latest`, `postgres:16-alpine`, fresh named volumes, `HOST_PORT=8080`.

1. `docker compose build` and `up -d`; `lab_postgres` healthy, migrations applied, `/health` returned `ok`, UI returned `200`.
2. Seeded disposable demo data.
3. Created synthetic patient `MRN-202612-0001`, order `ORD-202612-0001`, invoice `INV-00000001` (`600.00`), cash payment `250.00` (outstanding `350.00`); added `/app/storage/evidence/restore-check.txt` (SHA-256 `e7e71353…`).
4. `bash deploy/scripts/backup.sh` produced `deploy/backups/20261205T100657Z/` (`db.dump`, `storage.tar.gz`, `SHA256SUMS`, `manifest.json`; installation ID `7715758722801725474`, app `0.1.0`, schema `v0.5`, 12 migration/schema checksums). `sha256sum -c` passed.
5. Mutated live data after backup: extra `50.00` payment (outstanding `300.00`), renamed patient, changed file hash, added `mutated.txt`.
6. `bash deploy/scripts/restore.sh deploy/backups/20261205T100657Z --yes` verified checksums, restored DB/files, incremented every staff `token_version`, restarted services in **11.1 seconds**.
7. Post-restore checks passed: pre-restore admin token got `401`; fresh login worked; baseline counts, balance (`600.00` invoiced / `250.00` paid / `350.00` outstanding), numbering counters, 28 role permissions and report versions matched; `mutated.txt` gone and original file hash restored; five staff `token_version` values moved `1 → 2`.

Proves local deploy, manifest generation, checksum validation, DB/file rollback and session invalidation.

### Migration and upgrade exercise — 2026-12-22

`npm run verify:migrations` against disposable local PostgreSQL 19 databases — **95/95 checks passed**:

- Fresh install on empty DB, then seeding (default admin, admin role has every seeded permission, all four financial grants, singleton settings row, demo catalog) and an idempotent migration re-run.
- Stepwise upgrade from actual historical migrations at v0.1–v0.5 with synthetic historical patients, catalog, orders, samples, approved results, released report/file, invoices, payments and receipts. Each upgrade kept all historical rows and snapshots (37 tables, 30 required columns, 22 named indexes, 35 FKs), created the default unconfirmed policy row, granted admin every permission and all four financial grants, and stayed unchanged on re-run.
- Catalog/patient/lab edits did not alter approved results, report snapshots, invoice snapshots or stored-file hashes.
- Constraints rejected duplicate usernames, released report versions without a file, results with two value types, invoice total mismatches and two in-progress result sets for one order item.
- Interrupted upgrade on a v0.4 DB: a conflicting `lab_settings` table made the migration fail mid-transaction; all earlier DDL (including `staff_members.token_version`) and historical data rolled back intact. After removing the conflict, the migration succeeded and all historical data stayed intact.

### Off-site encrypted backup exercise — 2026-12-19

Local tooling verification (disposable key, backup root and directory standing in for off-site storage):

1. `bash scripts/verify-offsite-backup.sh` passed **20/20 checks**: missing key rejected, unreachable destination queues an encrypted archive and keeps the local backup, ciphertext has no plaintext sentinel, `status` fails while pending/stale, `flush` uploads queued archives, restore round-trip matches original bytes, tampered archive rejected without partial files, low disk space and corrupt local backups rejected before queuing.
2. Live drill against the running local stack with `offsite-backup.sh run`: backup `20261219T070854Z` encrypted to `lab-backup-20261219T070854Z.tar.gz.gpg` and uploaded; `status` showed age `0.00` hours, `0` pending; `restore` decrypted, extracted and verified checksums (`db.dump: OK`, `storage.tar.gz: OK`).

Still needed: real off-site destination, key custody/recovery copy, schedule, alerting and retention targets, then a real off-site restore drill.

### Restore from encrypted off-site archive onto a fresh isolated stack — 2026-12-22

Local rehearsal with a disposable key, backup root and off-site directory, source `lab_*` stack on port 8080, and a separate Compose project `fresh-deploy` on port 8082 (own network, PostgreSQL volume, storage volume, same images).

1. `offsite-backup.sh run` produced backup `20261222T091059Z`, archive `lab-backup-20261222T091059Z.tar.gz.gpg` (`35,420` bytes). Manifest: installation `7715758722801725474`, app `0.1.0`, schema `v0.5`.
2. `offsite-backup.sh restore <archive> <dest>` decrypted, extracted and verified (`db.dump: OK`, `storage.tar.gz: OK`).
3. Started the empty fresh stack (login returned `401`); ran `restore.sh <decrypted> --yes` from the fresh deployment directory. Recovery took **8 seconds**.
4. Baseline matched (source → restored): counts 3 patients, 3 orders, 2 invoices, 3 payments, 1 report version, 5 staff, 16 permissions, 34 role permissions, 4 staff permissions; balances `2200.00` invoiced / `1850.00` paid / `350.00` outstanding; counters `invoice:all:2`, `order:202612:3`, `receipt:all:3`, `sample_barcode:202612:4`; both stored-file SHA-256 hashes matched.
5. Session/access checks: pre-restore source token got `401`; all five `token_version` values moved `2 → 3`; fresh admin login and `/auth/me` returned `200` with `16` permissions; patients list returned `200` (3 patients), reports list returned `200` (3 orders), released report file downloaded `200` with matching SHA-256.
6. Disposable stack, volumes, decrypted copy and temporary credentials were removed; the source stack was untouched.

Limitation: target was a separate Compose project on the same host, off-site was a local directory, images were pre-built locally. Not evidence for a real VPS/server or real remote off-site destination.

### Disconnected-operation drill — 2026-12-22

Local simulation on a disposable Compose project `offline-drill` (port 8083, separate volumes/network) using the same images. DB, API and web containers were attached only to an internal Docker network with no external route; a thin local proxy exposed the UI to the test host. Host internet stayed up and a proxy control request to `https://example.com` returned `200`, while the app network could not.

1. Seeded a fresh disposable installation (five role accounts + demo catalog).
2. Isolation confirmed: API `fetch('https://example.com')` → `TimeoutError`; web `wget` failed (`API_INTERNET_BLOCKED`, `WEB_INTERNET_BLOCKED`); proxy control reached the internet (`EDGE_CONTROL_INTERNET_REACHED`).
3. Core workflow ran through the local edge with no internet on the app network — **20/20 checks passed**:
   - UI served (`200`); all five accounts signed in.
   - Receptionist registered patient `MRN-202612-0001`, booked order `ORD-202612-0001` (`CBC`), pending sample `SMP-1-202612-0001`.
   - Technician collected/received/processed the sample, entered all 3 CBC parameters as draft and submitted.
   - Reviewer approved results and released report v1; PDF downloaded locally (`4,332` bytes, starts with `%PDF`).
   - Cashier issued invoice `INV-00000001` (`1200.00`), recorded cash payment `1200.00`, receipt `RCT-00000001`; invoice settled (`outstanding=0.00`, `netPaid=1200.00`, `paymentState=paid`); receipt PDF downloaded (`3,998` bytes, `%PDF`).
   - Admin dashboard returned `200`.
4. Online phase: `offsite-backup.sh run` created backup `20261222T094757Z`, uploaded its encrypted archive; `status` exit `0`, age `0.00` hours, `0` pending.
5. Outage phase: off-site directory detached. `offsite-backup.sh run` created local backup `20261222T094811Z`, kept it, upload failed (exit `1`), encrypted archive `lab-backup-20261222T094811Z.tar.gz.gpg` (`29,302` bytes, OpenPGP header `8c 0d 04 09 03`, no plaintext) was queued. Both local backups passed checksum verification.
6. Workflow continued during outage: a second full run passed **20/20 checks** (patient `MRN-202612-0002`, order `ORD-202612-0002`, invoice `INV-00000002`, receipt `RCT-00000002`).
7. `offsite-backup.sh status` during outage exited `1` and showed latest off-site time `2026-12-22T09:48:07Z`, pending uploads `1`, age `0.00 hours (limit 24 hours)`.
8. After reattaching the directory, `offsite-backup.sh flush` uploaded the queued archive; queue empty, both archives off-site, `status` exit `0` (`0` pending). `offsite-backup.sh restore` decrypted and verified the flushed archive (`db.dump: OK`, `storage.tar.gz: OK`).
9. Disposable stack, volumes, key, backups and decrypted copy removed; running `lab_*` stack untouched.

Limitation: network-level WAN-loss simulation on one host; does not cover physical power/network hardware loss, printers or workload performance.
