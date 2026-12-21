package store

import (
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

// ส่วนเขียน/อ่านเฉพาะของหน้า โครงการ / สถานที่ / มิเตอร์ / เรท / ประมาณการ
// หมายเหตุ: ฐานข้อมูลเปิดการเชื่อมต่อเดียว — ภายใน Tx ห้ามเรียก s.DB / s.Audit (จะค้าง) ให้ใช้ tx เท่านั้น

// ProjectListRow รายการโครงการ + จำนวนสถานที่/มิเตอร์
type ProjectListRow struct {
	*Project
	SiteCount, MeterCount int
}

func (s *Store) ListProjectListRows() ([]ProjectListRow, error) {
	ps, err := s.ListProjects()
	if err != nil {
		return nil, err
	}
	type cnt struct{ sites, meters int }
	counts := map[string]cnt{}
	rows, err := s.DB.Query(`SELECT s.project_id, COUNT(DISTINCT s.id), COUNT(m.id) FROM sites s LEFT JOIN meters m ON m.site_id = s.id GROUP BY s.project_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var c cnt
		if err := rows.Scan(&id, &c.sites, &c.meters); err != nil {
			return nil, err
		}
		counts[id] = c
	}
	out := make([]ProjectListRow, len(ps))
	for i, p := range ps {
		c := counts[p.ID]
		out[i] = ProjectListRow{p, c.sites, c.meters}
	}
	return out, nil
}

// SiteOverview สถานที่ + มิเตอร์ (ย่อ) + จำนวนปีประมาณการที่กรอกแล้ว
type SiteOverview struct {
	*Site
	MeterList     []*Meter
	ForecastCount int
}

func (s *Store) ProjectSiteOverviews(projectID string) ([]SiteOverview, error) {
	rows, err := s.DB.Query(`SELECT `+siteCols+` FROM sites WHERE project_id=? ORDER BY sort_order, name`, projectID)
	if err != nil {
		return nil, err
	}
	var out []SiteOverview
	idx := map[string]int{}
	for rows.Next() {
		st, err := scanSite(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		idx[st.ID] = len(out)
		out = append(out, SiteOverview{Site: st})
	}
	rows.Close()
	if len(out) == 0 {
		return out, nil
	}
	mr, err := s.DB.Query(`SELECT m.site_id, m.meter_no, m.name, m.removed_at FROM meters m JOIN sites s ON s.id = m.site_id WHERE s.project_id=? ORDER BY m.sort_order, m.meter_no`, projectID)
	if err != nil {
		return nil, err
	}
	for mr.Next() {
		var sid string
		var m Meter
		var rem sql.NullString
		if err := mr.Scan(&sid, &m.MeterNo, &m.Name, &rem); err != nil {
			mr.Close()
			return nil, err
		}
		m.RemovedAt = dateN(rem)
		if i, ok := idx[sid]; ok {
			mm := m
			out[i].MeterList = append(out[i].MeterList, &mm)
		}
	}
	mr.Close()
	fr, err := s.DB.Query(`SELECT f.site_id, COUNT(*) FROM forecast_years f JOIN sites s ON s.id = f.site_id WHERE s.project_id=? GROUP BY f.site_id`, projectID)
	if err != nil {
		return nil, err
	}
	for fr.Next() {
		var sid string
		var n int
		if err := fr.Scan(&sid, &n); err != nil {
			fr.Close()
			return nil, err
		}
		if i, ok := idx[sid]; ok {
			out[i].ForecastCount = n
		}
	}
	fr.Close()
	return out, nil
}

// ---------------------------------------------------------------- ชนิดข้อมูลนำเข้า

type ProjectEdit struct {
	Name, FullName, ContractNo, CustomerContractNo, Company, Customer, Inspector, Department string
	ProjectType, PeaNexusPhase, ForecastBasis, CompanyShareMethod                            string
	LifeYears, LifeMonths                                                                    int
	Active                                                                                   bool
	Notes                                                                                    string
	// TariffType ประเภทอัตราของโครงการ: บันทึกที่โครงการ และ (เมื่อเปลี่ยน) ปรับให้ทุกสถานที่ในโครงการตรงกัน
	TariffType string
	// ตั้งค่าใบสรุป (ใช้เมื่อ SetReport = true)
	SetReport         bool
	HiddenReportPages []int
	MeterLayout       string
	StatsBaht         string
}

type SiteEdit struct {
	ProjectID, Code, Name, PeaRegion string
	Kwp, KwpActual                   *calc.Dec
	TariffType                       string
	ServiceStart                     time.Time
	FirstPeriod                      string
	ReadDay                          int
	DegradationPct                   calc.Dec
	SortOrder                        int
	Active                           bool
	Notes                            string
	DocAggregate                     bool
}

type NewMeter struct{ MeterNo, Name string }

type ForecastYearRow struct {
	YearNo               int
	Kwh, Baht            calc.Dec
	Savings, Fee, Agency *calc.Dec
}

type RateEdit struct {
	Base, Paid calc.Tou
	Note       string
}

type TermEdit struct {
	Pea, Company calc.Dec
	Note         string
}

type MeterEdit struct {
	SiteID, MeterNo, Name string
	InstalledAt           time.Time
	RemovedAt             *time.Time
	Init                  TouN
	SortOrder             int
	Notes                 string
}

// ---------------------------------------------------------------- ตัวช่วยใน transaction

func pjInsertSite(tx *sql.Tx, si SiteEdit) (string, error) {
	id, now := NewID(), Now()
	_, err := tx.Exec(`INSERT INTO sites(id, project_id, code, name, pea_region, kwp, kwp_actual, tariff_type, service_start, first_period, read_day, degradation_pct, sort_order, active, notes, doc_aggregate, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, si.ProjectID, si.Code, si.Name, si.PeaRegion, DecArg(si.Kwp), DecArg(si.KwpActual), si.TariffType, calc.Ymd(si.ServiceStart), si.FirstPeriod,
		si.ReadDay, si.DegradationPct.String(), si.SortOrder, b2i(si.Active), si.Notes, b2i(si.DocAggregate), now, now)
	return id, err
}

func pjInsertMeters(tx *sql.Tx, siteID string, installed time.Time, ms []NewMeter) error {
	now := Now()
	for i, m := range ms {
		if _, err := tx.Exec(`INSERT INTO meters(id, site_id, meter_no, name, installed_at, init_on_peak, init_off_peak, init_holiday, sort_order, notes, created_at, updated_at)
			VALUES (?,?,?,?,?,'0','0','0',?,'',?,?)`, NewID(), siteID, m.MeterNo, m.Name, calc.Ymd(installed), (i+1)*10, now, now); err != nil {
			return err
		}
	}
	return nil
}

func pjInsertForecast(tx *sql.Tx, siteID string, rows []ForecastYearRow) error {
	for _, r := range rows {
		if _, err := tx.Exec(`INSERT INTO forecast_years(id, site_id, year_no, kwh, baht, savings_baht, fee_baht, agency_baht) VALUES (?,?,?,?,?,?,?,?)`,
			NewID(), siteID, r.YearNo, r.Kwh.String(), r.Baht.String(), DecArg(r.Savings), DecArg(r.Fee), DecArg(r.Agency)); err != nil {
			return err
		}
	}
	return nil
}

func pjInsertRate(tx *sql.Tx, projectID string, siteID *string, from time.Time, r RateEdit) (string, error) {
	id := NewID()
	var sid any
	if siteID != nil && *siteID != "" {
		sid = *siteID
	}
	_, err := tx.Exec(`INSERT INTO project_rates(id, project_id, site_id, effective_from, base_on_peak, base_off_peak, base_holiday, paid_on_peak, paid_off_peak, paid_holiday, note, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, projectID, sid, calc.Ymd(from),
		r.Base.On.String(), r.Base.Off.String(), r.Base.Hol.String(), r.Paid.On.String(), r.Paid.Off.String(), r.Paid.Hol.String(), r.Note, Now())
	return id, err
}

// ---------------------------------------------------------------- สร้าง

// CreateProject สร้างโครงการใหม่พร้อมส่วนแบ่ง เรท และสถานที่แรก (ทั้งหมดใน transaction เดียว)
func (s *Store) CreateProject(code string, info ProjectEdit, effectiveFrom time.Time, term TermEdit, rate RateEdit, site SiteEdit, meters []NewMeter, fc []ForecastYearRow) (projectID, siteID string, err error) {
	projectID = NewID()
	err = s.Tx(func(tx *sql.Tx) error {
		now := Now()
		hidden := info.HiddenReportPages
		if hidden == nil {
			hidden = []int{}
		}
		if _, e := tx.Exec(`INSERT INTO projects(id, code, name, full_name, contract_no, customer_contract_no, company, customer, inspector, department, project_type, pea_nexus_phase, life_years, life_months, forecast_basis, company_share_method, hidden_report_pages, meter_layout, stats_baht, vat_percent, active, notes, created_at, updated_at, tariff_type)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			projectID, code, info.Name, info.FullName, info.ContractNo, info.CustomerContractNo, info.Company, info.Customer, info.Inspector, info.Department,
			info.ProjectType, info.PeaNexusPhase, info.LifeYears, info.LifeMonths, info.ForecastBasis, info.CompanyShareMethod, pjJSONInts(hidden), pjOr(info.MeterLayout, "per_meter"), pjOr(info.StatsBaht, "rate"),
			"7", b2i(info.Active), info.Notes, now, now, pjOr(info.TariffType, "3.2.2")); e != nil {
			return e
		}
		if _, e := tx.Exec(`INSERT INTO project_terms(id, project_id, effective_from, pea_share_pct, company_share_pct, note, created_at) VALUES (?,?,?,?,?,?,?)`,
			NewID(), projectID, calc.Ymd(effectiveFrom), term.Pea.String(), term.Company.String(), term.Note, now); e != nil {
			return e
		}
		if _, e := pjInsertRate(tx, projectID, nil, effectiveFrom, rate); e != nil {
			return e
		}
		site.ProjectID, site.SortOrder = projectID, 10
		sid, e := pjInsertSite(tx, site)
		if e != nil {
			return e
		}
		siteID = sid
		if e := pjInsertMeters(tx, sid, site.ServiceStart, meters); e != nil {
			return e
		}
		return pjInsertForecast(tx, sid, fc)
	})
	return
}

