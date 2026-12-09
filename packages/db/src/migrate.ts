import pg from 'pg';
import { pool } from './client.js';

const { Client } = pg;

async function ensureDatabaseExists() {
  const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:root@localhost:5432/lab_db';
  const url = new URL(connectionString);
  const targetDbName = url.pathname.replace(/^\//, '');

  if (!targetDbName || targetDbName === 'postgres') return;

  // Connect to default 'postgres' database to check/create target database
  const maintenanceUrl = new URL(connectionString);
  maintenanceUrl.pathname = '/postgres';

  const client = new Client({ connectionString: maintenanceUrl.toString() });
  try {
    await client.connect();
    const res = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [targetDbName]);
    if (res.rowCount === 0) {
      console.log(`Database "${targetDbName}" does not exist. Creating it now...`);
      await client.query(`CREATE DATABASE "${targetDbName}"`);
      console.log(`Database "${targetDbName}" created successfully!`);
    }
  } catch (err: any) {
    console.warn(`[Notice] Could not verify database existence automatically (${err.message}). Proceeding...`);
  } finally {
    await client.end().catch(() => {});
  }
}

export async function runMigrations() {
  await ensureDatabaseExists();

  console.log('Running database table creation migrations...');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Extensions
    await client.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

    // 2. Number Counters
    await client.query(`
      CREATE TABLE IF NOT EXISTS number_counters (
        kind VARCHAR(30) NOT NULL,
        period VARCHAR(30) NOT NULL DEFAULT 'all',
        next_value BIGINT NOT NULL DEFAULT 1,
        PRIMARY KEY (kind, period)
      );
    `);

    // 3. Lab Profiles
    await client.query(`
      CREATE TABLE IF NOT EXISTS lab_profiles (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        name VARCHAR(100) NOT NULL,
        tagline VARCHAR(150),
        logo_url TEXT,
        phone VARCHAR(30) NOT NULL,
        email VARCHAR(100),
        address VARCHAR(255) NOT NULL,
        city VARCHAR(50) NOT NULL,
        country VARCHAR(50) NOT NULL DEFAULT 'Pakistan',
        timezone VARCHAR(50) NOT NULL DEFAULT 'Asia/Karachi',
        currency VARCHAR(10) NOT NULL DEFAULT 'PKR',
        report_header TEXT,
        report_footer TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 4. Staff & RBAC
    await client.query(`
      CREATE TABLE IF NOT EXISTS staff_members (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        username VARCHAR(50) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        full_name VARCHAR(100) NOT NULL,
        email VARCHAR(100),
        phone VARCHAR(30),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS roles (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        name VARCHAR(50) NOT NULL UNIQUE,
        description VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS permissions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code VARCHAR(50) NOT NULL UNIQUE,
        description VARCHAR(255)
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_id)
      );

      CREATE TABLE IF NOT EXISTS staff_roles (
        staff_id UUID NOT NULL REFERENCES staff_members(id) ON DELETE CASCADE,
        role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        PRIMARY KEY (staff_id, role_id)
      );
    `);

    // 5. Patients
    await client.query(`
      CREATE TABLE IF NOT EXISTS patients (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        mrn VARCHAR(30) NOT NULL UNIQUE,
        full_name VARCHAR(100) NOT NULL,
        gender VARCHAR(20) NOT NULL,
        date_of_birth DATE,
        age_years INT,
        age_months INT,
        age_days INT,
        phone VARCHAR(25) NOT NULL,
        email VARCHAR(100),
        address VARCHAR(255),
        cnic_or_id VARCHAR(50),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_patients_mrn ON patients(mrn);
      CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);
      CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(full_name);
    `);

    // 6. Specimen Types & Catalog
    await client.query(`
      CREATE TABLE IF NOT EXISTS specimen_types (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tests (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(150) NOT NULL,
        department VARCHAR(50) NOT NULL,
        sample_type VARCHAR(50) NOT NULL,
        price NUMERIC(10, 2) NOT NULL,
        turnaround_hours INT NOT NULL DEFAULT 24,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS test_parameters (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        test_id UUID NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        unit VARCHAR(30),
        result_type VARCHAR(20) NOT NULL DEFAULT 'numeric',
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS reference_ranges (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        parameter_id UUID NOT NULL REFERENCES test_parameters(id) ON DELETE CASCADE,
        gender VARCHAR(20) NOT NULL DEFAULT 'all',
        min_age_years INT,
        max_age_years INT,
        normal_low NUMERIC(10, 2),
        normal_high NUMERIC(10, 2),
        critical_low NUMERIC(10, 2),
        critical_high NUMERIC(10, 2),
        normal_text TEXT
      );

      CREATE TABLE IF NOT EXISTS panels (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(150) NOT NULL,
        description TEXT,
        price NUMERIC(10, 2),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS panel_items (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        panel_id UUID NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
        test_id UUID NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (panel_id, test_id)
      );
    `);

    // 7. Orders & Items
    await client.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        order_number VARCHAR(30) NOT NULL UNIQUE,
        patient_id UUID NOT NULL REFERENCES patients(id),
        patient_snapshot JSONB,
        created_by UUID NOT NULL REFERENCES staff_members(id),
        status VARCHAR(30) NOT NULL DEFAULT 'pending_sample',
        referring_doctor VARCHAR(100),
        clinical_notes TEXT,
        total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
        paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
        cancelled_at TIMESTAMPTZ,
        cancellation_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        test_id UUID NOT NULL REFERENCES tests(id),
        panel_id UUID REFERENCES panels(id) ON DELETE SET NULL,
        test_code VARCHAR(30),
        test_name VARCHAR(150),
        sample_type VARCHAR(50),
        price_at_order NUMERIC(10, 2) NOT NULL,
        parameters_snapshot JSONB,
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 8. Samples & Events
    await client.query(`
      CREATE TABLE IF NOT EXISTS samples (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        barcode VARCHAR(40) NOT NULL UNIQUE,
        order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        sample_type VARCHAR(50) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        collected_by UUID REFERENCES staff_members(id),
        collected_at TIMESTAMPTZ,
        received_by UUID REFERENCES staff_members(id),
        received_at TIMESTAMPTZ,
        rejection_reason VARCHAR(100),
        rejection_notes TEXT,
        replaces_sample_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sample_items (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        sample_id UUID NOT NULL REFERENCES samples(id) ON DELETE CASCADE,
        order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (sample_id, order_item_id)
      );

      CREATE TABLE IF NOT EXISTS sample_events (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        sample_id UUID NOT NULL REFERENCES samples(id) ON DELETE CASCADE,
        from_status VARCHAR(30),
        to_status VARCHAR(30) NOT NULL,
        actor_id UUID REFERENCES staff_members(id),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        reason TEXT,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- Column upgrades for existing databases
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS patient_snapshot JSONB;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS panel_id UUID REFERENCES panels(id) ON DELETE SET NULL;
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS test_code VARCHAR(30);
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS test_name VARCHAR(150);
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS sample_type VARCHAR(50);
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS parameters_snapshot JSONB;
      ALTER TABLE samples ADD COLUMN IF NOT EXISTS received_by UUID REFERENCES staff_members(id);
      ALTER TABLE samples ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;
      ALTER TABLE samples ADD COLUMN IF NOT EXISTS replaces_sample_id UUID;
      ALTER TABLE samples ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
    `);

    // 8b. Results, Reviews, Reports & Protected Stored Files (v0.3)
    await client.query(`
      CREATE TABLE IF NOT EXISTS stored_files (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        storage_key VARCHAR(255) NOT NULL UNIQUE,
        media_type VARCHAR(100) NOT NULL,
        byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
        sha256 VARCHAR(64) NOT NULL CHECK (char_length(sha256) = 64),
        purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('logo', 'report', 'receipt')),
        status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
        created_by UUID NOT NULL REFERENCES staff_members(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_stored_files_status_created ON stored_files(status, created_at);

      ALTER TABLE lab_profiles ADD COLUMN IF NOT EXISTS logo_file_id UUID REFERENCES stored_files(id);

      CREATE TABLE IF NOT EXISTS result_sets (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        order_item_id UUID NOT NULL REFERENCES order_items(id),
        revision INT NOT NULL CHECK (revision > 0),
        previous_revision_id UUID REFERENCES result_sets(id),
        amendment_of_id UUID REFERENCES result_sets(id),
        state VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'submitted', 'rejected', 'approved')),
        entered_by UUID NOT NULL REFERENCES staff_members(id),
        submitted_at TIMESTAMPTZ,
        submitted_by UUID REFERENCES staff_members(id),
        amendment_reason TEXT,
        technician_notes TEXT,
        row_version BIGINT NOT NULL DEFAULT 1 CHECK (row_version > 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (order_item_id, revision),
        UNIQUE (previous_revision_id),
        CHECK (
          (state = 'draft' AND submitted_at IS NULL AND submitted_by IS NULL) OR
          (state IN ('submitted', 'rejected', 'approved') AND submitted_at IS NOT NULL AND submitted_by IS NOT NULL)
        ),
        CHECK (amendment_of_id IS NULL OR (amendment_reason IS NOT NULL AND char_length(trim(amendment_reason)) > 0))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_result_sets_one_in_progress
        ON result_sets(order_item_id) WHERE state IN ('draft', 'submitted');
      CREATE INDEX IF NOT EXISTS idx_result_sets_item_state_rev
        ON result_sets(order_item_id, state, revision DESC);

      CREATE TABLE IF NOT EXISTS result_values (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        result_set_id UUID NOT NULL REFERENCES result_sets(id) ON DELETE CASCADE,
        order_parameter_id UUID NOT NULL,
        parameter_name VARCHAR(150) NOT NULL,
        result_type VARCHAR(20) NOT NULL,
        numeric_value NUMERIC(24, 8),
        text_value TEXT,
        choice_code VARCHAR(100),
        comment TEXT,
        unit_snapshot VARCHAR(100),
        applied_range JSONB NOT NULL DEFAULT '{}'::jsonb,
        range_flag VARCHAR(30) NOT NULL DEFAULT 'not_applicable'
          CHECK (range_flag IN ('normal', 'low', 'high', 'critical_low', 'critical_high', 'abnormal', 'not_applicable')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (result_set_id, order_parameter_id),
        CHECK (
          ((numeric_value IS NOT NULL)::int + (text_value IS NOT NULL)::int + (choice_code IS NOT NULL)::int) = 1
        )
      );
      CREATE INDEX IF NOT EXISTS idx_result_values_param ON result_values(order_parameter_id);

      CREATE TABLE IF NOT EXISTS result_samples (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        result_set_id UUID NOT NULL REFERENCES result_sets(id) ON DELETE CASCADE,
        sample_id UUID NOT NULL REFERENCES samples(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (result_set_id, sample_id)
      );
      CREATE INDEX IF NOT EXISTS idx_result_samples_sample ON result_samples(sample_id);

      CREATE TABLE IF NOT EXISTS review_events (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        result_set_id UUID NOT NULL UNIQUE REFERENCES result_sets(id) ON DELETE CASCADE,
        reviewer_id UUID NOT NULL REFERENCES staff_members(id),
        decision VARCHAR(20) NOT NULL CHECK (decision IN ('approve', 'reject')),
        reason TEXT,
        decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (decision = 'approve' OR (reason IS NOT NULL AND char_length(trim(reason)) > 0))
      );
      CREATE INDEX IF NOT EXISTS idx_review_events_reviewer_decided ON review_events(reviewer_id, decided_at);

      CREATE TABLE IF NOT EXISTS reports (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        order_id UUID NOT NULL UNIQUE REFERENCES orders(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS report_versions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        version INT NOT NULL CHECK (version > 0),
        previous_version_id UUID REFERENCES report_versions(id),
        state VARCHAR(20) NOT NULL DEFAULT 'building' CHECK (state IN ('building', 'released', 'failed')),
        is_partial BOOLEAN NOT NULL DEFAULT FALSE,
        correction_reason TEXT,
        content_snapshot JSONB NOT NULL,
        file_id UUID UNIQUE REFERENCES stored_files(id),
        requested_by UUID NOT NULL REFERENCES staff_members(id),
        released_by UUID REFERENCES staff_members(id),
        released_at TIMESTAMPTZ,
        failure_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (report_id, version),
        CHECK (
          (state = 'released' AND file_id IS NOT NULL AND released_by IS NOT NULL AND released_at IS NOT NULL) OR
          (state IN ('building', 'failed') AND released_by IS NULL AND released_at IS NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_report_versions_state_ver ON report_versions(report_id, state, version DESC);

      CREATE TABLE IF NOT EXISTS report_results (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        report_version_id UUID NOT NULL REFERENCES report_versions(id) ON DELETE CASCADE,
        result_set_id UUID NOT NULL REFERENCES result_sets(id),
        position INT NOT NULL CHECK (position >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (report_version_id, result_set_id),
        UNIQUE (report_version_id, position)
      );
      CREATE INDEX IF NOT EXISTS idx_report_results_set ON report_results(result_set_id);
    `);

    // 9. Billing: invoices, payments, returns, receipts & idempotency (v0.4)
    // The earlier "v0.4 preview" invoice/payment tables are replaced on upgrade.
    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'invoices' AND column_name = 'total_amount'
        ) THEN
          DROP TABLE IF EXISTS payments CASCADE;
          DROP TABLE IF EXISTS invoices CASCADE;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS staff_permissions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        staff_id UUID NOT NULL REFERENCES staff_members(id) ON DELETE CASCADE,
        permission VARCHAR(30) NOT NULL CHECK (permission IN ('discount', 'invoice_adjust', 'refund', 'payment_reverse')),
        granted_by UUID NOT NULL REFERENCES staff_members(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (staff_id, permission)
      );
      CREATE INDEX IF NOT EXISTS idx_staff_permissions_staff ON staff_permissions(staff_id);

      CREATE TABLE IF NOT EXISTS invoices (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        invoice_number VARCHAR(40) NOT NULL UNIQUE,
        order_id UUID NOT NULL UNIQUE REFERENCES orders(id),
        currency_code VARCHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
        patient_snapshot JSONB NOT NULL,
        lab_snapshot JSONB NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'void')),
        issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        issued_by UUID NOT NULL REFERENCES staff_members(id),
        subtotal NUMERIC(14, 2) NOT NULL CHECK (subtotal >= 0),
        discount_total NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
        total NUMERIC(14, 2) NOT NULL CHECK (total >= 0),
        voided_at TIMESTAMPTZ,
        voided_by UUID REFERENCES staff_members(id),
        void_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (total = subtotal - discount_total),
        CHECK (discount_total <= subtotal),
        CHECK (
          (status = 'issued' AND voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR
          (status = 'void' AND voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_invoices_issued_at ON invoices(issued_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS invoice_items (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        invoice_id UUID NOT NULL REFERENCES invoices(id),
        order_item_id UUID NOT NULL UNIQUE REFERENCES order_items(id),
        position INT NOT NULL CHECK (position >= 0),
        description TEXT NOT NULL,
        quantity INT NOT NULL DEFAULT 1 CHECK (quantity = 1),
        unit_price NUMERIC(14, 2) NOT NULL CHECK (unit_price >= 0),
        discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
        discount_reason TEXT,
        line_total NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (invoice_id, position),
        CHECK (discount_amount <= unit_price),
        CHECK (line_total = unit_price - discount_amount),
        CHECK (discount_amount = 0 OR discount_reason IS NOT NULL)
      );

      CREATE TABLE IF NOT EXISTS invoice_adjustments (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        invoice_id UUID NOT NULL REFERENCES invoices(id),
        kind VARCHAR(10) NOT NULL CHECK (kind IN ('debit', 'credit')),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL CHECK (char_length(trim(reason)) > 0),
        recorded_by UUID NOT NULL REFERENCES staff_members(id),
        reverses_adjustment_id UUID UNIQUE REFERENCES invoice_adjustments(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_invoice_adjustments_invoice ON invoice_adjustments(invoice_id, created_at, id);

      CREATE TABLE IF NOT EXISTS payments (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        invoice_id UUID NOT NULL REFERENCES invoices(id),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        method VARCHAR(20) NOT NULL CHECK (method IN ('cash', 'bank_transfer', 'card', 'other')),
        external_reference VARCHAR(200),
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        recorded_by UUID NOT NULL REFERENCES staff_members(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id, received_at, id);
      CREATE INDEX IF NOT EXISTS idx_payments_received ON payments(received_at, id);

      CREATE TABLE IF NOT EXISTS payment_returns (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        payment_id UUID NOT NULL REFERENCES payments(id),
        kind VARCHAR(20) NOT NULL CHECK (kind IN ('refund', 'reversal')),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL CHECK (char_length(trim(reason)) > 0),
        method VARCHAR(20) NOT NULL CHECK (method IN ('cash', 'bank_transfer', 'card', 'other')),
        external_reference VARCHAR(200),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        recorded_by UUID NOT NULL REFERENCES staff_members(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_payment_returns_payment ON payment_returns(payment_id, occurred_at, id);
      CREATE INDEX IF NOT EXISTS idx_payment_returns_occurred ON payment_returns(occurred_at, id);

      CREATE TABLE IF NOT EXISTS receipts (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        receipt_number VARCHAR(40) NOT NULL UNIQUE,
        payment_id UUID UNIQUE REFERENCES payments(id),
        return_id UUID UNIQUE REFERENCES payment_returns(id),
        content_snapshot JSONB NOT NULL,
        issued_by UUID NOT NULL REFERENCES staff_members(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (((payment_id IS NOT NULL)::int + (return_id IS NOT NULL)::int) = 1)
      );

      CREATE TABLE IF NOT EXISTS idempotency_records (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        actor_id UUID NOT NULL REFERENCES staff_members(id),
        request_key VARCHAR(128) NOT NULL,
        operation VARCHAR(100) NOT NULL,
        request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
        resource_type VARCHAR(100) NOT NULL,
        resource_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (actor_id, request_key)
      );
      CREATE INDEX IF NOT EXISTS idx_idempotency_resource ON idempotency_records(resource_type, resource_id);
    `);

    // 9b. Administration (v0.5): explicit lab policy settings and session versions
    await client.query(`ALTER TABLE staff_members ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS lab_settings (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        singleton BOOLEAN NOT NULL DEFAULT TRUE UNIQUE,
        allow_self_review BOOLEAN NOT NULL DEFAULT FALSE,
        allow_partial_reports BOOLEAN NOT NULL DEFAULT TRUE,
        require_full_payment_for_delivery BOOLEAN NOT NULL DEFAULT FALSE,
        policies_confirmed_at TIMESTAMPTZ,
        policies_confirmed_by UUID REFERENCES staff_members(id),
        row_version BIGINT NOT NULL DEFAULT 1 CHECK (row_version > 0),
        updated_by UUID REFERENCES staff_members(id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ((policies_confirmed_at IS NULL) = (policies_confirmed_by IS NULL))
      );
    `);

    // Copy the effective v0.3/v0.4 deployment configuration into settings
    // exactly once. Later policy changes are made through the settings API.
    await client.query(
      `INSERT INTO lab_settings (allow_self_review, allow_partial_reports, require_full_payment_for_delivery)
       SELECT $1, $2, $3
       WHERE NOT EXISTS (SELECT 1 FROM lab_settings);`,
      [
        process.env.ALLOW_SELF_REVIEW === 'true',
        process.env.ALLOW_PARTIAL_RELEASE !== 'false',
        process.env.REQUIRE_FULL_PAYMENT_FOR_DELIVERY === 'true'
      ]
    );

    // 10. Audit Logs
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        staff_id UUID REFERENCES staff_members(id),
        action VARCHAR(100) NOT NULL,
        entity_type VARCHAR(50) NOT NULL,
        entity_id VARCHAR(50),
        details JSONB,
        outcome VARCHAR(20) NOT NULL DEFAULT 'success',
        ip_address VARCHAR(50),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS outcome VARCHAR(20) NOT NULL DEFAULT 'success';
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON audit_logs(staff_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs(action, created_at DESC);
    `);

    // 11. The lab administrator is intentionally all-powerful. Grant every
    // permission that exists, including permissions added after an upgrade.
    await client.query(`
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id
      FROM roles r
      CROSS JOIN permissions p
      WHERE r.name = 'lab_administrator'
      ON CONFLICT DO NOTHING;
    `);

    // 12. Apply the same superuser policy to staff holding the administrator
    // role, including installations upgraded from an earlier release. The
    // initial seed covers fresh installs; this covers container restarts.
    await client.query(`
      INSERT INTO staff_permissions (staff_id, permission, granted_by)
      SELECT sm.id, grants.permission, sm.id
      FROM staff_members sm
      JOIN staff_roles sr ON sr.staff_id = sm.id
      JOIN roles r ON r.id = sr.role_id
      CROSS JOIN (VALUES
        ('discount'), ('invoice_adjust'), ('refund'), ('payment_reverse')
      ) AS grants(permission)
      WHERE r.name = 'lab_administrator'
      ON CONFLICT DO NOTHING;
    `);

    await client.query('COMMIT');
    console.log('Database tables successfully created!');
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Migration failed:', error?.message || error);
    if (error?.detail) console.error('Detail:', error.detail);
    if (error?.hint) console.error('Hint:', error.hint);
    if (error?.position) console.error('Position:', error.position);
    if (error?.where) console.error('Where:', error.where);
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1]?.includes('migrate')) {
  runMigrations()
    .then(() => pool.end())
    .catch(async (error: any) => {
      // Log here as well: an immediate process.exit can swallow buffered
      // stderr on Windows, which previously hid the real migration failure.
      console.error('[Migration Error]', error?.message || error);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}
