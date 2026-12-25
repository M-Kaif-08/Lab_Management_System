# Configuration files

**Updated:** 2026-12-25

The project uses four `.env`-style files. Two are real configuration; two are templates. Real configuration contains passwords and secrets, is ignored by Git, and must never be committed or shared.

## Which file is which

| File | Purpose | Edit it? |
| --- | --- | --- |
| `deploy/.env` | **Live Docker configuration.** Read by `docker compose` and the scripts in `deploy/scripts/`. Controls database password, host port, domain, lab identity and off-site backup settings. | Yes — for normal lab/VPS use |
| `.env` (repository root) | **Local development configuration.** Read by the API when it runs directly (`npm run dev`, `npm run verify:v05`) without Docker. | Only when developing |
| `deploy/env/.env.local.example` | Template for a local Docker installation. Placeholders only. | No — copy it, then edit the copy |
| `deploy/env/.env.vps.example` | Template for a VPS installation. Placeholders only. | No — copy it, then edit the copy |

Simple rule: **`.example` is a sample; `.env` is the real setting.** Use `deploy/.env` for Docker, root `.env` for direct development.

## Setup steps

Copy the right template and edit the values. Full start commands are in [Deployment](DEPLOYMENT.md#local-docker-installation-pilot).

```bash
# Local lab server (Docker)
cd deploy
cp env/.env.local.example .env
# Set: HOST_PORT, DB_PASSWORD, JWT_SECRET, LAB_NAME, TIMEZONE, CURRENCY.

# VPS (Docker)
cd deploy
cp env/.env.vps.example .env
# Set: DOMAIN, DB_PASSWORD, JWT_SECRET, LAB_NAME, TIMEZONE, CURRENCY.

# Direct development (no Docker), run from the repository root
# Create .env with: PORT, DATABASE_URL, JWT_SECRET, JWT_EXPIRES_IN,
#                   STORAGE_PATH, NODE_ENV, CORS_ORIGIN
```

## Variable groups

`deploy/.env` (Docker):

| Group | Variables | Notes |
| --- | --- | --- |
| Mode and address | `INSTALLATION_MODE`, `HOST_PORT`, `DOMAIN` | `local` exposes the web port; `vps` uses the Caddy override and TLS |
| Database | `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Compose builds the API `DATABASE_URL` from these |
| App secret | `JWT_SECRET` | Long random value; changing it signs every user out |
| Lab identity | `LAB_NAME`, `TIMEZONE`, `CURRENCY` | Shown in the UI; timezone is used for local-day calculations |
| Off-site backup | `BACKUP_ENCRYPTION_KEY_FILE`, `OFFSITE_BACKUP_DIR` or `OFFSITE_RCLONE_REMOTE`, `OFFSITE_MAX_AGE_HOURS`, `BACKUP_MIN_FREE_MB` | See [Encrypted off-site backups](DEPLOYMENT.md#encrypted-off-site-backups) |

Root `.env` (development):

| Variable | Purpose |
| --- | --- |
| `PORT` | API port |
| `DATABASE_URL` | Full PostgreSQL connection string |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Session token signing and lifetime |
| `STORAGE_PATH` | Where uploaded/generated files are written |
| `NODE_ENV` | `development` locally; never `production` for verification runs |
| `CORS_ORIGIN` | Allowed browser origin for the API |

## Security rules

- Never commit a real `.env`. `.gitignore` covers `.env`, `.env.*.local` and `deploy/.env`.
- Never put real passwords in `.example` files.
- Keep the off-site backup key (`BACKUP_ENCRYPTION_KEY_FILE`) outside the repository and all backup folders. Keep a separate recovery copy; without it encrypted backups cannot be restored.
- If a secret leaks, rotate it immediately, update the matching `.env` and restart the services.

## Common mistakes

- **Editing an `.example` file:** services do not read it. Copy it to `.env` first.
- **Cloning without creating `.env`:** API or Compose validation fails. Create the file from the template.
- **Changing `DB_PASSWORD` after the volume exists:** PostgreSQL keeps the old password in its volume. Update it in the database too, or recreate the volume on a disposable install. Never recreate a live volume without a verified backup.
- **Using `deploy/.env` for `npm run dev`:** direct development reads root `.env`.
- **Changing `JWT_SECRET` during the day:** all staff sessions become invalid and everyone must sign in again.

## Related documents

- [Deployment](DEPLOYMENT.md): install, backup, updates and recovery.
- [Architecture](ARCHITECTURE.md): application structure and installations.
- [v1.0 checklist](V1-CHECKLIST.md): remaining pilot-readiness work.