// AddSite เพิ่มสถานที่ในโครงการเดิม (rate != nil = เรทเฉพาะสถานที่ มีผลตั้งแต่วันเริ่มให้บริการ)
func (s *Store) AddSite(projectID string, site SiteEdit, autoSort bool, meters []NewMeter, fc []ForecastYearRow, rate *RateEdit) (siteID string, err error) {
	err = s.Tx(func(tx *sql.Tx) error {
		site.ProjectID = projectID
		if autoSort {
			var mx int
			if e := tx.QueryRow(`SELECT COALESCE(MAX(sort_order),0) FROM sites WHERE project_id=?`, projectID).Scan(&mx); e != nil {
				return e
			}
			site.SortOrder = mx + 10
		}
		sid, e := pjInsertSite(tx, site)
		if e != nil {
			return e
		}
		siteID = sid
		if e := pjInsertMeters(tx, sid, site.ServiceStart, meters); e != nil {
			return e
		}
		if e := pjInsertForecast(tx, sid, fc); e != nil {
			return e
		}
		if rate != nil {
			if _, e := pjInsertRate(tx, projectID, &sid, site.ServiceStart, *rate); e != nil {
				return e
			}
		}
		return nil
	})
	return
}

// ---------------------------------------------------------------- แก้โครงการ

