package web

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/xlsx"
	"github.com/pongvitsam/Billing_Check/internal/xlsx/xlsxtest"
	"github.com/xuri/excelize/v2"
)

type rptEnv struct {
	t      *testing.T
	s      *Server
	st     *store.Store
	cookie *http.Cookie
}

func newRptEnv(t *testing.T, upto string) *rptEnv {
	st := xlsxtest.OpenTemp(t)
	xlsxtest.SeedMaerim(t, st, upto)
	s, err := New(st, Config{Addr: "127.0.0.1:0", DataDir: t.TempDir(), Version: "test"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	h, _ := HashPassword("pw-123456")
	u, err := st.CreateUser("admin", "ผู้ดูแล", h, store.RoleAdmin, "")
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	s.issueSession(rec, httptest.NewRequest("GET", "/", nil), u)
	return &rptEnv{t, s, st, rec.Result().Cookies()[0]}
}

func (e *rptEnv) do(method, path string, body io.Reader, ctype string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, body)
	req.AddCookie(e.cookie)
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	rec := httptest.NewRecorder()
	e.s.Handler().ServeHTTP(rec, req)
	return rec
}

func (e *rptEnv) get(path string) (int, string) {
	rec := e.do("GET", path, nil, "")
	return rec.Code, rec.Body.String()
}

var tagRe = regexp.MustCompile(`<[^>]+>`)

// text ตัดแท็กให้เหลือข้อความ (ช่องว่างยุบเป็นช่องเดียว)
func text(s string) string { return strings.Join(strings.Fields(tagRe.ReplaceAllString(s, " ")), " ") }

func TestReportPageMaerim10(t *testing.T) {
	e := newRptEnv(t, "2026-10")
	code, body := e.get("/report?project=" + xlsxtest.ProjectID + "&site=" + xlsxtest.SiteID + "&period=2026-10")
	if code != 200 {
		t.Fatalf("status %d\n%s", code, body)
	}
	if n := strings.Count(body, `class="card print-page rpt-sheet`); n != 7 {
		t.Fatalf("จำนวนหน้า %d (ต้อง 7)", n)
	}
	// ลำดับหน้า 1,2,3,5,6,7,4
	order := regexp.MustCompile(`<section id="page-(\d)"`).FindAllStringSubmatch(body, -1)
	var ids []string
	for _, m := range order {
		ids = append(ids, m[1])
	}
	if strings.Join(ids, "") != "1235674" {
		t.Errorf("ลำดับหน้า %v", ids)
	}
	tx := text(body)
	for _, want := range []string{
		"หนังสือยืนยันค่าจัดการพลังงาน", "สำหรับการไฟฟ้าส่วนภูมิภาค", "สรุปค่าจัดการพลังงาน", "สำหรับผู้รับบริการ",
		"95,514.17", "12,942.17", "82,572.00", "127,352.51", "35,625.1062", "3.1379", "4.1839",
		"หักส่วนลด 25%", "ส่วนแบ่งค่าจัดการพลังงานให้กฟภ. โดยคิดเป็น 13.55%", "ให้บริษัทฯ โดยคิดเป็น 86.45%",
		"20/09/2569-20/10/2569", "งวดการจ่ายเงินที่ 10/240", "เลขที่สัญญา CU-001", "เลขที่สัญญา SC-001",
		"ใบสรุปรายละเอียดการจัดการพลังงาน", "หมายเลขเครื่องวัด WP079291",
		"193,345.0057", "171,451.9433", // เลขอ่านล่าสุด/ครั้งก่อน
		"21 ต.ค. 69", // รหัส 095
		"ตุลาคม 2569",
		"สถิติการจัดการพลังงานรายเดือน", "ปี : 2569", "323,043.0096", "859,971.57", // รวม 10 งวด
		"ค่าพลังงานไฟฟ้าประมาณการของปี 2569", "-10,956.9904", "-3.28%", "33,400.0000", "91,467.42", // ประมาณการงวดละ 400800/12 และ 1097609/12
		"ตุลาคม - งวดที่ 10", "CEWE (WP079291)", "10/21/2026 00:00", "193345.0057", "323043.0096", // ตารางเลขอ่านสะสม (ไม่คั่นหลักพัน)
		"หน้าที่ 1/7 ของไฟล์", "หน้าที่ 7/7 ของไฟล์", "หน้า 1/5", "หน้า 5/5",
		"ส่งออก Excel", "พิมพ์ / บันทึก PDF",
	} {
		if !strings.Contains(tx, want) {
			t.Errorf("ไม่พบข้อความ %q", want)
		}
	}
	// บาทรายอัตรา (เรทหลังส่วนลด) ในสถิติรายเดือน — โหมด rate
	if !strings.Contains(tx, "1.9528") {
		t.Error("สถิติรายเดือนต้องแสดงเรท 1.9528")
	}
	if !strings.Contains(body, "/export/report?site="+xlsxtest.SiteID+"&amp;period=2026-10") {
		t.Error("ลิงก์ส่งออก Excel")
	}
}

func TestReportPageHiddenAndModes(t *testing.T) {
	e := newRptEnv(t, "2026-10")
	if _, err := e.st.DB.Exec(`UPDATE projects SET hidden_report_pages='[7]', stats_baht='amount', meter_layout='combined'`); err != nil {
		t.Fatal(err)
	}
	_, body := e.get("/report?site=" + xlsxtest.SiteID + "&period=2026-10")
	if n := strings.Count(body, `class="card print-page rpt-sheet`); n != 6 {
		t.Fatalf("หน้า %d (ต้อง 6)", n)
	}
	if strings.Contains(body, `id="page-7"`) || !strings.Contains(body, "ปิดไว้ 1 หน้า") {
		t.Error("ต้องซ่อนหน้า 7")
	}
	tx := text(body)
	// โหมดบาท: ยอดเงินรายอัตราของ ต.ค. (68,698.24 / 4,696.38 / 22,119.55) และรวมทั้งปี
	for _, want := range []string{"68,698.24", "4,696.38", "22,119.55", "606,697.30", "37,828.46", "215,445.81", "หน้าที่ 6/6 ของไฟล์"} {
		if !strings.Contains(tx, want) {
			t.Errorf("โหมดบาท: ไม่พบ %q", want)
		}
	}
	// หน้า 4 (เลขอ่านสะสม) เป็นหน้าสุดท้าย → "หน้า 4/4" ของชุดรายละเอียด
	if !strings.Contains(tx, "หน้า 4/4") {
		t.Error("ชุดรายละเอียดต้องเหลือ 4 หน้า")
	}
}

func TestReportPageEdgeStates(t *testing.T) {
	e := newRptEnv(t, "2026-10")
	_, body := e.get("/report?site=" + xlsxtest.SiteID + "&period=2025-10") // ก่อนเริ่มให้บริการ
	if !strings.Contains(text(body), "งวดนี้อยู่ก่อนเริ่มให้บริการ") {
		t.Error("ต้องแจ้งว่าอยู่ก่อนเริ่มให้บริการ")
	}
	// ยังไม่ล็อกอิน → login
	req := httptest.NewRequest("GET", "/report", nil)
	rec := httptest.NewRecorder()
	e.s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusSeeOther {
		t.Errorf("ไม่ล็อกอินต้อง redirect ได้ %d", rec.Code)
	}
}

func TestSummaryAndExports(t *testing.T) {
	e := newRptEnv(t, "2026-10")
	code, body := e.get("/summary?project=" + xlsxtest.ProjectID + "&period=2026-10")
	tx := text(body)
	if code != 200 || !strings.Contains(tx, "แม่ริม — งวด ตุลาคม 2569") || !strings.Contains(tx, "95,514.17") || !strings.Contains(tx, "12,942.17") ||
		!strings.Contains(tx, "ครบ") || !strings.Contains(tx, "1/1 สถานที่") || !strings.Contains(tx, "6.66%") {
		t.Fatalf("summary %d: %s", code, tx)
	}
	for _, c := range []struct{ path, ctype string }{
		{"/export/report?site=" + xlsxtest.SiteID + "&period=2026-10", "spreadsheetml"},
		{"/export/summary?project=" + xlsxtest.ProjectID + "&period=2026-10", "spreadsheetml"},
		{"/export/forecast?site=" + xlsxtest.SiteID, "spreadsheetml"},
		{"/export/template?project=" + xlsxtest.ProjectID + "&period=2026-11", "spreadsheetml"},
		{"/api/export/report?site=" + xlsxtest.SiteID + "&period=2026-10", "spreadsheetml"},
	} {
		rec := e.do("GET", c.path, nil, "")
		if rec.Code != 200 || !strings.Contains(rec.Header().Get("Content-Type"), c.ctype) || !strings.Contains(rec.Header().Get("Content-Disposition"), "UTF-8''") {
			t.Errorf("%s → %d %s %s", c.path, rec.Code, rec.Header().Get("Content-Type"), rec.Header().Get("Content-Disposition"))
		}
		if _, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes())); err != nil {
			t.Errorf("%s เปิดไฟล์ไม่ได้: %v", c.path, err)
		}
	}
	if rec := e.do("GET", "/export/report?site="+xlsxtest.SiteID+"&period=bad", nil, ""); rec.Code != 400 {
		t.Errorf("period ผิดต้อง 400 ได้ %d", rec.Code)
	}
	// แม่แบบเติมเลขมิเตอร์ของโครงการให้
	rec := e.do("GET", "/export/template?project="+xlsxtest.ProjectID+"&period=2026-11", nil, "")
	f, _ := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	rows, _ := f.GetRows("readings")
	if len(rows) != 2 || rows[1][0] != xlsxtest.MeterNo || rows[1][1] != "2026-11" || rows[1][9] != "สถานีผลิตน้ำแม่ริม" {
		t.Errorf("แม่แบบ %v", rows)
	}
}

