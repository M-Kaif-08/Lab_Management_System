# Database schema — current (v0.1–v0.5)

**Updated:** 2026-12-25
**Status:** v0.1–v0.5 implemented in versioned, idempotent migrations. v1.0 adds no business tables; it validates upgrades and recovery (see [v1.0 checklist](V1-CHECKLIST.md)).

One installation has one PostgreSQL database. Each version adds to the earlier schema; local and VPS installations use the same structure. Older detailed design files are kept in [`docs/archive/database/`](archive/database/).

## Tables by version

| Version | Tables added |
| --- | --- |
| v0.1 Foundation | `lab_settings`, `users`, `user_roles`, `sessions`, `account_tokens`, `audit_events`, `schema_migrations` |
| v0.2 Patients, orders, samples | `number_counters`, `patients`, `patient_changes`, `specimen_types`, `tests`, `test_parameters`, `parameter_choices`, `reference_ranges`, `panels`, `panel_items`, `orders`, `order_items`, `order_parameters`, `samples`, `sample_items`, `sample_events` |
| v0.3 Results and reports | `stored_files`, `result_sets`, `result_values`, `result_samples`, `review_events`, `reports`, `report_versions`, `report_results`; `lab_settings` logo file reference |
| v0.4 Billing | `user_permissions`, `invoices`, `invoice_items`, `invoice_adjustments`, `payments`, `payment_returns`, `receipts`, `idempotency_records` |
| v0.5 Administration | No new domain tables. Adds policy columns to the single-row `lab_settings`, session invalidation and audit outcome fields; reporting uses queries/views, not copied summary tables. |
| v1.0 Pilot readiness | No new business tables. Only evidence-driven indexes or fixes through versioned migrations if needed. |

Actual names in code: staff table `staff_members`, audit table `audit_logs`, permission table `staff_permissions`. Older design notes may use different working names.

## Main relationships

```mermaid
erDiagram
    patients ||--o{ orders : places
    orders ||--|{ order_items : contains
    tests ||--o{ order_items : snapshots
    order_items ||--|{ order_parameters : defines
    orders ||--o{ samples : collects
    samples ||--o{ sample_items : links
    order_items ||--o{ sample_items : requires
    order_items ||--o{ result_sets : revises
    result_sets ||--o{ result_values : contains
    order_parameters ||--o{ result_values : validates
    result_sets ||--o{ result_samples : uses
    samples ||--o{ result_samples : supplies
    result_sets ||--o| review_events : decides
    orders ||--o| reports : groups
    reports ||--o{ report_versions : versions
    report_versions ||--o{ report_results : includes
    result_sets ||--o{ report_results : publishes
    orders ||--o| invoices : bills
    invoices ||--|{ invoice_items : contains
    invoices ||--o{ invoice_adjustments : adjusts
    invoices ||--o{ payments : receives
    payments ||--o{ payment_returns : returns
```

## Conventions

- All tables use `id uuid` primary key (except `number_counters` with composite key `(kind, period)`).
- All FKs use restrictive delete/update. Required text is trimmed and non-empty; optional text is NULL or trimmed non-empty.
- **Mutable (M)** rows have `created_at`, `updated_at` and `row_version`; updates must match the expected `row_version` and triggers bump it. Identity/creation fields cannot change.
- **Immutable/event (I)** rows have `created_at` only and are append-only at runtime.
- Timestamps are stored in UTC (`timestamptz`), displayed in the lab timezone. Money uses `numeric(14,2)`; clinical numeric values use `numeric(24,8)`. Amounts cross JSON boundaries as decimal strings.
- JSON columns must be objects/arrays (DB CHECK); the API validates their exact fields before writing.
- Secrets never go into clinical snapshots; raw tokens/passwords are stored only as hashes.

## Key rules to preserve

### Access and audit (v0.1)
- Bootstrap runs once in a transaction: settings row, first active administrator with password hash, admin role and audit. No public bootstrap endpoint or default password.
- Account states: invited → active (after password setup) and disabled. Disabled users cannot log in or use setup/reset links.
- Roles combine permissions; multi-role is allowed. The last active administrator cannot be removed or disabled.
- Password, role, status and financial-grant changes increment the auth version and revoke sessions/tokens immediately.
- Audit events are append-only for runtime and never store passwords, raw tokens or unnecessary medical content.

### Patients, catalog, orders, samples (v0.2)
- Order booking locks catalog rows and snapshots test definitions, parameter types/units/choices/ranges and prices in one transaction. Later catalog edits never change old orders.
- Panels expand into individual test items. One test may appear twice as separate items. Panel price is the sum of member prices.
- Patient identity is frozen in `patient_snapshot` at booking. Correction before result submission is audited; corrections after submission use the report amendment workflow.
- Samples move `pending → collected → received → processing → completed`. Collected/received/processing may be `rejected` with a reason. Recollection creates a new pending sample with `replaces_sample_id`; old history is kept.
- Order/item cancellation is allowed only before result submission, with a reason; all history remains.

