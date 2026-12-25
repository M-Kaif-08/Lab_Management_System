# Laboratory Management System

One software product for independent diagnostic laboratories. Each customer gets a separate installation, hosted inside their lab or on a VPS, using the same codebase.

**Project status:** v0.1–v0.5 are implemented and verified (foundation, registration/ordering, results/reports, billing, administration). v1.0 pilot readiness is in progress: local Docker deployment, backups/restore, encrypted off-site tooling, migration checks and local restore/disconnected-operation drills are verified; real VPS/off-site setup, printers/workload, staff workflow validation and final policy confirmation remain open.

## Documentation

| Document | Purpose |
| --- | --- |
| [Requirements](docs/REQUIREMENTS.md) | Product scope, roles, permissions, workflow and open pilot decisions |
| [Architecture](docs/ARCHITECTURE.md) | Application structure, boundaries and deployments |
| [Database schema](docs/DATABASE-SCHEMA.md) | Current tables, key rules and integrity boundaries |
| [Deployment and recovery](docs/DEPLOYMENT.md) | Install, backup/restore, updates, cutover and evidence |
| [Configuration](docs/CONFIGURATION.md) | Which `.env` file to edit, variables and secret handling |
| [v1.0 checklist](docs/V1-CHECKLIST.md) | Progress, done items, remaining work and policy decisions |

Older design documents are kept for reference in [`docs/archive/`](docs/archive/README.md).

**Next step:** complete the open [v1.0 checklist](docs/V1-CHECKLIST.md) items: real VPS/off-site setup, fresh-server restore, printer/workload checks, staff workflow validation and final policy confirmation. Acceptance evidence is recorded in [Deployment](docs/DEPLOYMENT.md#pilot-release-evidence).
