/**
 * v1.0 database migration and upgrade verification.
 *
 * Run after Node dependencies are installed (uses the local PostgreSQL server):
 *   npm run verify:migrations
 *
 * Each check creates a uniquely named disposable database, never touches the
 * configured application database, and drops the disposable database on exit.
 * Refuses remote database hosts unless VERIFY_MIGRATIONS_ALLOW_REMOTE=1.
 *
 * Covered:
 * - Fresh install of the current cumulative migration and seed data.
 * - Stepwise upgrades from the actual v0.1, v0.2, v0.3, v0.4 and v0.5
 *   migration code (extracted from git history) with synthetic historical data.
 * - Idempotent re-run of the current migration after every upgrade.
 * - Schema shape: tables, key columns, indexes and foreign keys.
 * - Policy row creation, administrator role coverage and financial grants.
 * - Catalog/patient/lab edits leave approved results, invoices and report
 *   snapshots intact.
 * - Constraint rejection for invalid financial, report and result records.
 * - Interrupted upgrade rollback (a failing migration leaves no partial DDL).
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const { Client } = pg;

function loadDotEnv() {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return {};
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^"|"$/g, '');
  }
  return env;
}

const fileEnv = loadDotEnv();
const baseDatabaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
if (!baseDatabaseUrl) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
if ((process.env.NODE_ENV || fileEnv.NODE_ENV) === 'production') {
  console.error('verify:migrations must not run against a production installation');
  process.exit(1);
}

const baseUrl = new URL(baseDatabaseUrl);
const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
if (!process.env.VERIFY_MIGRATIONS_ALLOW_REMOTE && !localHosts.has(baseUrl.hostname)) {
  console.error(`verify:migrations refuses non-local database host: ${baseUrl.hostname}`);
  process.exit(1);
}

const maintenanceUrl = new URL(baseUrl);
maintenanceUrl.pathname = '/postgres';

const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (!existsSync(tsxCli)) {
  console.error('tsx is not installed; run npm install first');
  process.exit(1);
}

const childEnv = { ...process.env };
for (const key of ['ALLOW_SELF_REVIEW', 'ALLOW_PARTIAL_RELEASE', 'REQUIRE_FULL_PAYMENT_FOR_DELIVERY']) {
  delete childEnv[key];
}
childEnv.NODE_ENV = 'test';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

function dbUrlFor(dbName) {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

function runTsx(scriptPath, dbUrl) {
  const result = spawnSync(process.execPath, [tsxCli, '--conditions=development', scriptPath], {
    cwd: root,
    env: { ...childEnv, DATABASE_URL: dbUrl },
    encoding: 'utf8',
    timeout: 120000,
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error,
  };
}

async function withMaintenance(fn) {
  const client = new Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

let dbCounter = 0;
async function createDisposableDb(label) {
  const safeLabel = label.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const name = `lab_mig_verify_${process.pid}_${++dbCounter}_${safeLabel}`.toLowerCase();
  if (!/^lab_mig_verify_[a-z0-9_]+$/.test(name)) {
    throw new Error(`unexpected disposable database name: ${name}`);
  }
  await withMaintenance(async (client) => {
    await client.query(`CREATE DATABASE "${name}"`);
  });
  return name;
}

async function dropDisposableDb(name) {
  if (!/^lab_mig_verify_[a-z0-9_]+$/.test(name)) {
    throw new Error(`refusing to drop unexpected database: ${name}`);
  }
  await withMaintenance(async (client) => {
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name]
    );
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  });
}

async function connectDb(name) {
  const client = new Client({ connectionString: dbUrlFor(name) });
  await client.connect();
  return client;
}

function gitShow(commit, file) {
  const res = spawnSync('git', ['show', `${commit}:${file}`], { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`could not read ${file} at ${commit}: ${res.stderr || res.error}`);
  }
  return res.stdout;
}

function runLegacyMigration(commit, dbUrl) {
  const source = gitShow(commit, 'packages/db/src/migrate.ts');
  const dirName = `.verify-legacy-${commit}-${process.pid}`;
  const dir = path.join(root, 'packages', 'db', 'src', dirName);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(path.join(dir, 'migrate.ts'), source, 'utf8');
    writeFileSync(path.join(dir, 'client.ts'), "export * from '../client.js';\n", 'utf8');
    const scriptPath = path.join('packages', 'db', 'src', dirName, 'migrate.ts');
    return runTsx(scriptPath, dbUrl);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runCurrentMigration(dbUrl) {
  return runTsx(path.join('packages', 'db', 'src', 'migrate.ts'), dbUrl);
}

function runSeed(dbUrl) {
  return runTsx(path.join('packages', 'db', 'src', 'seeds', 'run.ts'), dbUrl);
}

async function hasTable(client, table) {
  const res = await client.query(
    `SELECT to_regclass($1) IS NOT NULL AS present`,
    [`public.${table}`]
  );
  return res.rows[0].present;
}

async function hasColumn(client, table, column) {
  const res = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
     ) AS present`,
    [table, column]
  );
  return res.rows[0].present;
}

async function detectFeatures(client) {
  return {
    hasNumberCounters: await hasTable(client, 'number_counters'),
    hasSampleItems: await hasTable(client, 'sample_items'),
    hasSampleEvents: await hasTable(client, 'sample_events'),
    hasPatientSnapshot: await hasColumn(client, 'orders', 'patient_snapshot'),
    hasParamsSnapshot: await hasColumn(client, 'order_items', 'parameters_snapshot'),
    hasResults: await hasTable(client, 'result_sets'),
    hasStoredFiles: await hasTable(client, 'stored_files'),
    hasFinalBilling: (await hasTable(client, 'invoices')) && (await hasColumn(client, 'invoices', 'total')),
    hasStaffPermissions: await hasTable(client, 'staff_permissions'),
  };
}

async function insertHistoricalFixture(client, features) {
  const admin = (await client.query(
    `INSERT INTO staff_members (username, password_hash, full_name, email, phone, is_active)
     VALUES ('admin', 'hash', 'Legacy Admin', 'admin@test.local', '0300-0000001', TRUE)
     RETURNING id`
  )).rows[0].id;
  const tech = (await client.query(
    `INSERT INTO staff_members (username, password_hash, full_name, email, phone, is_active)
     VALUES ('tech', 'hash', 'Legacy Technician', 'tech@test.local', '0300-0000002', TRUE)
     RETURNING id`
  )).rows[0].id;

  const adminRole = (await client.query(
    `INSERT INTO roles (name, description) VALUES ('lab_administrator', 'Administrator') RETURNING id`
  )).rows[0].id;
  const techRole = (await client.query(
    `INSERT INTO roles (name, description) VALUES ('technician', 'Technician') RETURNING id`
  )).rows[0].id;
  const permissions = ['patient:read', 'result:approve', 'billing:read'];
  for (const code of permissions) {
    await client.query(`INSERT INTO permissions (code, description) VALUES ($1, $1)`, [code]);
  }
  await client.query(`INSERT INTO staff_roles (staff_id, role_id) VALUES ($1, $2)`, [admin, adminRole]);
  await client.query(`INSERT INTO staff_roles (staff_id, role_id) VALUES ($1, $2)`, [tech, techRole]);

  await client.query(
    `INSERT INTO lab_profiles (name, phone, address, city, timezone, currency)
     VALUES ('Legacy Lab', '0300-1111111', '1 Historical Road', 'Karachi', 'Asia/Karachi', 'PKR')`
  );

  const patient = (await client.query(
    `INSERT INTO patients (mrn, full_name, gender, phone)
     VALUES ('MRN-HIST-0001', 'Historical Patient', 'female', '0300-2222222')
     RETURNING id`
  )).rows[0].id;

  const testId = (await client.query(
    `INSERT INTO tests (code, name, department, sample_type, price)
     VALUES ('HIST-CBC', 'Historical Complete Blood Count', 'Hematology', 'blood', 600.00)
     RETURNING id`
  )).rows[0].id;
  const paramId = (await client.query(
    `INSERT INTO test_parameters (test_id, name, unit, result_type, sort_order)
     VALUES ($1, 'Hemoglobin', 'g/dL', 'numeric', 1)
     RETURNING id`,
    [testId]
  )).rows[0].id;
  await client.query(
    `INSERT INTO reference_ranges (parameter_id, gender, normal_low, normal_high, critical_low, critical_high)
     VALUES ($1, 'female', 12.00, 15.50, 7.00, 20.00)`,
    [paramId]
  );

  const orderId = (await client.query(
    `INSERT INTO orders (order_number, patient_id, created_by, status, total_amount, paid_amount)
     VALUES ('ORD-HIST-0001', $1, $2, 'pending_sample', 600.00, 0)
     RETURNING id`,
    [patient, admin]
  )).rows[0].id;

  const orderItemId = (await client.query(
    `INSERT INTO order_items (order_id, test_id, price_at_order, status)
     VALUES ($1, $2, 600.00, 'pending')
     RETURNING id`,
    [orderId, testId]
  )).rows[0].id;

  if (features.hasPatientSnapshot) {
    await client.query(
      `UPDATE orders
       SET patient_snapshot = $1::jsonb
       WHERE id = $2`,
      [JSON.stringify({ mrn: 'MRN-HIST-0001', fullName: 'Historical Patient', phone: '0300-2222222' }), orderId]
    );
  }
  if (features.hasParamsSnapshot) {
    await client.query(
      `UPDATE order_items
       SET test_code = 'HIST-CBC',
           test_name = 'Historical Complete Blood Count',
           sample_type = 'blood',
           parameters_snapshot = $1::jsonb
       WHERE id = $2`,
      [JSON.stringify({
        parameters: [{
          name: 'Hemoglobin',
          unit: 'g/dL',
          resultType: 'numeric',
          ranges: [{ gender: 'female', normalLow: 12, normalHigh: 15.5 }],
        }],
      }), orderItemId]
    );
  }

  if (features.hasNumberCounters) {
    await client.query(
      `INSERT INTO number_counters (kind, period, next_value) VALUES ('patient', 'all', 42)`
    );
  }

  const sampleId = (await client.query(
    `INSERT INTO samples (barcode, order_id, sample_type, status)
     VALUES ('SAMPLE-HIST-0001', $1, 'blood', 'received')
     RETURNING id`,
    [orderId]
  )).rows[0].id;

  if (features.hasSampleItems) {
    await client.query(
      `INSERT INTO sample_items (sample_id, order_item_id) VALUES ($1, $2)`,
      [sampleId, orderItemId]
    );
  }
  if (features.hasSampleEvents) {
    await client.query(
      `INSERT INTO sample_events (sample_id, from_status, to_status, actor_id, occurred_at, reason)
       VALUES ($1, 'pending_collection', 'received', $2, NOW(), 'historical fixture')`,
      [sampleId, admin]
    );
  }

  if (features.hasStoredFiles) {
    const fileId = (await client.query(
      `INSERT INTO stored_files (storage_key, media_type, byte_size, sha256, purpose, status, created_by)
       VALUES ('reports/historical-v1.pdf', 'application/pdf', 1234, $1, 'report', 'ready', $2)
       RETURNING id`,
      ['a'.repeat(64), admin]
    )).rows[0].id;

    const resultSetId = (await client.query(
      `INSERT INTO result_sets (order_item_id, revision, state, entered_by, submitted_at, submitted_by)
       VALUES ($1, 1, 'approved', $2, NOW(), $2)
       RETURNING id`,
      [orderItemId, tech]
    )).rows[0].id;

    await client.query(
      `INSERT INTO result_values
         (result_set_id, order_parameter_id, parameter_name, result_type, numeric_value,
          unit_snapshot, applied_range, range_flag)
       VALUES ($1, $2, 'Hemoglobin', 'numeric', 13.4, 'g/dL', $3::jsonb, 'normal')`,
      [resultSetId, paramId, JSON.stringify({ normalLow: 12, normalHigh: 15.5 })]
    );
    await client.query(
      `INSERT INTO result_samples (result_set_id, sample_id) VALUES ($1, $2)`,
      [resultSetId, sampleId]
    );
    await client.query(
      `INSERT INTO review_events (result_set_id, reviewer_id, decision, reason, decided_at)
       VALUES ($1, $2, 'approve', 'historical approval', NOW())`,
      [resultSetId, admin]
    );

    const reportId = (await client.query(
      `INSERT INTO reports (order_id) VALUES ($1) RETURNING id`,
      [orderId]
    )).rows[0].id;
    const reportVersionId = (await client.query(
      `INSERT INTO report_versions
         (report_id, version, state, content_snapshot, file_id, requested_by, released_by, released_at)
       VALUES ($1, 1, 'released', $2::jsonb, $3, $4, $4, NOW())
       RETURNING id`,
      [reportId, JSON.stringify({ patientName: 'Historical Patient', value: 13.4 }), fileId, admin]
    )).rows[0].id;
    await client.query(
      `INSERT INTO report_results (report_version_id, result_set_id, position)
       VALUES ($1, $2, 0)`,
      [reportVersionId, resultSetId]
    );
  }

  if (features.hasFinalBilling) {
    const invoiceId = (await client.query(
      `INSERT INTO invoices
         (invoice_number, order_id, currency_code, patient_snapshot, lab_snapshot, status,
          issued_by, subtotal, discount_total, total)
       VALUES ('INV-HIST-0001', $1, 'PKR', $2::jsonb, $3::jsonb, 'issued', $4, 600.00, 50.00, 550.00)
       RETURNING id`,
      [
        orderId,
        JSON.stringify({ fullName: 'Historical Patient', mrn: 'MRN-HIST-0001' }),
        JSON.stringify({ name: 'Legacy Lab', city: 'Karachi' }),
        admin,
      ]
    )).rows[0].id;

    await client.query(
      `INSERT INTO invoice_items
         (invoice_id, order_item_id, position, description, quantity, unit_price,
          discount_amount, discount_reason, line_total)
       VALUES ($1, $2, 0, 'Historical Complete Blood Count', 1, 600.00, 50.00, 'Historical discount', 550.00)`,
      [invoiceId, orderItemId]
    );
    const paymentId = (await client.query(
      `INSERT INTO payments (invoice_id, amount, method, received_at, recorded_by)
       VALUES ($1, 250.00, 'cash', NOW(), $2)
       RETURNING id`,
      [invoiceId, admin]
    )).rows[0].id;
    await client.query(
      `INSERT INTO receipts (receipt_number, payment_id, content_snapshot, issued_by)
       VALUES ('REC-HIST-0001', $1, $2::jsonb, $3)`,
      [paymentId, JSON.stringify({ amount: '250.00', method: 'cash' }), admin]
    );
  }
}

async function rows(client, sql) {
  return (await client.query(sql)).rows;
}

async function takeSnapshot(client, features, includeMasters = true) {
  const snap = {};

  if (includeMasters) {
    snap.labProfile = await rows(client, `SELECT name, phone, address, city FROM lab_profiles ORDER BY name`);
    snap.staff = await rows(client, `SELECT username, full_name, is_active FROM staff_members ORDER BY username`);
    snap.patients = await rows(client, `SELECT mrn, full_name, phone FROM patients ORDER BY mrn`);
    snap.tests = await rows(client, `SELECT code, name, price::text, is_active FROM tests ORDER BY code`);
    snap.parameters = await rows(client, `SELECT name, unit, result_type FROM test_parameters ORDER BY name`);
    if (features.hasNumberCounters) {
      snap.counters = await rows(client, `SELECT kind, period, next_value::text FROM number_counters ORDER BY kind, period`);
    }
  }

  snap.orders = features.hasPatientSnapshot
    ? await rows(client, `SELECT order_number, patient_snapshot, total_amount::text, paid_amount::text, status FROM orders ORDER BY order_number`)
    : await rows(client, `SELECT order_number, total_amount::text, paid_amount::text, status FROM orders ORDER BY order_number`);
  snap.orderItems = features.hasParamsSnapshot
    ? await rows(client, `SELECT price_at_order::text, test_code, test_name, sample_type, parameters_snapshot FROM order_items ORDER BY id`)
    : await rows(client, `SELECT price_at_order::text FROM order_items ORDER BY id`);
  snap.samples = await rows(client, `SELECT barcode, sample_type, status FROM samples ORDER BY barcode`);

  if (features.hasStoredFiles) {
    snap.storedFiles = await rows(client, `SELECT storage_key, media_type, byte_size::text, sha256, purpose, status FROM stored_files ORDER BY storage_key`);
    snap.resultSets = await rows(client, `SELECT state, revision, technician_notes FROM result_sets ORDER BY id`);
    snap.resultValues = await rows(client, `SELECT parameter_name, result_type, numeric_value::text, unit_snapshot, applied_range, range_flag FROM result_values ORDER BY id`);
    snap.resultSamples = await rows(client, `SELECT sample_id::text, result_set_id::text FROM result_samples ORDER BY id`);
    snap.reviewEvents = await rows(client, `SELECT decision, reason FROM review_events ORDER BY id`);
    snap.reportVersions = await rows(client, `SELECT version, state, content_snapshot FROM report_versions ORDER BY id`);
    snap.reportResults = await rows(client, `SELECT position FROM report_results ORDER BY id`);
  }

  if (features.hasFinalBilling) {
    snap.invoices = await rows(client, `SELECT invoice_number, currency_code, patient_snapshot, lab_snapshot, status, subtotal::text, discount_total::text, total::text FROM invoices ORDER BY invoice_number`);
    snap.invoiceItems = await rows(client, `SELECT position, description, quantity, unit_price::text, discount_amount::text, discount_reason, line_total::text FROM invoice_items ORDER BY id`);
    snap.payments = await rows(client, `SELECT amount::text, method FROM payments ORDER BY id`);
    snap.receipts = await rows(client, `SELECT receipt_number, content_snapshot FROM receipts ORDER BY receipt_number`);
  }

  return snap;
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const EXPECTED_TABLES = [
  'number_counters', 'lab_profiles', 'staff_members', 'roles', 'permissions',
  'role_permissions', 'staff_roles', 'patients', 'specimen_types', 'tests',
  'test_parameters', 'reference_ranges', 'panels', 'panel_items', 'orders',
  'order_items', 'samples', 'sample_items', 'sample_events', 'stored_files',
  'result_sets', 'result_values', 'result_samples', 'review_events', 'reports',
  'report_versions', 'report_results', 'staff_permissions', 'invoices',
  'invoice_items', 'invoice_adjustments', 'payments', 'payment_returns',
  'receipts', 'idempotency_records', 'lab_settings', 'audit_logs',
];

const EXPECTED_INDEXES = [
  'idx_patients_mrn', 'idx_patients_phone', 'idx_patients_name',
  'idx_stored_files_status_created', 'uq_result_sets_one_in_progress',
  'idx_result_sets_item_state_rev', 'idx_result_values_param',
  'idx_result_samples_sample', 'idx_review_events_reviewer_decided',
  'idx_report_versions_state_ver', 'idx_report_results_set',
  'idx_staff_permissions_staff', 'idx_invoices_issued_at',
  'idx_invoice_adjustments_invoice', 'idx_payments_invoice',
  'idx_payments_received', 'idx_payment_returns_payment',
  'idx_payment_returns_occurred', 'idx_idempotency_resource',
  'idx_audit_logs_created', 'idx_audit_logs_actor_created',
  'idx_audit_logs_action_created',
];

const REQUIRED_COLUMNS = [
  ['lab_profiles', 'logo_file_id'],
  ['staff_members', 'token_version'],
  ['orders', 'patient_snapshot'],
  ['orders', 'cancelled_at'],
  ['orders', 'cancellation_reason'],
  ['order_items', 'panel_id'],
  ['order_items', 'test_code'],
  ['order_items', 'test_name'],
  ['order_items', 'sample_type'],
  ['order_items', 'parameters_snapshot'],
  ['samples', 'received_by'],
  ['samples', 'received_at'],
  ['samples', 'replaces_sample_id'],
  ['samples', 'updated_at'],
  ['audit_logs', 'outcome'],
  ['lab_settings', 'allow_self_review'],
  ['lab_settings', 'allow_partial_reports'],
  ['lab_settings', 'require_full_payment_for_delivery'],
  ['lab_settings', 'policies_confirmed_at'],
  ['lab_settings', 'policies_confirmed_by'],
  ['lab_settings', 'row_version'],
  ['invoices', 'total'],
  ['invoices', 'discount_total'],
  ['invoices', 'patient_snapshot'],
  ['invoices', 'lab_snapshot'],
  ['payments', 'method'],
  ['payments', 'received_at'],
  ['payment_returns', 'kind'],
  ['receipts', 'receipt_number'],
  ['report_versions', 'content_snapshot'],
];

const REQUIRED_FKS = [
  ['staff_roles', 'staff_id', 'staff_members', 'id'],
  ['staff_roles', 'role_id', 'roles', 'id'],
  ['orders', 'patient_id', 'patients', 'id'],
  ['orders', 'created_by', 'staff_members', 'id'],
  ['order_items', 'order_id', 'orders', 'id'],
  ['order_items', 'test_id', 'tests', 'id'],
  ['order_items', 'panel_id', 'panels', 'id'],
  ['samples', 'order_id', 'orders', 'id'],
  ['sample_items', 'sample_id', 'samples', 'id'],
  ['sample_items', 'order_item_id', 'order_items', 'id'],
  ['stored_files', 'created_by', 'staff_members', 'id'],
  ['lab_profiles', 'logo_file_id', 'stored_files', 'id'],
  ['result_sets', 'order_item_id', 'order_items', 'id'],
  ['result_sets', 'entered_by', 'staff_members', 'id'],
  ['result_values', 'result_set_id', 'result_sets', 'id'],
  ['result_samples', 'result_set_id', 'result_sets', 'id'],
  ['result_samples', 'sample_id', 'samples', 'id'],
  ['review_events', 'result_set_id', 'result_sets', 'id'],
  ['reports', 'order_id', 'orders', 'id'],
  ['report_versions', 'report_id', 'reports', 'id'],
  ['report_versions', 'file_id', 'stored_files', 'id'],
  ['report_results', 'report_version_id', 'report_versions', 'id'],
  ['report_results', 'result_set_id', 'result_sets', 'id'],
  ['staff_permissions', 'staff_id', 'staff_members', 'id'],
  ['invoices', 'order_id', 'orders', 'id'],
  ['invoice_items', 'invoice_id', 'invoices', 'id'],
  ['invoice_items', 'order_item_id', 'order_items', 'id'],
  ['invoice_adjustments', 'invoice_id', 'invoices', 'id'],
  ['payments', 'invoice_id', 'invoices', 'id'],
  ['payment_returns', 'payment_id', 'payments', 'id'],
  ['receipts', 'payment_id', 'payments', 'id'],
  ['receipts', 'return_id', 'payment_returns', 'id'],
  ['idempotency_records', 'actor_id', 'staff_members', 'id'],
  ['lab_settings', 'policies_confirmed_by', 'staff_members', 'id'],
  ['audit_logs', 'staff_id', 'staff_members', 'id'],
];

async function verifySchemaShape(client, prefix, { checkGrants = true } = {}) {
  const tablesRes = await client.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  const tableSet = new Set(tablesRes.rows.map((r) => r.table_name));
  const missingTables = EXPECTED_TABLES.filter((t) => !tableSet.has(t));
  check(`${prefix}: all ${EXPECTED_TABLES.length} expected tables exist`, missingTables.length === 0, `missing: ${missingTables.join(', ')}`);

  const missingColumns = [];
  for (const [table, column] of REQUIRED_COLUMNS) {
    if (!(await hasColumn(client, table, column))) missingColumns.push(`${table}.${column}`);
  }
  check(`${prefix}: all ${REQUIRED_COLUMNS.length} required columns exist`, missingColumns.length === 0, `missing: ${missingColumns.join(', ')}`);

  const idxRes = await client.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
  );
  const indexSet = new Set(idxRes.rows.map((r) => r.indexname));
  const missingIndexes = EXPECTED_INDEXES.filter((i) => !indexSet.has(i));
  check(`${prefix}: all ${EXPECTED_INDEXES.length} expected indexes exist`, missingIndexes.length === 0, `missing: ${missingIndexes.join(', ')}`);

  const fkRes = await client.query(`
    SELECT tc.table_name, kcu.column_name, ccu.table_name AS ref_table, ccu.column_name AS ref_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
  `);
  const fkSet = new Set(fkRes.rows.map((r) => `${r.table_name}.${r.column_name}->${r.ref_table}.${r.ref_column}`));
  const missingFks = REQUIRED_FKS
    .map(([t, c, rt, rc]) => `${t}.${c}->${rt}.${rc}`)
    .filter((key) => !fkSet.has(key));
  check(`${prefix}: all ${REQUIRED_FKS.length} required foreign keys exist`, missingFks.length === 0, `missing: ${missingFks.join(', ')}`);

  const settings = await client.query(
    `SELECT allow_self_review, allow_partial_reports, require_full_payment_for_delivery,
            policies_confirmed_at, policies_confirmed_by, row_version::text
     FROM lab_settings`
  );
  const settingsOk = settings.rowCount === 1
    && settings.rows[0].allow_self_review === false
    && settings.rows[0].allow_partial_reports === true
    && settings.rows[0].require_full_payment_for_delivery === false
    && settings.rows[0].policies_confirmed_at === null
    && settings.rows[0].policies_confirmed_by === null
    && settings.rows[0].row_version === '1';
  check(`${prefix}: single default unconfirmed policy row exists`, settingsOk, JSON.stringify(settings.rows));

  if (!checkGrants) return;

  const permCount = Number((await client.query(`SELECT COUNT(*)::int AS n FROM permissions`)).rows[0].n);
  const adminPermCount = Number((await client.query(
    `SELECT COUNT(*)::int AS n
     FROM role_permissions rp
     JOIN roles r ON r.id = rp.role_id
     WHERE r.name = 'lab_administrator'`
  )).rows[0].n);
  check(`${prefix}: lab_administrator receives every permission`, permCount > 0 && adminPermCount === permCount, `role has ${adminPermCount}/${permCount}`);

  const grants = await client.query(
    `SELECT sp.permission
     FROM staff_permissions sp
     JOIN staff_roles sr ON sr.staff_id = sp.staff_id
     JOIN roles r ON r.id = sr.role_id
     WHERE r.name = 'lab_administrator'
     ORDER BY sp.permission`
  );
  const grantSet = grants.rows.map((r) => r.permission);
  const expectedGrants = ['discount', 'invoice_adjust', 'payment_reverse', 'refund'];
  check(`${prefix}: administrator holds all four financial grants`, sameJson(grantSet, expectedGrants), JSON.stringify(grantSet));
}

async function expectReject(client, name, sql, params = []) {
  try {
    await client.query(sql, params);
    check(name, false, 'statement unexpectedly succeeded');
  } catch (error) {
    check(name, true);
    return error;
  }
}

async function runUpgradePath({ label, commit }) {
  const dbName = await createDisposableDb(label);
  let client;
  try {
    const dbUrl = dbUrlFor(dbName);
    const legacy = runLegacyMigration(commit, dbUrl);
    check(`${label}: historical migration (${commit}) runs`, legacy.ok, (legacy.stderr || legacy.stdout).trim().split('\n').slice(-3).join(' | '));
    if (!legacy.ok) return;

    client = await connectDb(dbName);
    const features = await detectFeatures(client);
    await insertHistoricalFixture(client, features);
    const before = await takeSnapshot(client, features);
    await client.end();
    client = undefined;

    const upgrade = runCurrentMigration(dbUrl);
    check(`${label}: upgrade to current migration succeeds`, upgrade.ok, (upgrade.stderr || upgrade.stdout).trim().split('\n').slice(-3).join(' | '));
    if (!upgrade.ok) return;

    client = await connectDb(dbName);
    const after = await takeSnapshot(client, features);
    check(`${label}: historical data preserved after upgrade`, sameJson(before, after), 'snapshot changed');
    if (!sameJson(before, after)) {
      console.log('  before:', JSON.stringify(before).slice(0, 500));
      console.log('  after: ', JSON.stringify(after).slice(0, 500));
    }
    await verifySchemaShape(client, label);
    await client.end();
    client = undefined;

    const rerun = runCurrentMigration(dbUrl);
    check(`${label}: current migration is idempotent on re-run`, rerun.ok, (rerun.stderr || rerun.stdout).trim().split('\n').slice(-3).join(' | '));
    if (rerun.ok) {
      client = await connectDb(dbName);
      const afterRerun = await takeSnapshot(client, features);
      check(`${label}: data unchanged by migration re-run`, sameJson(before, afterRerun), 'snapshot changed');
    }
  } finally {
    if (client) await client.end().catch(() => {});
    await dropDisposableDb(dbName);
  }
}

async function runFreshSeed() {
  const dbName = await createDisposableDb('freshseed');
  let client;
  try {
    const dbUrl = dbUrlFor(dbName);
    const migrate = runCurrentMigration(dbUrl);
    check('fresh seed: current migration runs on empty database', migrate.ok, (migrate.stderr || migrate.stdout).trim().split('\n').slice(-3).join(' | '));
    if (!migrate.ok) return;

    const seed = runSeed(dbUrl);
    check('fresh seed: seed completes', seed.ok, (seed.stderr || seed.stdout).trim().split('\n').slice(-3).join(' | '));
    if (!seed.ok) return;

    // Re-run the migration after seeding so newly seeded permissions are granted
    // to the administrator role, matching container restart behavior.
    const migrateAgain = runCurrentMigration(dbUrl);
    check('fresh seed: migration after seed succeeds', migrateAgain.ok, (migrateAgain.stderr || migrateAgain.stdout).trim().slice(-300));
    if (!migrateAgain.ok) return;

    client = await connectDb(dbName);
    const admin = await client.query(`SELECT id FROM staff_members WHERE username = 'admin'`);
    check('fresh seed: seed creates default admin', admin.rowCount === 1);
    const seededPerms = Number((await client.query(`SELECT COUNT(*)::int AS n FROM permissions`)).rows[0].n);
    const adminPerms = Number((await client.query(
      `SELECT COUNT(*)::int AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.name = 'lab_administrator'`
    )).rows[0].n);
    check('fresh seed: admin role covers all seeded permissions', seededPerms > 0 && adminPerms === seededPerms, `${adminPerms}/${seededPerms}`);
    const adminGrants = await client.query(
      `SELECT sp.permission FROM staff_permissions sp
       JOIN staff_roles sr ON sr.staff_id = sp.staff_id
       JOIN roles r ON r.id = sr.role_id
       WHERE r.name = 'lab_administrator' ORDER BY sp.permission`
    );
    check('fresh seed: admin holds all financial grants', sameJson(adminGrants.rows.map((r) => r.permission), ['discount', 'invoice_adjust', 'payment_reverse', 'refund']));
    const settings = await client.query(`SELECT COUNT(*)::int AS n FROM lab_settings`);
    check('fresh seed: policy row remains a singleton', settings.rows[0].n === 1);
    const demoCatalog = await client.query(`SELECT COUNT(*)::int AS n FROM tests`);
    check('fresh seed: demo catalog created', demoCatalog.rows[0].n > 0);
    await client.end();
    client = undefined;

    const finalRerun = runCurrentMigration(dbUrl);
    check('fresh seed: migration remains idempotent after seed', finalRerun.ok, (finalRerun.stderr || finalRerun.stdout).trim().slice(-300));
  } finally {
    if (client) await client.end().catch(() => {});
    await dropDisposableDb(dbName);
  }
}

async function runFreshData() {
  const dbName = await createDisposableDb('freshdata');
  let client;
  try {
    const dbUrl = dbUrlFor(dbName);
    const migrate = runCurrentMigration(dbUrl);
    check('fresh data: current migration runs on empty database', migrate.ok, (migrate.stderr || migrate.stdout).trim().split('\n').slice(-3).join(' | '));
    if (!migrate.ok) return;

    client = await connectDb(dbName);
    const features = await detectFeatures(client);
    await insertHistoricalFixture(client, features);
    await verifySchemaShape(client, 'fresh data', { checkGrants: false });

    // Master-data edits must not rewrite historical snapshots.
    const preservedBefore = await takeSnapshot(client, features, false);
    await client.query(`UPDATE tests SET name = 'Edited Test Name', price = 999.99 WHERE code = 'HIST-CBC'`);
    await client.query(`UPDATE patients SET full_name = 'Edited Patient Name' WHERE mrn = 'MRN-HIST-0001'`);
    await client.query(`UPDATE lab_profiles SET name = 'Edited Lab Name'`);
    const preservedAfter = await takeSnapshot(client, features, false);
    check('fresh data: catalog/patient/lab edits leave result, report and invoice snapshots intact', sameJson(preservedBefore, preservedAfter), 'preserved snapshot changed');

    // Constraint abuse checks.
    await expectReject(client, 'fresh data: duplicate staff username rejected',
      `INSERT INTO staff_members (username, password_hash, full_name) VALUES ('admin', 'x', 'Duplicate')`);
    await expectReject(client, 'fresh data: released report version without file rejected',
      `INSERT INTO report_versions (report_id, version, state, content_snapshot, requested_by, released_by, released_at)
       SELECT r.id, 99, 'released', '{}'::jsonb, sm.id, sm.id, NOW()
       FROM reports r CROSS JOIN staff_members sm
       WHERE sm.username = 'admin' LIMIT 1`);
    await expectReject(client, 'fresh data: result value with two value types rejected',
      `INSERT INTO result_values (result_set_id, order_parameter_id, parameter_name, result_type, numeric_value, text_value)
       SELECT rs.id, gen_random_uuid(), 'Bad Value', 'numeric', 1, 'both'
       FROM result_sets rs LIMIT 1`);
    await expectReject(client, 'fresh data: invoice total mismatch rejected',
      `UPDATE invoices SET total = total + 1 WHERE invoice_number = 'INV-HIST-0001'`);

    // Two in-progress result sets for one order item violate the partial unique index.
    let draftBlocked = false;
    try {
      await client.query(
        `INSERT INTO result_sets (order_item_id, revision, state, entered_by)
         SELECT oi.id, 2, 'draft', sm.id
         FROM order_items oi CROSS JOIN staff_members sm
         WHERE sm.username = 'tech' LIMIT 1`
      );
      await client.query(
        `INSERT INTO result_sets (order_item_id, revision, state, entered_by)
         SELECT oi.id, 3, 'draft', sm.id
         FROM order_items oi CROSS JOIN staff_members sm
         WHERE sm.username = 'tech' LIMIT 1`
      );
    } catch (error) {
      draftBlocked = /uq_result_sets_one_in_progress|duplicate key/i.test(error.message);
    }
    check('fresh data: two in-progress result sets for one item rejected', draftBlocked);
  } finally {
    if (client) await client.end().catch(() => {});
    await dropDisposableDb(dbName);
  }
}

async function runInterruptedUpgrade() {
  const dbName = await createDisposableDb('interrupted');
  let client;
  try {
    const dbUrl = dbUrlFor(dbName);
    const legacy = runLegacyMigration('7fdeac4', dbUrl);
    check('interrupted: v0.4 historical migration runs', legacy.ok, (legacy.stderr || legacy.stdout).trim().slice(-300));
    if (!legacy.ok) return;

    client = await connectDb(dbName);
    const features = await detectFeatures(client);
    await insertHistoricalFixture(client, features);
    const before = await takeSnapshot(client, features);
    // A malformed lab_settings table makes the current migration fail after it
    // has already added staff_members.token_version earlier in the transaction.
    await client.query(`CREATE TABLE lab_settings (id UUID PRIMARY KEY)`);
    await client.end();
    client = undefined;

    const attempted = runCurrentMigration(dbUrl);
    check('interrupted: failing migration exits non-zero', !attempted.ok);
    if (attempted.ok) return;

    client = await connectDb(dbName);
    check('interrupted: failed migration rolled back earlier DDL (token_version absent)',
      !(await hasColumn(client, 'staff_members', 'token_version')));
    check('interrupted: malformed table was not partially altered',
      !(await hasColumn(client, 'lab_settings', 'allow_self_review')));
    const duringFailure = await takeSnapshot(client, features);
    check('interrupted: historical data intact after failed migration', sameJson(before, duringFailure));

    await client.query(`DROP TABLE lab_settings`);
    await client.end();
    client = undefined;

    const recovered = runCurrentMigration(dbUrl);
    check('interrupted: migration succeeds after removing conflicting table', recovered.ok, (recovered.stderr || recovered.stdout).trim().slice(-300));
    if (!recovered.ok) return;

    client = await connectDb(dbName);
    const after = await takeSnapshot(client, features);
    check('interrupted: historical data intact after recovery', sameJson(before, after));
    await verifySchemaShape(client, 'interrupted');
  } finally {
    if (client) await client.end().catch(() => {});
    await dropDisposableDb(dbName);
  }
}

async function main() {
  console.log('Running migration and upgrade verification against disposable databases...');
  console.log(`PostgreSQL: ${baseUrl.hostname}:${baseUrl.port || 5432}`);

  const paths = [
    { label: 'v0.1', commit: '86a132f' },
    { label: 'v0.2', commit: 'e56c2bd' },
    { label: 'v0.3', commit: 'cae7a00' },
    { label: 'v0.4', commit: '7fdeac4' },
    { label: 'v0.5', commit: '82e5e5b' },
  ];
  for (const item of paths) {
    try {
      await runUpgradePath(item);
    } catch (error) {
      check(`${item.label}: upgrade path completed without unexpected error`, false, error.message);
    }
  }
  try {
    await runFreshSeed();
  } catch (error) {
    check('fresh seed: install checks completed without unexpected error', false, error.message);
  }
  try {
    await runFreshData();
  } catch (error) {
    check('fresh data: checks completed without unexpected error', false, error.message);
  }
  try {
    await runInterruptedUpgrade();
  } catch (error) {
    check('interrupted: rollback checks completed without unexpected error', false, error.message);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`Failed checks: ${failures.join('; ')}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
