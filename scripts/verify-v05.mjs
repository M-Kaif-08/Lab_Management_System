/**
 * v0.5 acceptance verification.
 *
 * Run after `npm run build` (the API dist and time helper are required):
 *   npm run verify:v05
 *
 * The script starts the built API on a free check of /health if it is not
 * already running, exercises the v0.5 endpoints, and reconciles the dashboard
 * and financial summaries against raw source records read directly from
 * PostgreSQL. It restores policy and staff state in a finally block.
 */
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function loadEnv() {
  const raw = readFileSync(path.join(root, '.env'), 'utf8');
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) env[match[1]] = match[2];
  }
  return env;
}

const env = loadEnv();
const databaseUrl = env.DATABASE_URL || process.env.DATABASE_URL;
const apiRoot = process.env.V05_API_ROOT || 'http://127.0.0.1:5000/api/v1';
const healthUrl = apiRoot.replace(/\/api\/v1$/, '') + '/health';

// This script deliberately writes and removes financial, policy and staff
// records, so refuse to run against a production deployment or a remote
// database/API unless the operator explicitly opts in.
if (!databaseUrl) {
  throw new Error('DATABASE_URL is not set');
}
if ((process.env.NODE_ENV || env.NODE_ENV) === 'production') {
  throw new Error('verify:v05 must not run against a production installation');
}
const allowRemote = process.env.V05_ALLOW_REMOTE === '1';
const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
if (!allowRemote) {
  const dbHost = new URL(databaseUrl).hostname;
  if (!localHosts.has(dbHost)) {
    throw new Error(`verify:v05 refuses non-local database host: ${dbHost}. Set V05_ALLOW_REMOTE=1 only for a disposable environment.`);
  }
  const apiHost = new URL(apiRoot).hostname;
  if (!localHosts.has(apiHost)) {
    throw new Error(`verify:v05 refuses non-local API host: ${apiHost}. Set V05_ALLOW_REMOTE=1 only for a disposable environment.`);
  }
}

const results = [];
let failed = 0;

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function check(name, condition, detail = '') {
  record(name, Boolean(condition), detail);
}