### Results, review, reports (v0.3)
- Each ordered test has versioned result sets: `draft → submitted → rejected/approved`. Only one draft/submitted revision per item at a time.
- Submitted and approved content is frozen. Rejection needs a reason and creates a new draft revision copied from the rejected one. Corrections create a new revision linked to the previous one.
- Exactly one value type is set per result (numeric, text or choice), matching the ordered parameter. Required parameters must be filled; numeric precision must match the ordered parameter.
- The applied reference range is chosen from the snapshot using patient age/sex at collection time in lab timezone, stored with the value and frozen on submit. No matching range → `not_applicable`, never an invented range.
- Review decision writes result state, review event and audit together. Self-review is checked per policy; non-admin staff cannot approve their own entered result.
- One report per order with versioned `report_versions`. A report version is not released until: content frozen, PDF rendered privately, checksum verified, and result sets/policy rechecked under locks.
- A released version has exactly one ready file of purpose `report`; building/failed versions are never shown as final. Released bytes are never changed. New releases create a new version and link the previous one; amendments need a correction reason.
- Partial release is allowed only when the policy allows and clearly marks unfinished tests.
- Earlier released reports stay downloadable after later amendments.

### Billing and payments (v0.4)
- One invoice per order, issued from frozen order-item prices. Issued lines and base totals are immutable; later changes use debit/credit adjustments.
- Balances are derived, never stored as editable totals:
  - `adjusted_total = total + SUM(debit adjustments) − SUM(credit adjustments)`
  - `net_paid = SUM(payments) − SUM(payment_returns)`
  - `outstanding = max(adjusted_total − net_paid, 0)`
  - `refund_due = max(net_paid − adjusted_total, 0)`
- Payment must not exceed outstanding; refund must not exceed refund_due and the original payment's unreturned amount. A reversal corrects a wrongly recorded payment, is bounded by its unreturned amount and may reopen outstanding debt.
- One receipt per payment or return, created in the same transaction with a frozen content snapshot. Receipt PDF generation failure never duplicates or undoes the recorded payment.
- Every financial mutation locks the invoice before reading balances. Idempotency keys are required for issue, payment, adjustment, refund and reversal; retries replay safely instead of duplicating.
- Financial grants (`discount`, `invoice_adjust`, `refund`, `payment_reverse`) are explicit per-user permissions. Only the lab administrator can grant/revoke them, with audit and session revocation.

### Administration (v0.5)
- `lab_settings` holds explicit policy flags: `allow_self_review` (default false), `allow_partial_reports` (default true), `require_full_payment_for_delivery` (default false), plus `policies_confirmed_at/by`. Policy updates require expected row version, a reason and audit; changes clear confirmation.
- Dashboard and financial summaries use queries/views over source records (local-day half-open ranges in lab timezone). No separately editable summary balances.
- Access respects permissions in every view and export.

## Integrity checks and verification

Critical invariants are enforced at three levels:
- **Database:** types, CHECKs, FKs, uniqueness, immutable-content triggers and state/aggregate checks.
- **Transaction services:** cross-row rules, workflow transitions, matching samples/parameters, authorization recheck under locks, numbering and money calculations.
- **Deployment:** isolated credentials/storage, migrations, encrypted backups, file integrity and one writable installation during cutover.

Lock order (avoid deadlocks): idempotency advisory lock for financial requests → settings row → user rows in UUID order → catalog rows → orders → order items → samples → result/report or invoice/payment rows → numbering counters. Lock IDs in a consistent order within each group and recheck permission/state after locking.

Verification commands and evidence:
- `npm run verify:migrations` — fresh install, stepwise upgrades and interrupted-upgrade rollback (95/95 checks, see [Deployment evidence](DEPLOYMENT.md#migration-and-upgrade-exercise--2026-12-22)).
- `npm run verify:v05` — permissions, dashboard/summary reconciliation, timezone boundaries and policy updates (43/43 checks, see [v1.0 checklist](V1-CHECKLIST.md#v05-verification)).
- Restore and disconnected-operation drills — see [Deployment evidence](DEPLOYMENT.md#pilot-release-evidence).

## Design decisions

- Independent single-lab databases; no multi-tenant registry or subscription tables.
- Numeric, text and choice results only; automatic interpretation is limited to configured range flags.
- Results are approved as a versioned set per ordered test; rejected/amended work creates another revision.
- Reports freeze rendering inputs and bytes. Financial documents freeze prices and receipt snapshots.
- Each order has at most one issued invoice; later amount changes are explicit debit/credit adjustments.
- Partial payments/refunds/reversals stay traceable; balances come from immutable ledger records.
- Two-decimal currencies are the MVP boundary. Clinical reference values and retention periods are decided with the pilot lab.
