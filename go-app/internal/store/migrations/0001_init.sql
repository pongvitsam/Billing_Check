-- Billing Check (Go) — SQLite schema. วันที่ = 'YYYY-MM-DD', เวลา = RFC3339 UTC, ตัวเลข Decimal = TEXT
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'USER',          -- ADMIN | USER | VIEWER
  active INTEGER NOT NULL DEFAULT 1,
  department TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  contract_no TEXT NOT NULL DEFAULT '',
  customer_contract_no TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  customer TEXT NOT NULL DEFAULT '',
  inspector TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  project_type TEXT NOT NULL DEFAULT 'nationwide',
  pea_nexus_phase TEXT NOT NULL DEFAULT '',
  life_years INTEGER NOT NULL DEFAULT 20,
  forecast_basis TEXT NOT NULL DEFAULT 'fee',
  company_share_method TEXT NOT NULL DEFAULT 'remainder',
  hidden_report_pages TEXT NOT NULL DEFAULT '[]',   -- JSON [int]
  meter_layout TEXT NOT NULL DEFAULT 'per_meter',
  stats_baht TEXT NOT NULL DEFAULT 'rate',
  vat_percent TEXT NOT NULL DEFAULT '7',
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE project_terms (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  pea_share_pct TEXT NOT NULL,
  company_share_pct TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (project_id, effective_from)
);

CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  pea_region TEXT NOT NULL DEFAULT '',
  kwp TEXT,
  kwp_actual TEXT,
  tariff_type TEXT NOT NULL DEFAULT '',
  service_start TEXT NOT NULL,
  first_period TEXT NOT NULL,
  read_day INTEGER NOT NULL DEFAULT 21,
  degradation_pct TEXT NOT NULL DEFAULT '0',
  sort_order INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_sites_project ON sites(project_id);

CREATE TABLE project_rates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  site_id TEXT REFERENCES sites(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  base_on_peak TEXT NOT NULL, base_off_peak TEXT NOT NULL, base_holiday TEXT NOT NULL,
  paid_on_peak TEXT NOT NULL, paid_off_peak TEXT NOT NULL, paid_holiday TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_rates_project ON project_rates(project_id, effective_from);

CREATE TABLE meters (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  meter_no TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  installed_at TEXT NOT NULL,
  removed_at TEXT,
  init_on_peak TEXT, init_off_peak TEXT, init_holiday TEXT,
  sort_order INTEGER NOT NULL DEFAULT 100,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_meters_site ON meters(site_id);

CREATE TABLE readings (
  id TEXT PRIMARY KEY,
  meter_id TEXT NOT NULL REFERENCES meters(id),
  period TEXT NOT NULL,
  on_peak TEXT NOT NULL, off_peak TEXT NOT NULL, holiday TEXT NOT NULL,
  is_reset INTEGER NOT NULL DEFAULT 0,
  is_problem INTEGER NOT NULL DEFAULT 0,
  old_final_on_peak TEXT, old_final_off_peak TEXT, old_final_holiday TEXT,
  new_start_on_peak TEXT, new_start_off_peak TEXT, new_start_holiday TEXT,
  prev_override_on_peak TEXT, prev_override_off_peak TEXT, prev_override_holiday TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (meter_id, period)
);
CREATE INDEX idx_readings_period ON readings(period);

CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  period TEXT NOT NULL,
  read_date TEXT,
  issue_date TEXT,
  company_doc_no TEXT NOT NULL DEFAULT '',
  company_kwh TEXT,
  company_amount TEXT,
  anomaly_confirmed INTEGER NOT NULL DEFAULT 0,
  anomaly_note TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  verified_by TEXT NOT NULL DEFAULT '',
  verified_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  header_overrides TEXT,                  -- JSON {key: value}
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (site_id, period)
);
CREATE INDEX idx_bills_period ON bills(period);

CREATE TABLE forecast_years (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  year_no INTEGER NOT NULL,
  kwh TEXT NOT NULL,
  baht TEXT NOT NULL,
  savings_baht TEXT, fee_baht TEXT, agency_baht TEXT,
  UNIQUE (site_id, year_no)
);

CREATE TABLE forecast_overrides (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  month_no INTEGER NOT NULL,
  kwh TEXT NOT NULL,
  baht TEXT,
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (site_id, month_no)
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_audit_at ON audit_log(at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