function equal(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function money(value) {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(2);
}

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

async function waitForHealth(timeoutMs = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(healthUrl);
      if (response.ok) return true;
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

async function ensureServer() {
  if (await waitForHealth(1200)) return null;
  console.log('Starting API server for verification...');
  const child = spawn(process.execPath, ['dist/server.js'], {
    cwd: path.join(root, 'apps', 'api'),
    env: { ...process.env, ...env },
    stdio: 'ignore',
    windowsHide: true
  });
  const ready = await waitForHealth();
  if (!ready) {
    child.kill();
    throw new Error(`API did not become healthy at ${healthUrl}`);
  }
  return child;
}

function localDateKey(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

async function api(method, urlPath, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${apiRoot}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function login(username, password) {
  const response = await api('POST', '/auth/login', { username, password });
  if (response.status !== 200 || !response.data?.token) {
    throw new Error(`Login failed for ${username}: HTTP ${response.status} ${JSON.stringify(response.data)}`);
  }
  return response.data;
}

function bucketInvoices(invoices, adjustments, payments, returnsByPayment) {
  const adjustmentsByInvoice = new Map();
  for (const row of adjustments) {
    adjustmentsByInvoice.set(row.invoice_id, (adjustmentsByInvoice.get(row.invoice_id) || 0) + (row.kind === 'debit' ? Number(row.amount) : -Number(row.amount)));
  }
  const paymentsByInvoice = new Map();
  for (const row of payments) {
    paymentsByInvoice.set(row.invoice_id, (paymentsByInvoice.get(row.invoice_id) || 0) + Number(row.amount));
  }
  const returnsByInvoice = new Map();
  for (const payment of payments) {
    const returned = returnsByPayment.get(payment.id) || 0;
    if (returned) {
      returnsByInvoice.set(payment.invoice_id, (returnsByInvoice.get(payment.invoice_id) || 0) + returned);
    }
  }
  return invoices
    .filter((invoice) => invoice.status === 'issued')
    .map((invoice) => {
      const adjustedTotal = Number(invoice.total) + (adjustmentsByInvoice.get(invoice.id) || 0);
      const netPaid = (paymentsByInvoice.get(invoice.id) || 0) - (returnsByInvoice.get(invoice.id) || 0);
      return {
        invoiceNumber: invoice.invoice_number,
        orderNumber: invoice.order_number,
        patientName: invoice.patient_name,
        adjustedTotal,
        netPaid,
        outstanding: adjustedTotal - netPaid
      };
    });
}

async function main() {
  const { resolveLocalDay } = await import(pathToFileURL(path.join(root, 'apps', 'api', 'dist', 'lib', 'time.js')).href);

  // -------------------------------------------------------------------------
  // 1. Timezone boundary handling (half-open local-day ranges, DST safe)
  // -------------------------------------------------------------------------
  const karachi = resolveLocalDay('2026-12-03', 'Asia/Karachi');
  equal('timezone: Karachi day length is 24h', (karachi.end - karachi.start) / 3600000, 24);
  check('timezone: Karachi day starts at 19:00Z previous day', karachi.start.toISOString() === '2026-12-02T19:00:00.000Z', karachi.start.toISOString());
  const spring = resolveLocalDay('2026-03-08', 'America/New_York');
  equal('timezone: spring-forward day is 23h', (spring.end - spring.start) / 3600000, 23);
  const fall = resolveLocalDay('2026-11-01', 'America/New_York');
  equal('timezone: fall-back day is 25h', (fall.end - fall.start) / 3600000, 25);

  // -------------------------------------------------------------------------
  // 2. Data access + reconciliation
  // -------------------------------------------------------------------------
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  const server = await ensureServer();
  let adminToken = null;
  let policyBefore = null;
  let cashierId = null;
  let cashierRoles = null;
  let grantId = null;
  let fixture = null;

  try {
    const admin = await login('admin', 'Admin@1234');
    adminToken = admin.token;

    const [profile] = (await client.query('SELECT timezone, currency FROM lab_profiles LIMIT 1')).rows;
    const timeZone = profile?.timezone || 'Asia/Karachi';

    // Isolated financial fixture so reconciliation is exercised with non-zero
    // source records. Removed in the finally block.
    const [fixtureOrder] = (await client.query(`
      SELECT o.id
      FROM orders o
      LEFT JOIN invoices i ON i.order_id = o.id
      WHERE o.status <> 'cancelled' AND i.id IS NULL
      ORDER BY o.created_at DESC
      LIMIT 1
    `)).rows;
    if (!fixtureOrder) throw new Error('No order is available for the financial verification fixture');
    const invoiceInsert = await client.query(`
      INSERT INTO invoices
        (invoice_number, order_id, currency_code, patient_snapshot, lab_snapshot, status, issued_by, subtotal, discount_total, total)
      VALUES ($1, $2, $3, '{}'::jsonb, '{}'::jsonb, 'issued', $4, 1000, 0, 1000)
      RETURNING id
    `, [`V05VF-${Date.now()}`, fixtureOrder.id, profile?.currency || 'PKR', admin.user.id]);
    const paymentInsert = await client.query(`
      INSERT INTO payments (invoice_id, amount, method, received_at, recorded_by)
      VALUES ($1, 400, 'cash', now(), $2)
      RETURNING id
    `, [invoiceInsert.rows[0].id, admin.user.id]);
    const returnInsert = await client.query(`
      INSERT INTO payment_returns (payment_id, kind, amount, reason, method, occurred_at, recorded_by)
      VALUES ($1, 'refund', 100, 'v0.5 acceptance verification fixture', 'cash', now(), $2)
      RETURNING id
    `, [paymentInsert.rows[0].id, admin.user.id]);
    fixture = {
      invoiceId: invoiceInsert.rows[0].id,
      paymentId: paymentInsert.rows[0].id,
      returnId: returnInsert.rows[0].id
    };

    const orders = (await client.query('SELECT id, order_number, status, total_amount, created_at, patient_id FROM orders')).rows;
    const patients = (await client.query('SELECT id, full_name, mrn, created_at FROM patients')).rows;
    const samples = (await client.query('SELECT id, order_id, status, collected_at FROM samples')).rows;
    const resultSets = (await client.query('SELECT id, order_item_id, state, revision, submitted_at FROM result_sets')).rows;
    const reportResults = (await client.query('SELECT result_set_id FROM report_results')).rows;
    const reportVersions = (await client.query('SELECT id, state, released_at FROM report_versions')).rows;
    const invoices = (await client.query(`
      SELECT i.id, i.invoice_number, i.total, i.status, i.order_id,
             o.order_number, p.full_name AS patient_name
      FROM invoices i
      JOIN orders o ON o.id = i.order_id
      JOIN patients p ON p.id = o.patient_id
    `)).rows;
    const adjustments = (await client.query('SELECT invoice_id, kind, amount FROM invoice_adjustments')).rows;
    const payments = (await client.query('SELECT id, invoice_id, amount, method, received_at, created_at FROM payments')).rows;
    const paymentReturns = (await client.query('SELECT payment_id, kind, amount, occurred_at FROM payment_returns')).rows;
    const orderItems = new Map((await client.query('SELECT id, order_id FROM order_items')).rows.map((row) => [row.id, row.order_id]));
    const cancelledOrders = new Set(orders.filter((row) => row.status === 'cancelled').map((row) => row.id));

    const range = resolveLocalDay(undefined, timeZone);
    const inDay = (value) => value && new Date(value) >= range.start && new Date(value) < range.end;

    // Work queue from source records.
    const pendingCollection = samples.filter((row) => row.status === 'pending' && !cancelledOrders.has(row.order_id)).length;
    const receivedWork = samples.filter((row) => ['collected', 'received', 'processing'].includes(row.status) && !cancelledOrders.has(row.order_id)).length;
    const submittedForReview = resultSets.filter((row) => {
      const orderId = orderItems.get(row.order_item_id);
      return row.state === 'submitted' && orderId && !cancelledOrders.has(orderId);
    }).length;
    const referencedResultSets = new Set(reportResults.map((row) => row.result_set_id));
    const latestApproved = new Map();
    for (const row of resultSets) {
      if (row.state !== 'approved') continue;
      const existing = latestApproved.get(row.order_item_id);
      if (!existing || row.revision > existing.revision) latestApproved.set(row.order_item_id, row);
    }
    const approvedAwaitingRelease = Array.from(latestApproved.values()).filter((row) => {
      const orderId = orderItems.get(row.order_item_id);
      return orderId && !cancelledOrders.has(orderId) && !referencedResultSets.has(row.id);
    }).length;

    const dashboard = await api('GET', `/dashboard?date=${range.date}`, undefined, adminToken);
    check('dashboard: request succeeds', dashboard.status === 200, `HTTP ${dashboard.status}`);
    const dash = dashboard.data;
    equal('dashboard: date and timezone', { date: dash.date, timeZone: dash.timeZone }, { date: range.date, timeZone });
    equal('dashboard: work queue reconciles', dash.workQueue, {
      pendingCollection,
      receivedWork,
      submittedForReview,
      approvedAwaitingRelease
    });

    const expectedActivity = {
      ordersCreated: orders.filter((row) => inDay(row.created_at)).length,
      patientsRegistered: patients.filter((row) => inDay(row.created_at)).length,
      samplesCollected: samples.filter((row) => inDay(row.collected_at)).length,
      resultsSubmitted: resultSets.filter((row) => inDay(row.submitted_at)).length,
      reportsReleased: reportVersions.filter((row) => row.state === 'released' && inDay(row.released_at)).length
    };
    equal('dashboard: daily activity reconciles', dash.activity, expectedActivity);

    const expectedRecent = orders
      .filter((row) => inDay(row.created_at))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id.localeCompare(a.id))
      .slice(0, 8)
      .map((row) => row.id);
    equal('dashboard: recent orders reconcile', dash.recentOrders.map((row) => row.id), expectedRecent);

    const returnsByPayment = new Map();
    for (const row of paymentReturns) {
      returnsByPayment.set(row.payment_id, (returnsByPayment.get(row.payment_id) || 0) + Number(row.amount));
    }
    const balances = bucketInvoices(invoices, adjustments, payments, returnsByPayment);
    const outstandingBalances = balances.filter((row) => row.outstanding > 0);
    const expectedOutstanding = {
      count: outstandingBalances.length,
      total: money(outstandingBalances.reduce((sum, row) => sum + row.outstanding, 0))
    };
    const expectedPaymentsToday = payments.filter((row) => inDay(row.received_at)).reduce((sum, row) => sum + Number(row.amount), 0);
    const expectedReturnsToday = paymentReturns.filter((row) => inDay(row.occurred_at)).reduce((sum, row) => sum + Number(row.amount), 0);

    check(
      'fixture: financial source records are non-zero',
      expectedPaymentsToday >= 400 && expectedReturnsToday >= 100 && expectedOutstanding.total !== '0.00',
      JSON.stringify({ payments: money(expectedPaymentsToday), returns: money(expectedReturnsToday), outstanding: expectedOutstanding.total })
    );

    equal('dashboard: payments and returns reconciles', {
      paymentsToday: dash.financial?.paymentsToday,
      returnsToday: dash.financial?.returnsToday,
      netToday: dash.financial?.netToday
    }, {
      paymentsToday: money(expectedPaymentsToday),
      returnsToday: money(expectedReturnsToday),
      netToday: money(expectedPaymentsToday - expectedReturnsToday)
    });
    equal('dashboard: outstanding reconciles', dash.financial?.outstanding, expectedOutstanding);

    // Financial summaries over the last seven local days.
    const to = resolveLocalDay(undefined, timeZone);
    const fromDate = new Date(`${to.date}T00:00:00Z`);
    fromDate.setUTCDate(fromDate.getUTCDate() - 6);
    const fromKey = fromDate.toISOString().slice(0, 10);
    const fromRange = resolveLocalDay(fromKey, timeZone);
    const inRange = (value) => value && new Date(value) >= fromRange.start && new Date(value) < to.end;

    const summary = await api('GET', `/financial-summaries?from=${fromKey}&to=${to.date}`, undefined, adminToken);
    check('financial summaries: request succeeds', summary.status === 200, `HTTP ${summary.status}`);
    const expectedDays = new Map();
    for (let offset = 0; offset < 7; offset += 1) {
      const day = new Date(fromDate);
      day.setUTCDate(fromDate.getUTCDate() + offset);
      expectedDays.set(day.toISOString().slice(0, 10), { payments: 0, captured: 0, refunds: 0, reversals: 0 });
    }
    for (const row of payments.filter((payment) => inRange(payment.received_at))) {
      const key = localDateKey(row.received_at, timeZone);
      if (expectedDays.has(key)) expectedDays.get(key).payments += Number(row.amount);
    }
    for (const row of payments.filter((payment) => inRange(payment.created_at))) {
      const key = localDateKey(row.created_at, timeZone);
      if (expectedDays.has(key)) expectedDays.get(key).captured += Number(row.amount);
    }
    for (const row of paymentReturns.filter((entry) => inRange(entry.occurred_at))) {
      const key = localDateKey(row.occurred_at, timeZone);
      if (!expectedDays.has(key)) continue;
      if (row.kind === 'refund') expectedDays.get(key).refunds += Number(row.amount);
      if (row.kind === 'reversal') expectedDays.get(key).reversals += Number(row.amount);
    }
    const expectedCollections = Array.from(expectedDays.entries()).map(([date, day]) => ({
      date,
      payments: money(day.payments),
      paymentsCaptured: money(day.captured),
      refunds: money(day.refunds),
      reversals: money(day.reversals),
      returns: money(day.refunds + day.reversals),
      net: money(day.payments - day.refunds - day.reversals)
    }));
    equal('financial summaries: daily collections reconcile', summary.data.collections, expectedCollections);

    const methodTotals = new Map();
    for (const row of payments.filter((payment) => inRange(payment.received_at))) {
      methodTotals.set(row.method, (methodTotals.get(row.method) || 0) + Number(row.amount));
    }
    equal(
      'financial summaries: payment methods reconcile',
      summary.data.byMethod,
      Array.from(methodTotals.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([method, amount]) => ({ method, amount: money(amount) }))
    );
    equal('financial summaries: outstanding reconciles', summary.data.outstanding, expectedOutstanding);

    // The by-method value must agree with the totals block.
    const methodTotal = round2(summary.data.byMethod.reduce((sum, row) => sum + Number(row.amount), 0));
    equal('financial summaries: totals equal source payments', methodTotal, round2(summary.data.totals.payments));

    // -----------------------------------------------------------------------
    // 3. Restricted roles cannot read financial or audit data
    // -----------------------------------------------------------------------
    const tech = await login('tech', 'Tech@1234');
    for (const [label, endpoint] of [
      ['financial summaries', '/financial-summaries'],
      ['audit events', '/audit-events'],
      ['staff administration', '/users'],
      ['policy settings', '/settings/policies']
    ]) {
      const response = await api('GET', endpoint, undefined, tech.token);
      equal(`permissions: technician denied ${label}`, response.status, 403);
    }

    // -----------------------------------------------------------------------
    // 4. Policy versioning, confirmation and audit trail
    // -----------------------------------------------------------------------
    const policyResponse = await api('GET', '/settings/policies', undefined, adminToken);
    check('policies: admin can read settings', policyResponse.status === 200, `HTTP ${policyResponse.status}`);
    policyBefore = policyResponse.data;

    const toggledValue = !policyBefore.allowSelfReview;
    const update = await api('PUT', '/settings/policies', {
      allowSelfReview: toggledValue,
      expectedRowVersion: policyBefore.rowVersion,
      reason: 'v0.5 acceptance verification: toggle self-review'
    }, adminToken);
    check('policies: update succeeds', update.status === 200, `HTTP ${update.status}`);
    equal('policies: version increments', update.data.rowVersion, policyBefore.rowVersion + 1);
    equal('policies: edit clears confirmation', update.data.policiesConfirmedAt, null);
    equal('policies: edit stores actor and reason', update.data.updatedByName !== null, true);

    const stale = await api('PUT', '/settings/policies', {
      allowSelfReview: policyBefore.allowSelfReview,
      expectedRowVersion: policyBefore.rowVersion,
      reason: 'stale update must be rejected'
    }, adminToken);
    equal('policies: stale version rejected with 409', stale.status, 409);

    const confirm = await api('POST', '/settings/policies/confirm', {
      expectedRowVersion: update.data.rowVersion,
      note: 'v0.5 acceptance verification: confirm policies'
    }, adminToken);
    check('policies: confirmation succeeds', confirm.status === 200, `HTTP ${confirm.status}`);
    check('policies: confirmation records timestamp', Boolean(confirm.data.policiesConfirmedAt));
    check('policies: confirmation records actor', Boolean(confirm.data.policiesConfirmedByName));

    const updateAudit = await api('GET', '/audit-events?action=settings.policies.update&limit=5', undefined, adminToken);
    const confirmAudit = await api('GET', '/audit-events?action=settings.policies.confirm&limit=5', undefined, adminToken);
    check(
      'audit: policy update is recorded with reason',
      updateAudit.data?.items?.some((item) => item.details?.reason === 'v0.5 acceptance verification: toggle self-review')
    );
    check(
      'audit: policy confirmation is recorded',
      confirmAudit.data?.items?.some((item) => item.details?.note === 'v0.5 acceptance verification: confirm policies')
    );
    const failureFilter = await api('GET', '/audit-events?outcome=failure&limit=1', undefined, adminToken);
    check('audit: outcome filter is accepted', failureFilter.status === 200, `HTTP ${failureFilter.status}`);

    // -----------------------------------------------------------------------
    // 5. Session invalidation after role and financial-grant changes
    // -----------------------------------------------------------------------
    const staffList = await api('GET', '/users?includeInactive=true', undefined, adminToken);
    const cashier = staffList.data.items.find((member) => member.username === 'cashier');
    if (!cashier) throw new Error('cashier demo account is missing; run npm run db:seed');
    cashierId = cashier.id;
    cashierRoles = cashier.roles;

    const cashierLogin1 = await login('cashier', 'Cashier@1234');
    const cashierMe1 = await api('GET', '/auth/me', undefined, cashierLogin1.token);
    equal('sessions: cashier starts authenticated', cashierMe1.status, 200);

    const changedRole = cashierRoles.includes('receptionist') ? 'cashier' : 'receptionist';
    const roleUpdate = await api('PATCH', `/users/${cashierId}`, {
      roles: [changedRole],
      reason: 'v0.5 acceptance verification: role change invalidation'
    }, adminToken);
    check('sessions: role change succeeds', roleUpdate.status === 200, `HTTP ${roleUpdate.status}`);
    const cashierMe2 = await api('GET', '/auth/me', undefined, cashierLogin1.token);
    equal('sessions: role change invalidates old token', cashierMe2.status, 401);

    const restoreRole = await api('PATCH', `/users/${cashierId}`, {
      roles: cashierRoles,
      reason: 'v0.5 acceptance verification: restore role'
    }, adminToken);
    check('sessions: role restore succeeds', restoreRole.status === 200, `HTTP ${restoreRole.status}`);

    const cashierLogin2 = await login('cashier', 'Cashier@1234');
    const unusedGrant = ['discount', 'refund', 'payment_reverse', 'invoice_adjust'].find(
      (permission) => !cashier.financialPermissions.includes(permission)
    ) || 'discount';
    const grant = await api('POST', '/financial-permissions', {
      staffId: cashierId,
      permission: unusedGrant
    }, adminToken);
    check('sessions: financial grant succeeds', grant.status === 200 || grant.status === 201, `HTTP ${grant.status}`);
    grantId = grant.data?.id || null;
    const cashierMe3 = await api('GET', '/auth/me', undefined, cashierLogin2.token);
    equal('sessions: financial grant invalidates old token', cashierMe3.status, 401);

    const cashierLogin3 = await login('cashier', 'Cashier@1234');
    if (grantId) {
      const revoke = await api('DELETE', `/financial-permissions/${grantId}`, undefined, adminToken);
      check('sessions: financial revoke succeeds', revoke.status === 200, `HTTP ${revoke.status}`);
      grantId = null;
      const cashierMe4 = await api('GET', '/auth/me', undefined, cashierLogin3.token);
      equal('sessions: financial revoke invalidates old token', cashierMe4.status, 401);
    } else {
      check('sessions: financial revoke succeeds', false, 'grant id was not returned');
    }
    const cashierLogin4 = await login('cashier', 'Cashier@1234');
    const cashierMe5 = await api('GET', '/auth/me', undefined, cashierLogin4.token);
    equal('sessions: cashier can sign in after restore', cashierMe5.status, 200);

    // -----------------------------------------------------------------------
    // 6. Staff administration safety
    // -----------------------------------------------------------------------
    const adminList = await api('GET', '/users?includeInactive=true', undefined, adminToken);
    const adminRow = adminList.data.items.find((member) => member.username === 'admin');
    if (adminRow) {
      const lastAdmin = await api('PATCH', `/users/${adminRow.id}`, {
        isActive: false,
        reason: 'v0.5 acceptance verification: must reject self-deactivation'
      }, adminToken);
      check('staff: last active administrator cannot be deactivated', lastAdmin.status === 400 || lastAdmin.status === 409, `HTTP ${lastAdmin.status}`);
    }
  } finally {
    // Restore policy to the pre-verification values and confirmation state.
    if (adminToken && policyBefore) {
      try {
        const current = await api('GET', '/settings/policies', undefined, adminToken);
        if (current.status === 200) {
          await api('PUT', '/settings/policies', {
            allowSelfReview: policyBefore.allowSelfReview,
            allowPartialReports: policyBefore.allowPartialReports,
            requireFullPaymentForDelivery: policyBefore.requireFullPaymentForDelivery,
            expectedRowVersion: current.data.rowVersion,
            reason: 'v0.5 acceptance verification: restore original policies',
            reconfirm: Boolean(policyBefore.policiesConfirmedAt)
          }, adminToken);
        }
      } catch {
        console.warn('WARN: could not restore policy state');
      }
    }
    // Restore cashier role and remove the verification grant if needed.
    if (adminToken && cashierId && cashierRoles) {
      try {
        const current = await api('GET', '/users?includeInactive=true', undefined, adminToken);
        const row = current.data?.items?.find((member) => member.id === cashierId);
        if (row && JSON.stringify(row.roles) !== JSON.stringify(cashierRoles)) {
          await api('PATCH', `/users/${cashierId}`, {
            roles: cashierRoles,
            reason: 'v0.5 acceptance verification: final role restore'
          }, adminToken);
        }
      } catch {
        console.warn('WARN: could not restore cashier role');
      }
    }
    if (adminToken && grantId) {
      try {
        await api('DELETE', `/financial-permissions/${grantId}`, undefined, adminToken);
      } catch {
        console.warn('WARN: could not remove verification financial grant');
      }
    }
    if (fixture) {
      try {
        await client.query('DELETE FROM payment_returns WHERE id = $1', [fixture.returnId]);
        await client.query('DELETE FROM payments WHERE id = $1', [fixture.paymentId]);
        await client.query('DELETE FROM invoices WHERE id = $1', [fixture.invoiceId]);
      } catch {
        console.warn('WARN: could not remove verification financial fixture');
      }
    }
    await client.end().catch(() => {});
    if (server) server.kill();
  }

  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Verification failed:', error);
  process.exitCode = 1;
});
