# Product requirements

**Updated:** 2026-12-25
**Status:** v0.1–v0.5 implemented and verified. v1.0 pilot readiness is in progress.

## Product and scope

Build one browser-based lab management application and sell independent installations to multiple clients. Each installation serves one lab and has its own staff, settings, database and files. Hosting is either a local lab server or a VPS. The same application release supports both through configuration.

The MVP covers patient registration, test ordering, sample tracking, result entry and review, report printing, billing, staff administration and recovery.

## Staff roles

| Role | Responsibilities |
| --- | --- |
| Lab administrator | Installation superuser: manage staff, lab settings, catalog and prices; holds every clinical and financial permission |
| Receptionist | Register/search patients, create orders and provide released reports |
| Technician | Record sample handling and enter/submit results |
| Authorized reviewer | Review, reject or approve results and authorize amendments |
| Cashier | Record payments and issue receipts |

Staff may hold multiple roles.

The lab administrator is deliberately a superuser: the role receives every permission, including result review, report release and all four financial grants (discount, adjustment, refund, reversal). So admin access alone can perform clinical approval and cashier actions. For non-admin staff, the self-review policy still blocks entering and approving the same result; the lab administrator may always self-review. Confirm staff qualification and lab policy before pilot use.

Enforce permissions in the backend and deny unassigned operations. The [v1.0 checklist](V1-CHECKLIST.md#policy-decisions) records the policy decision.

## Baseline permissions

Multiple roles combine permissions; everything else is denied. Hiding a screen alone never enforces this matrix.

| Operation | Who is allowed |
| --- | --- |
| Lab, staff, catalog and policy configuration | lab_admin |
| Patient registration/correction and order booking | receptionist or lab_admin |
| Cancellation before result submission | receptionist or lab_admin; reason required |
| Sample processing and result entry | technician |
| Result review and report release/amendment | reviewer or lab_admin; self-review rule applies to non-admin staff, lab_admin may always self-review |
| Released report delivery | receptionist, reviewer or lab_admin; payment policy applies to routine patient delivery |
| Invoice issuance and ordinary payment/receipt | cashier |
| Discount, adjustment, refund, reversal | cashier plus the matching user permission grant, or lab_admin (holds all grants) |
| Grant/revoke financial permissions | lab_admin; audited, sessions invalidated |
| Financial summaries and audit viewer | lab_admin; cashier sees financial summaries only |
| Clinical record reading | only records needed for the user's assigned workflow; never unrestricted access through dashboard endpoints |

## Main workflow

1. Register or find the patient.
2. Select tests, create the order and invoice, and record payment as appropriate.
3. Collect and receive required samples; record rejection/recollection when needed.
4. Enter and submit results.
5. An authorized reviewer approves or returns results for correction.
6. Release and print the approved report; issue receipts and track remaining balances.

Payment timing and whether unpaid invoices block report delivery are lab-policy decisions. The default allows delivery without full payment. Payment state never implies clinical approval.

Panels group tests at the sum of their prices. The MVP uses two-decimal currencies; independent package pricing and currency conversion are outside scope.

## Functional requirements

| ID | Area | Required behavior |
| --- | --- | --- |
| R01 | Lab configuration | Store lab name, logo, contact/address, timezone, currency and report/receipt settings. One lab profile per installation. |
| R02 | Staff and access | Secure initial administrator setup, login/logout, staff creation, password recovery, role assignment and deactivation. Never remove the last active administrator. Invalidate sessions after relevant account changes. Core local access works without internet. |
| R03 | Patients | Register patients with unique identifiers and relevant details; search by ID/name/phone; warn about possible duplicates; show permitted history; audit corrections and preserve referenced records. |
| R04 | Catalog | Configure active tests, panels, parameters, result types, specimen requirements, units, reference ranges and prices. Keep historical definitions and prices; deactivation stops new ordering without changing old orders. |
| R05 | Orders | Create multi-test orders with unique readable numbers, staff/time references and price snapshots. Search by patient, number, date and status. Audit cancellation and reject invalid transitions. |
| R06 | Samples | Track unique sample identifiers, collection, receipt, processing, rejection and recollection with staff and timestamps. Rejection needs a reason; keep links to replacement samples. |
| R07 | Results | Validate numeric/text/choice results against ordered parameter definitions. Show range flags for review. Track draft, submission, rejection, approval and amendments with actor/time/reason. Preserve approved values. |
| R08 | Reports | Generate protected PDFs with lab/patient identity, order number, tests, values, units, ranges, dates, approver and report version. Final release requires approval. Partial release must label unfinished tests. Keep earlier reports and link corrections to prior versions. |
| R09 | Billing | Create invoices from order snapshots; support authorized discounts, full/partial payments, receipts and outstanding balances. Record payment method/time/staff/reference. Use exact decimal calculations and traceable authorized reversals/refunds. |
| R10 | Administration | Staff management, lab settings, permission-aware operational totals, daily collections, outstanding balances and searchable audit history. Totals must reconcile to underlying records. |
| R11 | Audit | Record security events and sensitive changes with actor/action/time/record/outcome. Ordinary users cannot edit history. Keep credentials, raw tokens and unnecessary medical content out of logs. |
| R12 | Recovery | Automate secure backups of data and files outside the primary server, document retention, monitor failures and demonstrate restoration. Support controlled updates and moving between local and VPS hosting. |

## Quality and acceptance requirements

- Protect browser traffic with HTTPS, including local installations using a documented certificate trust process.
- Validate inputs server-side; protect sessions, mutations, files and report downloads. Keep secrets out of source control.
- Preserve clinical and financial history. Commit required audit events with the business change.
- Core local workflows must not depend on a cloud service (registration, results, billing, printing, login).
- Handle unavailable dependencies explicitly; never silently lose committed records.
- Test critical permissions, concurrent numbering/payment actions, clinical transitions, historical snapshots and recovery.
- Provide usable desktop/tablet screens with clear validation, loading, empty and failure states.
- Agree a realistic workload before performance acceptance; target common searches under two seconds under that workload.
- Before live use, demonstrate the complete workflow with synthetic records, restore onto a fresh installation, validate with lab staff and settle retention/access obligations.

## Out of scope (deferred)

Shared multi-lab administration, branch management, automatic local/cloud sync, full browser offline mode, analyzer/barcode hardware integration, patient portal, messaging, subscription billing, payroll and advanced inventory. Sales and renewals are handled outside the app for now.

## To settle with the pilot lab

- Validated test catalog, units, reference ranges and sample rules.
- Reviewer qualifications, approval/self-review rules, amendment and partial-release policy.
- Report/receipt format, discounts/refunds and unpaid-report policy.
- Server OS, staff/device count, printers and expected workload.
- Backup frequency, retention, maximum acceptable data loss and recovery time.
- Data correction, access, export and retention responsibilities.

These are still open. This document does not claim clinical validation or production readiness.
