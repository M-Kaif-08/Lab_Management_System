# Application architecture

**Updated:** 2026-12-25
**Status:** Implemented for v0.1–v0.5.

## Deployment model

Maintain one codebase and one versioned application release. Each customer gets an independent installation: either a local lab server or a VPS.

An installation has one PostgreSQL database, its own credentials, persistent files, storage and lab settings.

Multiple clients may share a VPS with separate Docker Compose projects, databases, volumes and private networks. A reverse proxy routes each approved hostname to the matching installation. Each backend connects only to its own database; browser input never selects a database.

## Stack and source layout

| Component | Choice and responsibility |
| --- | --- |
| Web | React + TypeScript (Vite); browser UI and bundled local assets |
| API | Node.js + Express + TypeScript; authentication, authorization and business rules |
| Database | PostgreSQL; durable records, constraints and transactions |
| Proxy | Nginx / Caddy; HTTPS and same-origin frontend/API routing |
| Packaging | Docker and Compose; repeatable installation services |

Source directories:

- `apps/web` — frontend.
- `apps/api` — API and application services.
- `packages/db` — migrations, database access and synthetic seeds.
- `packages/contracts` — validated request/response schemas and shared types.
- `deploy` — Compose files, proxy configuration, backup/restore/update scripts.
- `docs` — current documentation; `docs/archive` keeps older design notes.

## Request and storage boundaries

The browser connects through the proxy. The proxy serves the frontend and forwards `/api` to Express. The API authenticates the staff member, checks permission, validates input and uses its installation database. File and report downloads also pass authorization checks.

Keep one bounded database pool per API instance. Runtime credentials cannot create databases, migrate schemas or alter audit history. Migrations and recovery use separate maintenance access. Do not publish PostgreSQL to the public internet.

Persist database data and uploaded/generated files outside disposable containers. Version schemas, report artifacts and application releases. Keep clinical and financial history intact when settings change.

## Local and online behavior

Core local operations use the lab network and continue during internet loss while local power, server and networking work. Local setup and account recovery do not need email delivery. Optional external services may fail without blocking unrelated local work.

VPS use needs an internet connection. Backup mobile internet covers connection loss, not a VPS outage. VPS installations on one host share its availability and resources.

Use one writable installation per customer. Backups support recovery. Moving between locations uses a controlled cutover; see [Deployment](DEPLOYMENT.md#moving-between-local-and-vps-hosting).

## Configuration and upgrades

Configure public origin, database credentials, file paths, timezone, currency, session settings and backup destinations per installation. Keep secrets out of images, client bundles and Git. Validate configuration at startup and fail with safe diagnostics when invalid.

All clients receive the same code and database migration sequence. Branding and permitted workflow differences come from settings. Apply updates separately to each installation and record its installed version.

The [database overview](DATABASE-SCHEMA.md) covers the current schema; the [v1.0 checklist](V1-CHECKLIST.md) tracks progress.