// UpdateProject แก้ข้อมูลโครงการ; keepDepartment = ไม่เปลี่ยนแผนก (ผู้ใช้ทั่วไป)
// ถ้าเปลี่ยนคอลัมน์ที่ใช้เทียบประมาณการ จะคำนวณ baht ของทุกปีใหม่จากคอลัมน์ที่เก็บไว้ — คืนข้อความหมายเหตุ
func (s *Store) UpdateProject(id string, info ProjectEdit, keepDepartment bool) (note string, err error) {
	err = s.Tx(func(tx *sql.Tx) error {
		var oldBasis, oldTariff string
		if e := tx.QueryRow(`SELECT forecast_basis, tariff_type FROM projects WHERE id=?`, id).Scan(&oldBasis, &oldTariff); e != nil {
			if errors.Is(e, sql.ErrNoRows) {
				return ErrNotFound
			}
			return e
		}
		q := `UPDATE projects SET name=?, full_name=?, contract_no=?, customer_contract_no=?, company=?, customer=?, inspector=?, project_type=?, pea_nexus_phase=?, forecast_basis=?, company_share_method=?, life_years=?, life_months=?, active=?, notes=?, updated_at=?, tariff_type=?`
		args := []any{info.Name, info.FullName, info.ContractNo, info.CustomerContractNo, info.Company, info.Customer, info.Inspector, info.ProjectType, info.PeaNexusPhase,
			info.ForecastBasis, info.CompanyShareMethod, info.LifeYears, info.LifeMonths, b2i(info.Active), info.Notes, Now(), pjOr(info.TariffType, "3.2.2")}
		if !keepDepartment {
			q += `, department=?`
			args = append(args, info.Department)
		}
		if info.SetReport {
			hidden := info.HiddenReportPages
			if hidden == nil {
				hidden = []int{}
			}
			q += `, hidden_report_pages=?, meter_layout=?, stats_baht=?`
			args = append(args, pjJSONInts(hidden), info.MeterLayout, info.StatsBaht)
		}
		q += ` WHERE id=?`
		args = append(args, id)
		if _, e := tx.Exec(q, args...); e != nil {
			return e
		}
		// เปลี่ยนประเภทอัตราที่โครงการ → ปรับทุกสถานที่ในโครงการให้ตรงกัน
		if nt := pjOr(info.TariffType, "3.2.2"); nt != oldTariff {
			if _, e := tx.Exec(`UPDATE sites SET tariff_type=?, updated_at=? WHERE project_id=?`, nt, Now(), id); e != nil {
				return e
			}
		}
		if oldBasis != info.ForecastBasis {
			col := "fee_baht"
			if info.ForecastBasis == "savings" {
				col = "savings_baht"
			}
			sub := `site_id IN (SELECT id FROM sites WHERE project_id=?)`
			var total, missing int
			_ = tx.QueryRow(`SELECT COUNT(*) FROM forecast_years WHERE `+sub, id).Scan(&total)
			_ = tx.QueryRow(`SELECT COUNT(*) FROM forecast_years WHERE `+sub+` AND `+col+` IS NULL`, id).Scan(&missing)
			if _, e := tx.Exec(`UPDATE forecast_years SET baht = `+col+` WHERE `+sub+` AND `+col+` IS NOT NULL`, id); e != nil {
				return e
			}
			if missing > 0 {
				note = " — " + strconv.Itoa(missing) + " ปีไม่มีข้อมูลคอลัมน์ใหม่ ยังใช้ค่าเดิม (กรอกเพิ่มในหน้าสถานที่)"
			} else {
				note = " — คำนวณประมาณการใหม่ " + strconv.Itoa(total) + " ปีแล้ว"
			}
		}
		return nil
	})
	return
}