func multipartFile(t *testing.T, field, name string, data []byte) (*bytes.Buffer, string) {
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	fw, _ := mw.CreateFormFile(field, name)
	fw.Write(data)
	mw.Close()
	return &b, mw.FormDataContentType()
}

// อัปโหลด → preview → ยืนยัน (งวด 9–10 ลงฐานที่มีงวด 1–8)
func TestImportFlow(t *testing.T) {
	e := newRptEnv(t, "2026-08")
	if code, body := e.get("/import"); code != 200 || !strings.Contains(text(body), "ดาวน์โหลดแม่แบบ") {
		t.Fatalf("/import %d", code)
	}
	tpl, err := xlsx.ImportTemplateWorkbook([]xlsx.ImportTemplateRow{{MeterNo: xlsxtest.MeterNo, Site: "x"}}, "")
	if err != nil {
		t.Fatal(err)
	}
	f, _ := excelize.OpenReader(bytes.NewReader(tpl))
	for i, r := range xlsxtest.Readings[8:] { // งวด 9, 10
		row := i + 2
		_ = f.SetSheetRow("readings", "A"+strconv.Itoa(row), &[]any{xlsxtest.MeterNo, r.Period, r.ReadDate, mustF(r.On), mustF(r.Off), mustF(r.Hol)})
	}
	// แถวที่ 2 ใช้ช่อง template เดิม (แถวแรก) ต่อด้วยแถว 3
	buf, _ := f.WriteToBuffer()
	body, ctype := multipartFile(t, "file", "readings.xlsx", buf.Bytes())
	rec := e.do("POST", "/import/preview", body, ctype)
	tx := text(rec.Body.String())
	if rec.Code != 200 || !strings.Contains(tx, "readings.xlsx: 2 แถว") || !strings.Contains(tx, "ผ่าน 2") || !strings.Contains(tx, "28145.1603") && !strings.Contains(tx, "28,145.1603") {
		t.Fatalf("preview %d: %s", rec.Code, tx)
	}
	if !strings.Contains(tx, "35,625.1062") {
		t.Errorf("preview ต้องแสดงหน่วยงวด 10 = 35,625.1062: %s", tx)
	}
	// ดึง rows JSON จากฟอร์มยืนยัน
	m := regexp.MustCompile(`name="rows" value="([^"]*)"`).FindStringSubmatch(rec.Body.String())
	if m == nil {
		t.Fatal("ไม่พบ rows ในฟอร์มยืนยัน")
	}
	rowsJSON := strings.NewReplacer("&#34;", `"`, "&amp;", "&", "&#39;", "'").Replace(m[1])
	form := url.Values{"rows": {rowsJSON}, "filename": {"readings.xlsx"}}
	rec = e.do("POST", "/import/commit", strings.NewReader(form.Encode()), "application/x-www-form-urlencoded")
	if rec.Code != 200 || !strings.Contains(text(rec.Body.String()), "บันทึกแล้ว 2 แถว (ข้าม 0 แถว)") {
		t.Fatalf("commit %d: %s", rec.Code, text(rec.Body.String()))
	}
	var n int
	_ = e.st.DB.QueryRow(`SELECT COUNT(*) FROM readings`).Scan(&n)
	if n != 10 {
		t.Errorf("readings %d (ต้อง 10)", n)
	}
	// หลังนำเข้า ใบสรุปงวด 10 ตรงเอกสาร
	_, body2 := e.get("/report?site=" + xlsxtest.SiteID + "&period=2026-10")
	if !strings.Contains(text(body2), "95,514.17") {
		t.Error("หลังนำเข้า งวด 10 ต้องได้ 95,514.17")
	}
	// ไม่มีไฟล์/ไฟล์เสีย
	rec = e.do("POST", "/import/preview", strings.NewReader(""), "application/x-www-form-urlencoded")
	if !strings.Contains(text(rec.Body.String()), "เลือกไฟล์ .xlsx") && !strings.Contains(text(rec.Body.String()), "อ่านคำขอไม่ได้") {
		t.Errorf("ไม่มีไฟล์: %s", text(rec.Body.String()))
	}
	body, ctype = multipartFile(t, "file", "bad.xlsx", []byte("not an xlsx"))
	rec = e.do("POST", "/import/preview", body, ctype)
	if !strings.Contains(text(rec.Body.String()), "อ่านไฟล์ไม่ได้") {
		t.Errorf("ไฟล์เสีย: %s", text(rec.Body.String()))
	}
}

func mustF(s string) float64 { f, _ := strconv.ParseFloat(s, 64); return f }
