package web

// นำเข้าเลขอ่านจาก Excel — พอร์ตจาก src/app/(app)/import/** (อัปโหลด → ตรวจทุกแถว (preview) → ยืนยันจึงบันทึก)
//   GET  /import          หน้านำเข้า/ส่งออก
//   POST /import/preview  อัปโหลดไฟล์ .xlsx แล้วแสดงผลตรวจ
//   POST /import/commit   บันทึกแถวที่ผ่านการตรวจ

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /import", s.Auth(s.importPage))
		s.mux.HandleFunc("POST /import/preview", s.Writer(s.importPreview))
		s.mux.HandleFunc("POST /import/commit", s.Writer(s.importCommit))
	})
}

const (
	importMaxBytes = 10 * 1024 * 1024
	importMaxRows  = 5000
)

type importView struct {
	Projects      []PickerProject
	Period        string
	Errors        []string
	Message       string
	Rows          []store.PreviewRow
	FileName      string
	RowsJSON      string
	Overwrite     bool
	OK, Warn, Err int
}

func (s *Server) importBase() *importView {
	return &importView{Projects: s.pickerProjects(), Period: service.CurrentPeriod()}
}

func (v *importView) setRows(rows []store.PreviewRow) {
	v.Rows = rows
	v.OK, v.Warn, v.Err = 0, 0, 0
	in := make([]store.ImportRow, len(rows))
	for i, r := range rows {
		in[i] = r.ImportRow
		switch r.Status {
		case "ok":
			v.OK++
		case "warn":
			v.Warn++
		default:
			v.Err++
		}
	}
	b, _ := json.Marshal(in)
	v.RowsJSON = string(b)
}

func (s *Server) importPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	s.Render(w, r, u, "import", "นำเข้า / ส่งออก Excel", "/import", s.importBase())
}

func (s *Server) importPreview(w http.ResponseWriter, r *http.Request, u *store.User) {
	v := s.importBase()
	defer func() { s.Render(w, r, u, "import", "นำเข้า / ส่งออก Excel", "/import", v) }()
	r.Body = http.MaxBytesReader(w, r.Body, importMaxBytes+1<<20)
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		v.Errors = []string{"ไฟล์ใหญ่เกิน 10MB หรืออ่านคำขอไม่ได้"}
		return
	}
	f, hdr, err := r.FormFile("file")
	if err != nil || hdr.Size == 0 {
		v.Errors = []string{"เลือกไฟล์ .xlsx"}
		return
	}
	defer f.Close()
	if hdr.Size > importMaxBytes {
		v.Errors = []string{"ไฟล์ใหญ่เกิน 10MB"}
		return
	}
	data, err := io.ReadAll(f)
	if err != nil {
		v.Errors = []string{"อ่านไฟล์ไม่ได้: " + err.Error()}
		return
	}
	rows, err := store.ParseImportWorkbook(data)
	if err != nil {
		v.Errors = []string{"อ่านไฟล์ไม่ได้: " + err.Error()}
		return
	}
	if len(rows) == 0 {
		v.Errors = []string{"ไม่พบข้อมูลในชีตแรก (แถวที่ 2 เป็นต้นไป)"}
		return
	}
	if len(rows) > importMaxRows {
		v.Errors = []string{"นำเข้าได้ครั้งละไม่เกิน 5,000 แถว"}
		return
	}
	checked, err := s.St.ValidateImport(rows, func(dept string) bool { return CanEditDepartment(u, dept) })
	if err != nil {
		v.Errors = []string{"อ่านไฟล์ไม่ได้: " + err.Error()}
		return
	}
	v.FileName = hdr.Filename
	v.setRows(checked)
}

func (s *Server) importCommit(w http.ResponseWriter, r *http.Request, u *store.User) {
	v := s.importBase()
	defer func() { s.Render(w, r, u, "import", "นำเข้า / ส่งออก Excel", "/import", v) }()
	r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
	if err := r.ParseForm(); err != nil {
		v.Errors = []string{"อ่านคำขอไม่ได้"}
		return
	}
	var rows []store.ImportRow
	if err := json.Unmarshal([]byte(r.PostFormValue("rows")), &rows); err != nil || len(rows) == 0 {
		v.Errors = []string{"ไม่มีข้อมูลให้บันทึก — กรุณาอัปโหลดและตรวจไฟล์ใหม่"}
		return
	}
	if len(rows) > importMaxRows {
		v.Errors = []string{"นำเข้าได้ครั้งละไม่เกิน 5,000 แถว"}
		return
	}
	name := r.PostFormValue("filename")
	if name == "" {
		name = "upload.xlsx"
	}
	allow := r.PostFormValue("overwrite") == "on"
	v.Overwrite = allow
	v.FileName = name
	res, err := s.St.CommitImport(u, rows, allow, name, func(dept string) bool { return CanEditDepartment(u, dept) })
	if err != nil {
		v.Errors = []string{"บันทึกไม่สำเร็จ: " + err.Error()}
		return
	}
	if res.Saved == 0 {
		v.Errors = []string{"ไม่มีแถวที่บันทึกได้"}
		v.setRows(res.Checked)
		return
	}
	v.Message = fmt.Sprintf("บันทึกแล้ว %d แถว (ข้าม %d แถว)", res.Saved, res.Skipped)
	v.setRows(res.Saveds)
}