// UpdateSiteBasics แก้เขต กฟภ. / kWp ของสถานที่
func (s *Store) UpdateSiteBasics(siteID, region string, kwp, kwpActual *calc.Dec) error {
	_, err := s.DB.Exec(`UPDATE sites SET pea_region=?, kwp=?, kwp_actual=?, updated_at=? WHERE id=?`, region, DecArg(kwp), DecArg(kwpActual), Now(), siteID)
	return err
}

// UpdateSite แก้ข้อมูลสถานที่ทั้งหมด
func (s *Store) UpdateSite(id string, si SiteEdit) error {
	_, err := s.DB.Exec(`UPDATE sites SET code=?, name=?, pea_region=?, kwp=?, kwp_actual=?, tariff_type=?, service_start=?, first_period=?, read_day=?, degradation_pct=?, sort_order=?, active=?, notes=?, doc_aggregate=?, updated_at=? WHERE id=?`,
		si.Code, si.Name, si.PeaRegion, DecArg(si.Kwp), DecArg(si.KwpActual), si.TariffType, calc.Ymd(si.ServiceStart), si.FirstPeriod, si.ReadDay,
		si.DegradationPct.String(), si.SortOrder, b2i(si.Active), si.Notes, b2i(si.DocAggregate), Now(), id)
	return err
}

