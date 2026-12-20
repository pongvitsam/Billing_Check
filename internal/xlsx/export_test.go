package xlsx

import (
	"bytes"
	"strconv"
	"strings"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/xlsx/xlsxtest"
	"github.com/xuri/excelize/v2"
)

func open(t *testing.T, data []byte) *excelize.File {
	t.Helper()
	f, err := excelize.OpenReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	return f
}

// findRow หาแถวที่คอลัมน์ A ตรงข้อความ
func findRow(t *testing.T, f *excelize.File, sheet, col0 string) []string {
	t.Helper()
	rows, err := f.GetRows(sheet, excelize.Options{RawCellValue: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if len(r) > 0 && r[0] == col0 {
			return r
		}
	}
	t.Fatalf("ไม่พบแถว %q ในชีต %q", col0, sheet)
	return nil
}

func near(t *testing.T, got string, want float64) {
	t.Helper()
	g, err := strconv.ParseFloat(got, 64)
	if err != nil || g < want-0.00005 || g > want+0.00005 {
		t.Errorf("ได้ %q ต้องการ %v", got, want)
	}
}

func seed(t *testing.T) (*store.Store, *service.Ctx) {
	st := xlsxtest.OpenTemp(t)
	xlsxtest.SeedMaerim(t, st, "2026-10")
	ctx, err := service.LoadSiteCtx(st, xlsxtest.SiteID)
	if err != nil {
		t.Fatal(err)
	}
	return st, ctx
}

// งวด 10 ตรงเอกสารบริษัท (รวมสุทธิ 95,514.17 / กฟภ. 12,942.17 / บริษัท 82,572.00)
func TestReportWorkbookMaerim10(t *testing.T) {
	_, ctx := seed(t)
	data, err := ReportWorkbook(ctx, "2026-10")
	if err != nil {
		t.Fatal(err)
	}
	f := open(t, data)
	names := f.GetSheetList()
	want := []string{"1 หนังสือยืนยัน", "2 สรุปผู้รับบริการ", "3 รายละเอียด (1-5)", "4 รายเครื่องวัด (2-5)", "5 สถิติ (3-5)", "6 เทียบประมาณการ (4-5)", "7 ข้อมูลมิเตอร์ (5-5)"}
	if strings.Join(names, "|") != strings.Join(want, "|") {
		t.Fatalf("ชื่อชีต\n got %v\nwant %v", names, want)
	}
	s1 := names[0]
	r := findRow(t, f, s1, "รวม")
	near(t, r[1], 35625.1062)
	near(t, r[4], 127352.51)
	near(t, r[5], 95514.17)
	near(t, findRow(t, f, s1, "ส่วนแบ่ง กฟภ. 13.55%")[5], 12942.17)
	near(t, findRow(t, f, s1, "ส่วนแบ่งบริษัท 86.45%")[5], 82572.00)
	if v := findRow(t, f, s1, "งวดการจ่ายเงินที่"); v[1] != "10/240" {
		t.Errorf("งวดที่ %q", v[1])
	}
	if v := findRow(t, f, s1, "ช่วงเวลาที่อ่านหน่วย"); v[1] != "20/09/2569-20/10/2569" {
		t.Errorf("ช่วง %q", v[1])
	}
	// ชีตผู้รับบริการ ไม่มีส่วนแบ่ง และใช้เลขสัญญาผู้รับบริการ
	if v := findRow(t, f, names[1], "เลขที่สัญญา"); v[1] != "CU-001" {
		t.Errorf("เลขสัญญาผู้รับบริการ %q", v[1])
	}
	near(t, findRow(t, f, names[1], "รวมค่าจัดการพลังงานไฟฟ้าหลังหักส่วนลด")[4], 95514.17)
}

func TestReportWorkbookStats(t *testing.T) {
	_, ctx := seed(t)
	data, _ := ReportWorkbook(ctx, "2026-10")
	f := open(t, data)
	names := f.GetSheetList()
	// ชีตสถิติ (rate mode): คอลัมน์ B = หน่วย A, C = เรทหลังส่วนลด
	oct := findRow(t, f, names[4], "ตุลาคม")
	near(t, oct[1], 193345.0057-171451.9433)
	near(t, oct[2], 3.1379)
	near(t, oct[7], 35625.1062)
	near(t, oct[8], 95514.17)
	tot := findRow(t, f, names[4], "รวม")
	near(t, tot[7], 323043.0096)
	near(t, tot[8], 859971.57)
	// เทียบประมาณการ: ส่วนต่างหน่วยรวม −10,956.9904 (−3.28%)
	sum := findRow(t, f, names[5], "รวม")
	near(t, sum[3], 323043.0096)
	near(t, sum[6], -10956.9904)
	near(t, sum[8], -0.0328)
	// ข้อมูลเลขอ่านสะสม ท้ายไฟล์ มี 10 แถวข้อมูล
	rows, _ := f.GetRows(names[6])
	if len(rows) != 11 {
		t.Errorf("แถวเลขอ่านสะสม %d", len(rows))
	}
	if rows[10][1] != "10/21/2026 00:00" {
		t.Errorf("เวลา %q", rows[10][1])
	}
}

func TestReportWorkbookHiddenPages(t *testing.T) {
	st, _ := seed(t)
	if _, err := st.DB.Exec(`UPDATE projects SET hidden_report_pages='[4,7]'`); err != nil {
		t.Fatal(err)
	}
	ctx, _ := service.LoadSiteCtx(st, xlsxtest.SiteID)
	data, err := ReportWorkbook(ctx, "2026-10")
	if err != nil {
		t.Fatal(err)
	}
	got := strings.Join(open(t, data).GetSheetList(), "|")
	want := "1 หนังสือยืนยัน|2 สรุปผู้รับบริการ|3 รายละเอียด (1-3)|4 รายเครื่องวัด (2-3)|5 สถิติ (3-3)"
	if got != want {
		t.Errorf("\n got %s\nwant %s", got, want)
	}
}

func TestProjectSummaryAndForecast(t *testing.T) {
	st, ctx := seed(t)
	data, err := ProjectSummaryWorkbook(st, xlsxtest.ProjectID, "แม่ริม", "2026-10")
	if err != nil {
		t.Fatal(err)
	}
	f := open(t, data)
	rows, _ := f.GetRows("สรุปโครงการ", excelize.Options{RawCellValue: true})
	if len(rows) != 4 { // ชื่อเรื่อง + หัวตาราง + 1 สถานที่ + รวม
		t.Fatalf("จำนวนแถว %d", len(rows))
	}
	near(t, rows[2][9], 95514.17)
	if !strings.HasPrefix(rows[3][1], "รวม (เฉพาะที่ข้อมูลครบ 1/1") {
		t.Errorf("แถวรวม %q", rows[3][1])
	}
	near(t, rows[3][9], 95514.17)
	// ประมาณการ 240 งวด
	fd, err := ForecastWorkbook(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ff := open(t, fd)
	fr, _ := ff.GetRows("ประมาณการ", excelize.Options{RawCellValue: true})
	if len(fr) != 242 {
		t.Fatalf("แถวประมาณการ %d", len(fr))
	}
	near(t, fr[11][4], 33400) // งวดที่ 10 ประมาณการ kWh = 400800/12
	near(t, fr[11][8], 95514.17)
}

func TestImportTemplate(t *testing.T) {
	data, err := ImportTemplateWorkbook([]ImportTemplateRow{{"WP1", "A"}, {"WP2", "B"}}, "2026-11")
	if err != nil {
		t.Fatal(err)
	}
	f := open(t, data)
	if got := strings.Join(f.GetSheetList(), "|"); got != "readings|คำอธิบาย" {
		t.Errorf("ชีต %s", got)
	}
	rows, _ := f.GetRows("readings")
	if len(rows) != 3 || rows[0][0] != "เลขมิเตอร์" || rows[0][9] != "สถานที่ (ไม่ต้องแก้)" || rows[1][0] != "WP1" || rows[1][1] != "2026-11" || rows[2][9] != "B" {
		t.Errorf("แม่แบบไม่ถูกต้อง %v", rows)
	}
	parsed, err := store.ParseImportWorkbook(data)
	if err != nil || len(parsed) != 2 || parsed[0].MeterNo != "WP1" || parsed[0].Period != "2026-11" {
		t.Errorf("parse แม่แบบ %v %v", parsed, err)
	}
}

// ไฟล์ที่ผู้ใช้กรอกใน Excel จริง: ตัวเลขเป็นเซลล์ตัวเลข วันที่เป็นเซลล์วันที่ งวดเว้นว่างให้ดึงจากวันที่อ่าน
func TestParseImportWorkbookTypes(t *testing.T) {
	f := excelize.NewFile()
	sh := f.GetSheetName(0)
	for i, h := range store.ImportColumns {
		c, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sh, c, h)
	}
	dateStyle, _ := f.NewStyle(&excelize.Style{NumFmt: 14})
	_ = f.SetSheetRow(sh, "A2", &[]any{"wp079291", "2026-10", nil, 193345.0057, 19371.3931, 110326.6108, "D-10", 35625.1062, 95514.17})
	_ = f.SetCellValue(sh, "C2", "2026-10-21")
	_ = f.SetSheetRow(sh, "A3", &[]any{"WP079291", nil, nil, "1,234.5", 2, 3})
	d, _ := excelize.ColumnNumberToName(3)
	_ = f.SetCellValue(sh, d+"3", 46316) // 2026-10-21 ตามวันที่แบบ Excel
	_ = f.SetCellStyle(sh, d+"3", d+"3", dateStyle)
	_ = f.SetSheetRow(sh, "A5", &[]any{"", 1, 1, 1}) // เลขมิเตอร์ว่าง → ข้าม
	buf, _ := f.WriteToBuffer()
	rows, err := store.ParseImportWorkbook(buf.Bytes())
	if err != nil || len(rows) != 2 {
		t.Fatalf("rows=%v err=%v", rows, err)
	}
	a := rows[0]
	if a.MeterNo != "WP079291" || a.Period != "2026-10" || a.ReadDate != "2026-10-21" || a.On != "193345.0057" || a.Off != "19371.3931" ||
		a.Hol != "110326.6108" || a.DocNo != "D-10" || a.CompanyKwh != "35625.1062" || a.CompanyAmount != "95514.17" || a.Line != 2 {
		t.Errorf("แถว 2: %+v", a)
	}
	b := rows[1]
	if b.Period != "2026-10" || b.ReadDate != "2026-10-21" || b.On != "1234.5" || b.Off != "2" || b.Line != 3 {
		t.Errorf("แถว 3: %+v", b)
	}
}
