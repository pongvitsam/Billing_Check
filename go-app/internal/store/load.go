package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

var ErrNotFound = errors.New("ไม่พบข้อมูล")

// ---------------------------------------------------------------- โครงการ

const projectCols = `id, code, name, full_name, contract_no, customer_contract_no, company, customer, inspector, department,
 project_type, pea_nexus_phase, life_years, life_months, forecast_basis, company_share_method, hidden_report_pages, meter_layout, stats_baht,
 vat_percent, active, notes, created_at, updated_at, tariff_type`

type scanner interface{ Scan(dest ...any) error }

func scanProject(r scanner) (*Project, error) {
	var p Project
	var hidden, vat, created, updated string
	var active int
	if err := r.Scan(&p.ID, &p.Code, &p.Name, &p.FullName, &p.ContractNo, &p.CustomerContractNo, &p.Company, &p.Customer, &p.Inspector, &p.Department,
		&p.ProjectType, &p.PeaNexusPhase, &p.LifeYears, &p.LifeMonths, &p.ForecastBasis, &p.CompanyShareMethod, &hidden, &p.MeterLayout, &p.StatsBaht,
		&vat, &active, &p.Notes, &created, &updated, &p.TariffType); err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(hidden), &p.HiddenReportPages)
	p.VatPercent = calc.D(vat)
	p.Active = active == 1
	p.CreatedAt, p.UpdatedAt = timeReq(created), timeReq(updated)
	return &p, nil
}

// ListProjects โครงการทั้งหมด (เรียงตามรหัส) พร้อมส่วนแบ่งและเรท
func (s *Store) ListProjects() ([]*Project, error) {
	return s.loadProjects(`SELECT ` + projectCols + ` FROM projects ORDER BY code`)
}

func (s *Store) GetProject(id string) (*Project, error) {
	ps, err := s.loadProjects(`SELECT `+projectCols+` FROM projects WHERE id=?`, id)
	if err != nil {
		return nil, err
	}
	if len(ps) == 0 {
		return nil, ErrNotFound
	}
	return ps[0], nil
}

func (s *Store) loadProjects(q string, args ...any) ([]*Project, error) {
	rows, err := s.DB.Query(q, args...)
	if err != nil {
		return nil, err
	}
	var out []*Project
	byID := map[string]*Project{}
	for rows.Next() {
		p, err := scanProject(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, p)
		byID[p.ID] = p
	}
	rows.Close()
	if len(out) == 0 {
		return out, nil
	}
	tr, err := s.DB.Query(`SELECT id, project_id, effective_from, pea_share_pct, company_share_pct, note FROM project_terms ORDER BY effective_from`)
	if err != nil {
		return nil, err
	}
	for tr.Next() {
		var t Term
		var ef, pea, co string
		if err := tr.Scan(&t.ID, &t.ProjectID, &ef, &pea, &co, &t.Note); err != nil {
			tr.Close()
			return nil, err
		}
		t.EffectiveFrom, t.PeaSharePct, t.CompanySharePct = dateReq(ef), calc.D(pea), calc.D(co)
		if p := byID[t.ProjectID]; p != nil {
			p.Terms = append(p.Terms, t)
		}
	}
	tr.Close()
	rr, err := s.DB.Query(`SELECT id, project_id, site_id, effective_from, base_on_peak, base_off_peak, base_holiday, paid_on_peak, paid_off_peak, paid_holiday, note FROM project_rates ORDER BY effective_from`)
	if err != nil {
		return nil, err
	}
	for rr.Next() {
		var r Rate
		var site sql.NullString
		var ef, b1, b2, b3, p1, p2, p3 string
		if err := rr.Scan(&r.ID, &r.ProjectID, &site, &ef, &b1, &b2, &b3, &p1, &p2, &p3, &r.Note); err != nil {
			rr.Close()
			return nil, err
		}
		r.SiteID = strN(site)
		r.EffectiveFrom = dateReq(ef)
		r.Base = calc.Tou{On: calc.D(b1), Off: calc.D(b2), Hol: calc.D(b3)}
		r.Paid = calc.Tou{On: calc.D(p1), Off: calc.D(p2), Hol: calc.D(p3)}
		if p := byID[r.ProjectID]; p != nil {
			p.Rates = append(p.Rates, r)
		}
	}
	rr.Close()
	return out, nil
}

// ---------------------------------------------------------------- สถานที่ (โหลดครบทุกอย่างสำหรับคำนวณ)

const siteCols = `id, project_id, code, name, pea_region, kwp, kwp_actual, tariff_type, service_start, first_period, read_day,
 degradation_pct, sort_order, active, notes, created_at, updated_at, doc_aggregate`