// ---------------------------------------------------------------- ส่วนแบ่ง / เรท

func (s *Store) LoadTermRow(id string) (*Term, error) {
	var t Term
	var ef, pea, co string
	err := s.DB.QueryRow(`SELECT id, project_id, effective_from, pea_share_pct, company_share_pct, note FROM project_terms WHERE id=?`, id).Scan(&t.ID, &t.ProjectID, &ef, &pea, &co, &t.Note)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	t.EffectiveFrom, t.PeaSharePct, t.CompanySharePct = dateReq(ef), calc.D(pea), calc.D(co)
	return &t, nil
}

func (s *Store) UpdateTerm(id string, t TermEdit) error {
	_, err := s.DB.Exec(`UPDATE project_terms SET pea_share_pct=?, company_share_pct=?, note=? WHERE id=?`, t.Pea.String(), t.Company.String(), t.Note, id)
	return err
}

func (s *Store) CountTerms(projectID string) (n int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM project_terms WHERE project_id=?`, projectID).Scan(&n)
	return
}

// FirstServiceStart วันเริ่มให้บริการของสถานที่แรกสุดในโครงการ
func (s *Store) FirstServiceStart(projectID string) (time.Time, bool) {
	var v sql.NullString
	_ = s.DB.QueryRow(`SELECT MIN(service_start) FROM sites WHERE project_id=?`, projectID).Scan(&v)
	if !v.Valid {
		return time.Time{}, false
	}
	return dateReq(v.String), true
}

func (s *Store) InsertTerm(projectID string, from time.Time, t TermEdit) (string, error) {
	id := NewID()
	_, err := s.DB.Exec(`INSERT INTO project_terms(id, project_id, effective_from, pea_share_pct, company_share_pct, note, created_at) VALUES (?,?,?,?,?,?,?)`,
		id, projectID, calc.Ymd(from), t.Pea.String(), t.Company.String(), t.Note, Now())
	return id, err
}

func (s *Store) LoadRateRow(id string) (*Rate, error) {
	var r Rate
	var site sql.NullString
	var ef, b1, b2, b3, p1, p2, p3 string
	err := s.DB.QueryRow(`SELECT id, project_id, site_id, effective_from, base_on_peak, base_off_peak, base_holiday, paid_on_peak, paid_off_peak, paid_holiday, note FROM project_rates WHERE id=?`, id).
		Scan(&r.ID, &r.ProjectID, &site, &ef, &b1, &b2, &b3, &p1, &p2, &p3, &r.Note)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	r.SiteID = strN(site)
	r.EffectiveFrom = dateReq(ef)
	r.Base = calc.Tou{On: calc.D(b1), Off: calc.D(b2), Hol: calc.D(b3)}
	r.Paid = calc.Tou{On: calc.D(p1), Off: calc.D(p2), Hol: calc.D(p3)}
	return &r, nil
}

func (s *Store) AddRate(projectID string, siteID *string, from time.Time, r RateEdit) (string, error) {
	var id string
	err := s.Tx(func(tx *sql.Tx) error {
		var e error
		id, e = pjInsertRate(tx, projectID, siteID, from, r)
		return e
	})
	return id, err
}

func (s *Store) UpdateRate(id string, r RateEdit) error {
	_, err := s.DB.Exec(`UPDATE project_rates SET base_on_peak=?, base_off_peak=?, base_holiday=?, paid_on_peak=?, paid_off_peak=?, paid_holiday=?, note=? WHERE id=?`,
		r.Base.On.String(), r.Base.Off.String(), r.Base.Hol.String(), r.Paid.On.String(), r.Paid.Off.String(), r.Paid.Hol.String(), r.Note, id)
	return err
}

// CountProjectWideRates จำนวนเรททั้งโครงการ (ไม่ผูกสถานที่) ยกเว้น id ที่ระบุ
func (s *Store) CountProjectWideRates(projectID, exceptID string) (n int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM project_rates WHERE project_id=? AND site_id IS NULL AND id<>?`, projectID, exceptID).Scan(&n)
	return
}

