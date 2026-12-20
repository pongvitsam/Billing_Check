package store

import (
	"strings"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

func im(existing map[string][3]string, verified ...string) *ImportMeter {
	m := &ImportMeter{ID: "m1", MeterNo: "M1", SiteID: "s1", SiteName: "สถานที่ 1", FirstPeriod: "2026-01", Department: "D1",
		Init: &calc.Tou{On: calc.D("0"), Off: calc.D("0"), Hol: calc.D("0")}, Readings: map[string]ImportReading{}, Verified: map[string]bool{}}
	for p, v := range existing {
		m.Readings[p] = ImportReading{On: calc.D(v[0]), Off: calc.D(v[1]), Hol: calc.D(v[2])}
	}
	for _, p := range verified {
		m.Verified[p] = true
	}
	return m
}

func row(line int, no, period, on, off, hol string) ImportRow {
	return ImportRow{Line: line, MeterNo: no, Period: period, On: on, Off: off, Hol: hol}
}

func yes(string) bool { return true }
func no(string) bool  { return false }

func msgs(p PreviewRow) string { return strings.Join(p.Messages, " | ") }

func TestValidateRowsOK(t *testing.T) {
	ms := map[string]*ImportMeter{"M1": im(nil)}
	out := ValidateRows(ms, []ImportRow{
		row(2, "M1", "2026-02", "200.5", "20", "100"), // ใส่สลับลำดับ — ระบบเรียงตามงวดเอง
		row(3, "M1", "2026-01", "100", "10", "50"),
	}, yes)
	for _, p := range out {
		if p.Status != "ok" || len(p.Messages) != 0 {
			t.Fatalf("แถว %d: %s %s", p.Line, p.Status, msgs(p))
		}
	}
	if out[1].Kwh != "160.0000" || out[1].Previous != "0.0000" {
		t.Errorf("งวด 1 kwh=%s prev=%s", out[1].Kwh, out[1].Previous)
	}
	// งวด 2: (200.5+20+100) − 160 = 160.5
	if out[0].Kwh != "160.5000" || out[0].Previous != "160.0000" {
		t.Errorf("งวด 2 kwh=%s prev=%s", out[0].Kwh, out[0].Previous)
	}
	if out[0].Site != "สถานที่ 1" {
		t.Errorf("site %q", out[0].Site)
	}
}

func TestValidateRowsBasicErrors(t *testing.T) {
	ms := map[string]*ImportMeter{"M1": im(nil)}
	cases := []struct {
		name string
		r    ImportRow
		want string
	}{
		{"ไม่พบมิเตอร์", row(2, "ZZ", "2026-01", "1", "1", "1"), "ไม่พบเลขมิเตอร์ในระบบ"},
		{"งวดผิด", row(2, "M1", "2026-13", "1", "1", "1"), "งวดไม่ถูกต้อง"},
		{"ไม่ใช่ตัวเลข", row(2, "M1", "2026-01", "abc", "1", "1"), "Rate A ต้องเป็นตัวเลข"},
		{"ทศนิยมเกิน 4", row(2, "M1", "2026-01", "1", "1.12345", "1"), "Rate B ต้องเป็นตัวเลข"},
		{"ติดลบ", row(2, "M1", "2026-01", "1", "1", "-5"), "Rate C ต้องเป็นตัวเลข"},
		{"ก่อนงวดที่ 1", row(2, "M1", "2025-12", "1", "1", "1"), "ก่อนงวดที่ 1 ของสถานที่ (2026-01)"},
	}
	for _, c := range cases {
		out := ValidateRows(ms, []ImportRow{c.r}, yes)
		if out[0].Status != "error" || !strings.Contains(msgs(out[0]), c.want) {
			t.Errorf("%s: %s %q", c.name, out[0].Status, msgs(out[0]))
		}
	}
	// หน่วยบริษัท/ค่าจัดการบริษัทไม่ใช่ตัวเลข
	r := row(2, "M1", "2026-01", "1", "1", "1")
	r.CompanyKwh, r.CompanyAmount = "x", "1.234"
	out := ValidateRows(ms, []ImportRow{r}, yes)
	if !strings.Contains(msgs(out[0]), "หน่วยรวมตามบริษัทไม่ใช่ตัวเลข") || !strings.Contains(msgs(out[0]), "ค่าจัดการตามบริษัทไม่ใช่ตัวเลข") {
		t.Errorf("company %q", msgs(out[0]))
	}
}

func TestValidateRowsDuplicateAndNoInit(t *testing.T) {
	ms := map[string]*ImportMeter{"M1": im(nil)}
	out := ValidateRows(ms, []ImportRow{row(2, "M1", "2026-01", "1", "1", "1"), row(3, "M1", "2026-01", "2", "2", "2")}, yes)
	if out[0].Status != "ok" || out[1].Status != "error" || !strings.Contains(msgs(out[1]), "ซ้ำกับแถวอื่นในไฟล์") {
		t.Errorf("ซ้ำ: %v / %v", out[0].Status, msgs(out[1]))
	}
	m := im(nil)
	m.Init = nil
	out = ValidateRows(map[string]*ImportMeter{"M1": m}, []ImportRow{row(2, "M1", "2026-01", "1", "1", "1")}, yes)
	if out[0].Status != "error" || !strings.Contains(msgs(out[0]), "มิเตอร์ยังไม่มีค่าเริ่มต้น") {
		t.Errorf("ไม่มีค่าเริ่มต้น: %s", msgs(out[0]))
	}
}

func TestValidateRowsDecreasing(t *testing.T) {
	ms := map[string]*ImportMeter{"M1": im(map[string][3]string{"2026-01": {"100", "10", "50"}})}
	// A ลดลงเทียบงวดก่อน
	out := ValidateRows(ms, []ImportRow{row(2, "M1", "2026-02", "90", "20", "60")}, yes)
	if out[0].Status != "error" || !strings.Contains(msgs(out[0]), "เลขล่าสุดน้อยกว่าครั้งก่อน (ON)") {
		t.Errorf("ลดลง: %s", msgs(out[0]))
	}
	// เขียนทับงวดเดิมแล้วทำให้งวดถัดไปติดลบ
	ms = map[string]*ImportMeter{"M1": im(map[string][3]string{"2026-01": {"100", "10", "50"}, "2026-02": {"150", "20", "70"}})}
	out = ValidateRows(ms, []ImportRow{row(2, "M1", "2026-01", "160", "10", "50")}, yes)
	if out[0].Status != "error" || !strings.Contains(msgs(out[0]), "ทำให้เลขของงวด 2026-02 ที่มีอยู่แล้วติดลบ") {
		t.Errorf("ทำให้งวดถัดไปติดลบ: %s %s", out[0].Status, msgs(out[0]))
	}
}

func TestValidateRowsOverwriteAndLock(t *testing.T) {
	ms := map[string]*ImportMeter{"M1": im(map[string][3]string{"2026-01": {"100", "10", "50"}}, "2026-01")}
	r := row(2, "M1", "2026-01", "110", "11", "55")
	out := ValidateRows(ms, []ImportRow{r}, yes)
	if out[0].Status != "warn" || !out[0].Overwrite || !strings.Contains(msgs(out[0]), "มีค่าเดิมในระบบ จะถูกเขียนทับ") {
		t.Errorf("เขียนทับ: %s %s", out[0].Status, msgs(out[0]))
	}
	out = ValidateRows(ms, []ImportRow{r}, no)
	if out[0].Status != "error" || !strings.Contains(msgs(out[0]), "งวดนี้ตรวจแล้ว (ล็อก)") {
		t.Errorf("ล็อก: %s %s", out[0].Status, msgs(out[0]))
	}
}

func TestNormPeriodAndCellText(t *testing.T) {
	for in, want := range map[string]string{"2026-10": "2026-10", "2026-10-21": "2026-10", "10/2569": "2026-10", "3/2026": "2026-03", "xx": "xx"} {
		if got := normPeriod(in); got != want {
			t.Errorf("normPeriod(%q)=%q want %q", in, got, want)
		}
	}
	for in, want := range map[string]string{"20758.9095": "20758.9095", "100.10": "100.1", "12": "12", "": "", "abc": "abc", "20758.909500000001": "20758.9095"} {
		if got := cellNumText(in); got != want {
			t.Errorf("cellNumText(%q)=%q want %q", in, got, want)
		}
	}
}
