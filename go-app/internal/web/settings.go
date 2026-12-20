package web

import (
	"encoding/base64"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /settings", s.Admin(s.settingsPage))
		s.mux.HandleFunc("POST /settings/anomaly", s.pjAdmin(s.settingsAnomaly))
		s.mux.HandleFunc("POST /settings/sun", s.pjAdmin(s.settingsSun))
		s.mux.HandleFunc("POST /settings/letterhead", s.pjAdmin(s.settingsLetterhead))
		s.mux.HandleFunc("POST /settings/seed", s.pjAdmin(s.settingsSeed))
	})
}

func (s *Server) settingsPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	sh := service.LoadShared(s.St)
	data := map[string]any{
		"Low": sh.Thresholds.LowPct.String(), "High": sh.Thresholds.HighPct.String(),
		"Sun":        strconv.FormatFloat(sh.SunHours, 'f', -1, 64),
		"Letterhead": s.Letterhead(),
	}
	s.Render(w, r, u, "settings", "ตั้งค่า", "/settings", data)
}

// jsNumber เหมือน Number(x) ของ JS: ว่าง = 0, ไม่ใช่ตัวเลข = NaN
func pjJSNumber(s string) (float64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, true
	}
	v, err := strconv.ParseFloat(s, 64)
	return v, err == nil
}

func (s *Server) settingsAnomaly(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	f := NewForm(r)
	low, ok1 := pjJSNumber(f.Str("anomaly_low_pct"))
	high, ok2 := pjJSNumber(f.Str("anomaly_high_pct"))
	if !ok1 || !ok2 || !(low >= 0 && low < 100 && high > 100) {
		return pjErr("เกณฑ์ต่ำต้อง 0-99 และเกณฑ์สูงต้องมากกว่า 100")
	}
	ls, hs := strconv.FormatFloat(low, 'f', -1, 64), strconv.FormatFloat(high, 'f', -1, 64)
	if err := s.St.SetSetting("anomaly_low_pct", ls); err != nil {
		return pjFail(err)
	}
	if err := s.St.SetSetting("anomaly_high_pct", hs); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "settings", "anomaly", "update", "เกณฑ์ค่าผิดปกติ ต่ำกว่า "+ls+"% / สูงกว่า "+hs+"%", nil, nil)
	return pjOK("บันทึกแล้ว")
}

func (s *Server) settingsSun(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	f := NewForm(r)
	v, ok := pjJSNumber(f.Str("peak_sun_hours"))
	if !ok || !(v > 0 && v <= 24) {
		return pjErr("ชั่วโมงแดดต่อวันต้องมากกว่า 0 และไม่เกิน 24")
	}
	vs := strconv.FormatFloat(v, 'f', -1, 64)
	if err := s.St.SetSetting("peak_sun_hours", vs); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "settings", "peak_sun_hours", "update", "ชั่วโมงแดดต่อวัน "+vs+" ชม.", nil, nil)
	return pjOK("บันทึกแล้ว")
}

// settingsLetterhead หัวกระดาษใบสรุป: ข้อมูลบริษัท + โลโก้ (อัปโหลดใหม่ / ลบ)
func (s *Server) settingsLetterhead(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	f := NewForm(r)
	type upd struct{ key, val string }
	updates := []upd{{letterheadKeyInfo, strings.TrimSpace(f.Raw("companyInfo"))}}
	logos := []struct{ key, field, label string }{
		{letterheadKeyCompany, "logoCompany", "โลโก้บริษัท"},
		{letterheadKeyPea, "logoPea", "โลโก้ กฟภ."},
	}
	allowed := map[string]bool{"image/png": true, "image/jpeg": true, "image/webp": true}
	for _, lg := range logos {
		if f.Raw(lg.field+"_remove") == "1" {
			updates = append(updates, upd{lg.key, ""})
		}
		if r.MultipartForm == nil || len(r.MultipartForm.File[lg.field]) == 0 {
			continue
		}
		fh := r.MultipartForm.File[lg.field][0]
		if fh.Size == 0 {
			continue
		}
		if fh.Size > maxLogoBytes {
			f.Err("%s: ไฟล์ใหญ่เกิน %d KB", lg.label, maxLogoBytes/1024)
			continue
		}
		file, err := fh.Open()
		if err != nil {
			f.Err("%s: เปิดไฟล์ไม่ได้", lg.label)
			continue
		}
		data, err := io.ReadAll(io.LimitReader(file, maxLogoBytes+1))
		file.Close()
		if err != nil || len(data) > maxLogoBytes {
			f.Err("%s: อ่านไฟล์ไม่ได้ หรือไฟล์ใหญ่เกิน %d KB", lg.label, maxLogoBytes/1024)
			continue
		}
		ct := http.DetectContentType(data)
		if !allowed[ct] {
			f.Err("%s: ต้องเป็นไฟล์ PNG / JPG / WEBP", lg.label)
			continue
		}
		updates = append(updates, upd{lg.key, "data:" + ct + ";base64," + base64.StdEncoding.EncodeToString(data)})
	}
	if !f.OK() {
		return pjFormErr(f)
	}
	for _, x := range updates {
		if err := s.St.SetSetting(x.key, x.val); err != nil {
			return pjFail(err)
		}
	}
	s.St.Audit(u, "settings", "letterhead", "update", "แก้หัวกระดาษใบสรุป (ข้อมูลบริษัท/โลโก้)", nil, nil)
	return pjOK("บันทึกหัวกระดาษแล้ว")
}

// settingsSeed นำเข้าข้อมูลตั้งต้น (กปภ. ระยะ 1–2 + ตัวอย่างแม่ริม) — รันซ้ำได้ ไม่เขียนทับของเดิม
func (s *Server) settingsSeed(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	sum, err := store.SeedPWA(s.St)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "settings", "seed", "import", "นำเข้าข้อมูลตั้งต้นโครงการ กปภ. ระยะ 1–2: "+sum, nil, nil)
	return pjOK(sum)
}