func (s *Store) DeleteRate(id string) error {
	_, err := s.DB.Exec(`DELETE FROM project_rates WHERE id=?`, id)
	return err
}

// ---------------------------------------------------------------- มิเตอร์

func (s *Store) LoadMeterRow(id string) (*Meter, error) {
	var m Meter
	var inst, created, updated string
	var rem, i1, i2, i3 sql.NullString
	err := s.DB.QueryRow(`SELECT id, site_id, meter_no, name, installed_at, removed_at, init_on_peak, init_off_peak, init_holiday, sort_order, notes, created_at, updated_at FROM meters WHERE id=?`, id).
		Scan(&m.ID, &m.SiteID, &m.MeterNo, &m.Name, &inst, &rem, &i1, &i2, &i3, &m.SortOrder, &m.Notes, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m.InstalledAt, m.RemovedAt = dateReq(inst), dateN(rem)
	m.Init = TouN{decN(i1), decN(i2), decN(i3)}
	m.CreatedAt, m.UpdatedAt = timeReq(created), timeReq(updated)
	return &m, nil
}

// MetersExisting คืนหมายเลขมิเตอร์ที่มีอยู่แล้วในระบบ (ใน list)
func (s *Store) MetersExisting(nos []string, exceptID string) ([]string, error) {
	if len(nos) == 0 {
		return nil, nil
	}
	args := make([]any, 0, len(nos)+1)
	for _, n := range nos {
		args = append(args, n)
	}
	q := `SELECT meter_no FROM meters WHERE meter_no IN (` + placeholders(len(nos)) + `)`
	if exceptID != "" {
		q += ` AND id<>?`
		args = append(args, exceptID)
	}
	rows, err := s.DB.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}

func (s *Store) InsertMeterRow(m MeterEdit) (string, error) {
	id, now := NewID(), Now()
	_, err := s.DB.Exec(`INSERT INTO meters(id, site_id, meter_no, name, installed_at, removed_at, init_on_peak, init_off_peak, init_holiday, sort_order, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, m.SiteID, m.MeterNo, m.Name, calc.Ymd(m.InstalledAt), DateArg(m.RemovedAt), DecArg(m.Init.On), DecArg(m.Init.Off), DecArg(m.Init.Hol), m.SortOrder, m.Notes, now, now)
	return id, err
}

func (s *Store) UpdateMeterRow(id string, m MeterEdit) error {
	_, err := s.DB.Exec(`UPDATE meters SET meter_no=?, name=?, installed_at=?, removed_at=?, init_on_peak=?, init_off_peak=?, init_holiday=?, sort_order=?, notes=?, updated_at=? WHERE id=?`,
		m.MeterNo, m.Name, calc.Ymd(m.InstalledAt), DateArg(m.RemovedAt), DecArg(m.Init.On), DecArg(m.Init.Off), DecArg(m.Init.Hol), m.SortOrder, m.Notes, Now(), id)
	return err
}

// ---------------------------------------------------------------- ประมาณการ

func (s *Store) LoadForecastYears(siteID string) ([]ForecastYear, error) {
	rows, err := s.DB.Query(`SELECT id, site_id, year_no, kwh, baht, savings_baht, fee_baht, agency_baht FROM forecast_years WHERE site_id=? ORDER BY year_no`, siteID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ForecastYear
	for rows.Next() {
		var f ForecastYear
		var kwh, baht string
		var a, b, c sql.NullString
		if err := rows.Scan(&f.ID, &f.SiteID, &f.YearNo, &kwh, &baht, &a, &b, &c); err != nil {
			return nil, err
		}
		f.Kwh, f.Baht, f.SavingsBaht, f.FeeBaht, f.AgencyBaht = calc.D(kwh), calc.D(baht), decN(a), decN(b), decN(c)
		out = append(out, f)
	}
	return out, nil
}

// ReplaceForecastYears แทนที่ตารางประเมินรายปีของสถานที่ทั้งชุด
func (s *Store) ReplaceForecastYears(siteID string, rows []ForecastYearRow) error {
	return s.Tx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`DELETE FROM forecast_years WHERE site_id=?`, siteID); err != nil {
			return err
		}
		return pjInsertForecast(tx, siteID, rows)
	})
}

func (s *Store) UpsertOverrides(siteID string, months []int, kwh calc.Dec, baht *calc.Dec, note string) error {
	return s.Tx(func(tx *sql.Tx) error {
		for _, m := range months {
			if _, err := tx.Exec(`INSERT INTO forecast_overrides(id, site_id, month_no, kwh, baht, note) VALUES (?,?,?,?,?,?)
				ON CONFLICT(site_id, month_no) DO UPDATE SET kwh=excluded.kwh, baht=excluded.baht, note=excluded.note`,
				NewID(), siteID, m, kwh.String(), DecArg(baht), note); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) LoadOverrideRow(id string) (*ForecastOverride, error) {
	var o ForecastOverride
	var kwh string
	var baht sql.NullString
	err := s.DB.QueryRow(`SELECT id, site_id, month_no, kwh, baht, note FROM forecast_overrides WHERE id=?`, id).Scan(&o.ID, &o.SiteID, &o.MonthNo, &kwh, &baht, &o.Note)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	o.Kwh, o.Baht = calc.D(kwh), decN(baht)
	return &o, nil
}

func (s *Store) DeleteOverride(id string) error {
	_, err := s.DB.Exec(`DELETE FROM forecast_overrides WHERE id=?`, id)
	return err
}

// ---------------------------------------------------------------- ผู้ใช้ (เขียน)

func (s *Store) UsernameTaken(username, exceptID string) bool {
	var n int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM users WHERE username=? AND id<>?`, username, exceptID).Scan(&n)
	return n > 0
}

func (s *Store) CountActiveAdmins(exceptID string) (n int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM users WHERE role='ADMIN' AND active=1 AND id<>?`, exceptID).Scan(&n)
	return
}

// UpdateUser แก้ผู้ใช้ (hash ว่าง = ไม่เปลี่ยนรหัสผ่าน)
func (s *Store) UpdateUser(id, username, display string, role Role, department string, active bool, hash string) error {
	q := `UPDATE users SET username=?, display_name=?, role=?, department=?, active=?`
	args := []any{username, display, string(role), department, b2i(active)}
	if hash != "" {
		q += `, password_hash=?`
		args = append(args, hash)
	}
	q += ` WHERE id=?`
	args = append(args, id)
	_, err := s.DB.Exec(q, args...)
	return err
}

// ---------------------------------------------------------------- ตัวช่วย

func pjJSONInts(v []int) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, n := range v {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.Itoa(n))
	}
	b.WriteByte(']')
	return b.String()
}

func pjOr(s, def string) string {
	if s == "" {
		return def
	}
	return s
}
