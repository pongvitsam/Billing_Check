package web

import "html/template"

// หัวกระดาษใบสรุป: ข้อมูลบริษัท + โลโก้บริษัท (หน้า 1) + โลโก้ กฟภ. (หน้า 2)
// เก็บในตาราง settings (โลโก้เป็น data URL) — พอร์ตจาก src/lib/letterhead.ts

const (
	letterheadKeyInfo    = "letterhead_company_info"
	letterheadKeyCompany = "letterhead_logo_company"
	letterheadKeyPea     = "letterhead_logo_pea"
	maxLogoBytes         = 400 * 1024
)

// Letterhead ใช้ในหน้าใบสรุป: <img src="{{.CompanyLogo}}"> (ชนิด template.URL ให้ data: URL ผ่านตัวกรองของ html/template)
// ค่าว่าง ("") = ยังไม่ได้อัปโหลด
type Letterhead struct {
	Info        string
	CompanyLogo template.URL
	PeaLogo     template.URL
}

// Letterhead อ่านหัวกระดาษใบสรุปจากตาราง settings
func (s *Server) Letterhead() Letterhead {
	return Letterhead{
		Info:        s.St.SettingOr(letterheadKeyInfo, ""),
		CompanyLogo: template.URL(s.St.SettingOr(letterheadKeyCompany, "")),
		PeaLogo:     template.URL(s.St.SettingOr(letterheadKeyPea, "")),
	}
}
