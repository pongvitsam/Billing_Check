// Package xlsxtest เตรียมข้อมูลทดสอบ (สถานีผลิตน้ำแม่ริม งวด 1–10 จาก src/lib/calc/fixtures/maerim.ts) ด้วย SQL ตรง ๆ
// ใช้เฉพาะในชุดทดสอบ — ไม่ถูกเรียกจากโปรแกรมหลัก
package xlsxtest

import (
	"path/filepath"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/store"
)

type Reading struct{ Period, ReadDate, On, Off, Hol string }

// Readings เลขอ่านจริงงวด 1–10 (ภาพโปรแกรม CEWE)
var Readings = []Reading{
	{"2026-01", "2026-01-21", "20758.9095", "1130.9573", "12901.9809"},
	{"2026-02", "2026-02-18", "42993.4975", "2286.3478", "22464.6327"},
	{"2026-03", "2026-03-21", "65503.5286", "3855.2900", "32907.8882"},
	{"2026-04", "2026-04-20", "83207.1190", "5548.9139", "49770.9105"},
	{"2026-05", "2026-05-21", "104671.9225", "8342.5425", "61614.5986"},
	{"2026-06", "2026-06-20", "122294.7048", "11147.9946", "70296.4469"},
	{"2026-07", "2026-07-21", "138326.3025", "13121.6733", "78840.3257"},
	{"2026-08", "2026-08-21", "153214.8796", "14998.8027", "91059.0608"},
	{"2026-09", "2026-09-20", "171451.9433", "16966.4441", "98999.5160"},
	{"2026-10", "2026-10-21", "193345.0057", "19371.3931", "110326.6108"},
}

const (
	ProjectID = "p-maerim"
	SiteID    = "s-maerim"
	MeterID   = "m-maerim"
	MeterNo   = "WP079291"
)

// OpenTemp เปิดฐานข้อมูลชั่วคราวใหม่
func OpenTemp(t testing.TB) *store.Store {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func must(t testing.TB, st *store.Store, q string, args ...any) {
	t.Helper()
	if _, err := st.DB.Exec(q, args...); err != nil {
		t.Fatalf("%v\n%s", err, q)
	}
}

// SeedMaerim สร้างโครงการ/สถานที่/มิเตอร์/เรท/ส่วนแบ่ง/ประมาณการปีที่ 1 + เลขอ่านงวด 1–10 (upto = งวดสุดท้ายที่ใส่ เช่น "2026-10")
func SeedMaerim(t testing.TB, st *store.Store, upto string) {
	t.Helper()
	now := store.Now()
	must(t, st, `INSERT INTO projects(id, code, name, full_name, contract_no, customer_contract_no, company, life_years, vat_percent, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)`, ProjectID, "PWA2-MR", "แม่ริม", "สถานีผลิตน้ำแม่ริม (กปภ. ระยะที่ 2)", "SC-001", "CU-001", "บริษัท ทดสอบ จำกัด", 20, "7", now, now)
	must(t, st, `INSERT INTO project_terms(id, project_id, effective_from, pea_share_pct, company_share_pct, created_at) VALUES (?,?,?,?,?,?)`,
		"t1", ProjectID, "2025-12-01", "13.55", "86.45", now)
	must(t, st, `INSERT INTO sites(id, project_id, code, name, service_start, first_period, read_day, tariff_type, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, SiteID, ProjectID, "MR", "สถานีผลิตน้ำแม่ริม", "2025-12-21", "2026-01", 21, "ประเภท 3 TOU", now, now)
	must(t, st, `INSERT INTO project_rates(id, project_id, site_id, effective_from, base_on_peak, base_off_peak, base_holiday, paid_on_peak, paid_off_peak, paid_holiday, created_at)
		VALUES (?,?,NULL,?,?,?,?,?,?,?,?)`, "r1", ProjectID, "2025-12-01", "4.1839", "2.6037", "2.6037", "3.1379", "1.9528", "1.9528", now)
	must(t, st, `INSERT INTO meters(id, site_id, meter_no, name, installed_at, init_on_peak, init_off_peak, init_holiday, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, MeterID, SiteID, MeterNo, "", "2025-12-21", "0", "0", "0", now, now)
	must(t, st, `INSERT INTO forecast_years(id, site_id, year_no, kwh, baht) VALUES (?,?,?,?,?)`, "f1", SiteID, 1, "400800", "1097609.00")
	for _, r := range Readings {
		if r.Period > upto {
			break
		}
		must(t, st, `INSERT INTO readings(id, meter_id, period, on_peak, off_peak, holiday, created_by, updated_by, created_at, updated_at)
			VALUES (?,?,?,?,?,?,?,?,?,?)`, "rd"+r.Period, MeterID, r.Period, r.On, r.Off, r.Hol, "test", "test", now, now)
		must(t, st, `INSERT INTO bills(id, site_id, period, read_date, company_doc_no, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`,
			"b"+r.Period, SiteID, r.Period, r.ReadDate, "DOC-"+r.Period, now, now)
	}
}