func scanSite(r scanner) (*Site, error) {
	var s Site
	var kwp, kwpA sql.NullString
	var ss, deg, created, updated string
	var active, docAgg int
	if err := r.Scan(&s.ID, &s.ProjectID, &s.Code, &s.Name, &s.PeaRegion, &kwp, &kwpA, &s.TariffType, &ss, &s.FirstPeriod, &s.ReadDay,
		&deg, &s.SortOrder, &active, &s.Notes, &created, &updated, &docAgg); err != nil {
		return nil, err
	}
	s.Kwp, s.KwpActual = decN(kwp), decN(kwpA)
	s.ServiceStart = dateReq(ss)
	s.DegradationPct = calc.D(deg)
	s.Active = active == 1
	s.DocAggregate = docAgg == 1
	s.CreatedAt, s.UpdatedAt = timeReq(created), timeReq(updated)
	return &s, nil
}

// GetSite สถานที่เดี่ยว ๆ (ไม่รวมมิเตอร์/บิล)
func (s *Store) GetSite(id string) (*Site, error) {
	site, err := scanSite(s.DB.QueryRow(`SELECT `+siteCols+` FROM sites WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return site, err
}

// LoadSite โหลดสถานที่พร้อมโครงการ มิเตอร์ เลขอ่าน บิล ประมาณการ
func (s *Store) LoadSite(id string) (*Site, error) {
	ss, err := s.loadSites(`WHERE id=?`, id)
	if err != nil {
		return nil, err
	}
	if len(ss) == 0 {
		return nil, ErrNotFound
	}
	return ss[0], nil
}

// LoadProjectSites ทุกสถานที่ของโครงการ (เรียง sortOrder, name) ในไม่กี่คำสั่ง SQL
func (s *Store) LoadProjectSites(projectID string) ([]*Site, error) {
	return s.loadSites(`WHERE project_id=?`, projectID)
}

func (s *Store) loadSites(where string, args ...any) ([]*Site, error) {
	rows, err := s.DB.Query(`SELECT `+siteCols+` FROM sites `+where+` ORDER BY sort_order, name`, args...)
	if err != nil {
		return nil, err
	}
	var sites []*Site
	for rows.Next() {
		st, err := scanSite(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		sites = append(sites, st)
	}
	rows.Close()
	if len(sites) == 0 {
		return sites, nil
	}
	byID := map[string]*Site{}
	projIDs := map[string]bool{}
	for _, st := range sites {
		byID[st.ID] = st
		projIDs[st.ProjectID] = true
	}
	// โครงการ
	projs := map[string]*Project{}
	all, err := s.ListProjects()
	if err != nil {
		return nil, err
	}
	for _, p := range all {
		if projIDs[p.ID] {
			projs[p.ID] = p
		}
	}
	siteFilter := " WHERE site_id IN (" + placeholders(len(sites)) + ")"
	siteArgs := make([]any, len(sites))
	for i, st := range sites {
		st.Project = projs[st.ProjectID]
		siteArgs[i] = st.ID
	}

	// มิเตอร์
	meterByID := map[string]*Meter{}
	mr, err := s.DB.Query(`SELECT id, site_id, meter_no, name, installed_at, removed_at, init_on_peak, init_off_peak, init_holiday, sort_order, notes, created_at, updated_at
		FROM meters`+siteFilter+` ORDER BY sort_order, meter_no`, siteArgs...)
	if err != nil {
		return nil, err
	}
	for mr.Next() {
		var m Meter
		var inst, created, updated string
		var rem, i1, i2, i3 sql.NullString
		if err := mr.Scan(&m.ID, &m.SiteID, &m.MeterNo, &m.Name, &inst, &rem, &i1, &i2, &i3, &m.SortOrder, &m.Notes, &created, &updated); err != nil {
			mr.Close()
			return nil, err
		}
		m.InstalledAt, m.RemovedAt = dateReq(inst), dateN(rem)
		m.Init = TouN{decN(i1), decN(i2), decN(i3)}
		m.CreatedAt, m.UpdatedAt = timeReq(created), timeReq(updated)
		mm := m
		meterByID[m.ID] = &mm
		byID[m.SiteID].Meters = append(byID[m.SiteID].Meters, &mm)
	}
	mr.Close()

	// เลขอ่าน
	if len(meterByID) > 0 {
		mids := make([]any, 0, len(meterByID))
		for id := range meterByID {
			mids = append(mids, id)
		}
		// แบ่งเป็นก้อนเพื่อไม่ชนข้อจำกัดจำนวนพารามิเตอร์
		for start := 0; start < len(mids); start += 500 {
			end := start + 500
			if end > len(mids) {
				end = len(mids)
			}
			chunk := mids[start:end]
			rr, err := s.DB.Query(`SELECT `+readingCols+` FROM readings WHERE meter_id IN (`+placeholders(len(chunk))+`) ORDER BY period`, chunk...)
			if err != nil {
				return nil, err
			}
			for rr.Next() {
				r, err := scanReading(rr)
				if err != nil {
					rr.Close()
					return nil, err
				}
				if m := meterByID[r.MeterID]; m != nil {
					m.Readings = append(m.Readings, r)
				}
			}
			rr.Close()
		}
	}

	// บิล
	br, err := s.DB.Query(`SELECT `+billCols+` FROM bills`+siteFilter+` ORDER BY period`, siteArgs...)
	if err != nil {
		return nil, err
	}
	for br.Next() {
		b, err := scanBill(br)
		if err != nil {
			br.Close()
			return nil, err
		}
		byID[b.SiteID].Bills = append(byID[b.SiteID].Bills, b)
	}
	br.Close()

	// ประมาณการ
	fr, err := s.DB.Query(`SELECT id, site_id, year_no, kwh, baht, savings_baht, fee_baht, agency_baht FROM forecast_years`+siteFilter+` ORDER BY year_no`, siteArgs...)
	if err != nil {
		return nil, err
	}
	for fr.Next() {
		var f ForecastYear
		var kwh, baht string
		var a, b, c sql.NullString
		if err := fr.Scan(&f.ID, &f.SiteID, &f.YearNo, &kwh, &baht, &a, &b, &c); err != nil {
			fr.Close()
			return nil, err
		}
		f.Kwh, f.Baht, f.SavingsBaht, f.FeeBaht, f.AgencyBaht = calc.D(kwh), calc.D(baht), decN(a), decN(b), decN(c)
		byID[f.SiteID].ForecastYears = append(byID[f.SiteID].ForecastYears, f)
	}
	fr.Close()
	or, err := s.DB.Query(`SELECT id, site_id, month_no, kwh, baht, note FROM forecast_overrides`+siteFilter+` ORDER BY month_no`, siteArgs...)
	if err != nil {
		return nil, err
	}
	for or.Next() {
		var o ForecastOverride
		var kwh string
		var baht sql.NullString
		if err := or.Scan(&o.ID, &o.SiteID, &o.MonthNo, &kwh, &baht, &o.Note); err != nil {
			or.Close()
			return nil, err
		}
		o.Kwh, o.Baht = calc.D(kwh), decN(baht)
		byID[o.SiteID].ForecastOverrides = append(byID[o.SiteID].ForecastOverrides, o)
	}
	or.Close()
	return sites, nil
}

func placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimSuffix(strings.Repeat("?,", n), ",")
}

const readingCols = `id, meter_id, period, on_peak, off_peak, holiday, is_reset, is_problem,
 old_final_on_peak, old_final_off_peak, old_final_holiday, new_start_on_peak, new_start_off_peak, new_start_holiday,
 prev_override_on_peak, prev_override_off_peak, prev_override_holiday, note, created_by, updated_by, created_at, updated_at`

func scanReading(r scanner) (*Reading, error) {
	var x Reading
	var on, off, hol, created, updated string
	var reset, prob int
	var o1, o2, o3, n1, n2, n3, p1, p2, p3 sql.NullString
	if err := r.Scan(&x.ID, &x.MeterID, &x.Period, &on, &off, &hol, &reset, &prob, &o1, &o2, &o3, &n1, &n2, &n3, &p1, &p2, &p3,
		&x.Note, &x.CreatedBy, &x.UpdatedBy, &created, &updated); err != nil {
		return nil, err
	}
	x.Latest = calc.Tou{On: calc.D(on), Off: calc.D(off), Hol: calc.D(hol)}
	x.IsReset, x.IsProblem = reset == 1, prob == 1
	x.OldFinal = TouN{decN(o1), decN(o2), decN(o3)}
	x.NewStart = TouN{decN(n1), decN(n2), decN(n3)}
	x.PrevOverride = TouN{decN(p1), decN(p2), decN(p3)}
	x.CreatedAt, x.UpdatedAt = timeReq(created), timeReq(updated)
	return &x, nil
}

const billCols = `id, site_id, period, read_date, issue_date, company_doc_no, company_kwh, company_amount, anomaly_confirmed, anomaly_note,
 verified, verified_by, verified_at, note, header_overrides, updated_by, created_at, updated_at`

func scanBill(r scanner) (*Bill, error) {
	var b Bill
	var rd, isd, ck, ca, va, ho sql.NullString
	var ac, ver int
	var created, updated string
	if err := r.Scan(&b.ID, &b.SiteID, &b.Period, &rd, &isd, &b.CompanyDocNo, &ck, &ca, &ac, &b.AnomalyNote, &ver, &b.VerifiedBy, &va,
		&b.Note, &ho, &b.UpdatedBy, &created, &updated); err != nil {
		return nil, err
	}
	b.ReadDate, b.IssueDate = dateN(rd), dateN(isd)
	b.CompanyKwh, b.CompanyAmount = decN(ck), decN(ca)
	b.AnomalyConfirmed, b.Verified = ac == 1, ver == 1
	b.VerifiedAt = timeN(va)
	if ho.Valid && ho.String != "" {
		m := map[string]any{}
		if json.Unmarshal([]byte(ho.String), &m) == nil {
			b.HeaderOverrides = map[string]string{}
			for _, f := range calc.HeaderFields {
				if v, ok := m[f.Key].(string); ok && strings.TrimSpace(v) != "" {
					b.HeaderOverrides[f.Key] = v
				}
			}
		}
	}
	b.CreatedAt, b.UpdatedAt = timeReq(created), timeReq(updated)
	return &b, nil
}

// SiteCtx นามแฝงไว้ให้ชื่อสื่อความหมาย
type SiteCtx = Site

// ---------------------------------------------------------------- ผู้ใช้

const userCols = `id, username, display_name, password_hash, role, active, department, created_at`

func scanUser(r scanner) (*User, error) {
	var u User
	var role, created string
	var active int
	if err := r.Scan(&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &role, &active, &u.Department, &created); err != nil {
		return nil, err
	}
	u.Role, u.Active, u.CreatedAt = Role(role), active == 1, timeReq(created)
	return &u, nil
}

func (s *Store) UserByID(id string) (*User, error) {
	u, err := scanUser(s.DB.QueryRow(`SELECT `+userCols+` FROM users WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return u, err
}

func (s *Store) UserByUsername(name string) (*User, error) {
	u, err := scanUser(s.DB.QueryRow(`SELECT `+userCols+` FROM users WHERE username=?`, strings.TrimSpace(name)))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return u, err
}

func (s *Store) ListUsers() ([]*User, error) {
	rows, err := s.DB.Query(`SELECT ` + userCols + ` FROM users ORDER BY username`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, nil
}

func (s *Store) CreateUser(username, display, hash string, role Role, department string) (*User, error) {
	id := NewID()
	_, err := s.DB.Exec(`INSERT INTO users(id, username, display_name, password_hash, role, active, department, created_at) VALUES (?,?,?,?,?,1,?,?)`,
		id, strings.TrimSpace(username), display, hash, string(role), department, Now())
	if err != nil {
		return nil, err
	}
	return s.UserByID(id)
}

func (s *Store) CountUsers() (n int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&n)
	return
}

// ---------------------------------------------------------------- ตั้งค่า / audit

func (s *Store) Setting(key string) (string, bool) {
	var v string
	if err := s.DB.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&v); err != nil {
		return "", false
	}
	return v, true
}

func (s *Store) SettingOr(key, def string) string {
	if v, ok := s.Setting(key); ok {
		return v
	}
	return def
}

func (s *Store) SetSetting(key, value string) error {
	_, err := s.DB.Exec(`INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

func (s *Store) DeleteSetting(key string) error {
	_, err := s.DB.Exec(`DELETE FROM settings WHERE key=?`, key)
	return err
}

// Audit บันทึกประวัติการแก้ไข (old/new เป็นค่าอะไรก็ได้ที่แปลงเป็น JSON ได้)
func (s *Store) Audit(u *User, entity, entityID, action, detail string, oldV, newV any) {
	enc := func(v any) any {
		if v == nil {
			return nil
		}
		b, err := json.Marshal(v)
		if err != nil {
			return nil
		}
		return string(b)
	}
	var uid any
	name := "system"
	if u != nil {
		uid, name = u.ID, u.Username
	}
	_, _ = s.DB.Exec(`INSERT INTO audit_log(id, at, user_id, username, entity, entity_id, action, detail, old_value, new_value) VALUES (?,?,?,?,?,?,?,?,?,?)`,
		NewID(), Now(), uid, name, entity, entityID, action, detail, enc(oldV), enc(newV))
}

func (s *Store) Departments() ([]string, error) {
	rows, err := s.DB.Query(`SELECT department FROM users UNION SELECT department FROM projects`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var d string
		if rows.Scan(&d) == nil && strings.TrimSpace(d) != "" {
			out = append(out, strings.TrimSpace(d))
		}
	}
	sortStrings(out)
	return out, nil
}
