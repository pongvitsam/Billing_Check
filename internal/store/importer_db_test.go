package store_test

import (
	"strings"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/xlsx/xlsxtest"
)

func allow(string) bool { return true }

// นำเข้างวด 9–10 ของแม่ริมลงฐานที่มีงวด 1–8 → ตรวจ/บันทึก/เขียนทับ/audit/ล็อก
func TestImportCommitMaerim(t *testing.T) {
	st := xlsxtest.OpenTemp(t)
	xlsxtest.SeedMaerim(t, st, "2026-08")
	rows := []store.ImportRow{
		{Line: 2, MeterNo: xlsxtest.MeterNo, Period: "2026-09", ReadDate: "2026-09-20", On: "171451.9433", Off: "16966.4441", Hol: "98999.5160", DocNo: "D9", CompanyKwh: "28145.1603", CompanyAmount: "76574.61"},
		{Line: 3, MeterNo: xlsxtest.MeterNo, Period: "2026-10", ReadDate: "2026-10-21", On: "193345.0057", Off: "19371.3931", Hol: "110326.6108"},
		{Line: 4, MeterNo: xlsxtest.MeterNo, Period: "2026-08", On: "153214.8796", Off: "14998.8027", Hol: "91059.0608"}, // ทับของเดิม
		{Line: 5, MeterNo: "NOPE", Period: "2026-10", On: "1", Off: "1", Hol: "1"},
	}
	checked, err := st.ValidateImport(rows, allow)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{checked[0].Status, checked[1].Status, checked[2].Status, checked[3].Status}
	if strings.Join(got, ",") != "ok,ok,warn,error" {
		t.Fatalf("สถานะ %v", got)
	}
	if checked[0].Kwh != "28145.1603" || checked[1].Kwh != "35625.1062" {
		t.Errorf("kWh งวด 9/10: %s %s (ตรงเอกสาร 28,145.1603 / 35,625.1062)", checked[0].Kwh, checked[1].Kwh)
	}
	// ไม่อนุญาตเขียนทับ → บันทึก 2 แถว ข้าม 2
	u, err := st.CreateUser("tester", "ผู้ทดสอบ", "x", store.RoleUser, "")
	if err != nil {
		t.Fatal(err)
	}
	res, err := st.CommitImport(u, rows, false, "t.xlsx", allow)
	if err != nil {
		t.Fatal(err)
	}
	if res.Saved != 2 || res.Skipped != 2 {
		t.Fatalf("saved=%d skipped=%d", res.Saved, res.Skipped)
	}
	var on, doc, ck string
	if err := st.DB.QueryRow(`SELECT on_peak FROM readings WHERE period='2026-10'`).Scan(&on); err != nil || on != "193345.0057" {
		t.Errorf("reading งวด 10: %v %q", err, on)
	}
	if err := st.DB.QueryRow(`SELECT company_doc_no, company_kwh FROM bills WHERE period='2026-09'`).Scan(&doc, &ck); err != nil || doc != "D9" || ck != "28145.1603" {
		t.Errorf("bill งวด 9: %v %q %q", err, doc, ck)
	}
	var n int
	_ = st.DB.QueryRow(`SELECT COUNT(*) FROM audit_log WHERE entity='import' AND action='commit'`).Scan(&n)
	if n != 1 {
		t.Errorf("audit %d", n)
	}
	// หลังบันทึก งวดที่นำเข้ากลายเป็น "มีค่าเดิม" (warn)
	if res.Saveds[0].Status != "warn" {
		t.Errorf("ตรวจซ้ำหลังบันทึก: %s", res.Saveds[0].Status)
	}
	// อนุญาตเขียนทับ + ล็อกงวด 10 (ตรวจแล้ว) โดยผู้ใช้ที่ไม่มีสิทธิ์ → งวด 10 ถูกข้าม
	if _, err := st.DB.Exec(`UPDATE bills SET verified=1 WHERE period='2026-10'`); err != nil {
		t.Fatal(err)
	}
	res, err = st.CommitImport(nil, rows[:3], true, "t2.xlsx", func(string) bool { return false })
	if err != nil {
		t.Fatal(err)
	}
	if res.Saved != 2 { // งวด 9 และ 8 (เขียนทับ) ผ่าน · งวด 10 ล็อก
		t.Errorf("saved=%d status=%v", res.Saved, []string{res.Checked[0].Status, res.Checked[1].Status, res.Checked[2].Status})
	}
	if res.Checked[1].Status != "error" || !strings.Contains(strings.Join(res.Checked[1].Messages, ""), "ล็อก") {
		t.Errorf("งวด 10 ต้องถูกล็อก: %v", res.Checked[1].Messages)
	}
}
