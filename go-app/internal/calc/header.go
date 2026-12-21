package calc

import (
	"fmt"
	"strings"
	"time"
)

// หัวตารางเอกสาร "สรุปค่าจัดการพลังงาน" — สร้างอัตโนมัติ ผู้ตรวจแก้รายช่องเฉพาะงวดได้ (bill.headerOverrides)

type HeaderField struct{ Key, Label string }

var HeaderFields = []HeaderField{
	{"projectName", "ชื่อโครงการ"},
	{"contractNo", "เลขที่สัญญา"},
	{"contractLife", "อายุสัญญา"},
	{"serviceStart", "วันที่เริ่มให้บริการ"},
	{"feeMonth", "ค่าจัดการพลังงานเดือน"},
	{"periodNo", "งวดการจ่ายเงินที่"},
	{"tariffType", "ประเภทอัตรา"},
	{"readDate", "วันที่อ่านหน่วย"},
	{"shareRatio", "อัตราส่วนแบ่งค่าจัดการพลังงาน"},
	{"meterNos", "หมายเลขเครื่องวัด"},
}

type HeaderValues map[string]string

type HeaderSource struct {
	ProjectFullName, ProjectName, ContractNo string
	LifeYears, LifeMonths                    int
	ServiceStart                             time.Time
	Period                                   Period
	Index, TotalPeriods                      int
	TariffType                               string
	ReadDate                                 *time.Time
	Share                                    *Share
	MeterNos                                 []string
}

func ShareRatioText(pea, company string) string {
	return fmt.Sprintf("การไฟฟ้าส่วนภูมิภาค : %s%% บริษัท : %s%%", pea, company)
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

func AutoHeader(s HeaderSource) HeaderValues {
	name := s.ProjectFullName
	if name == "" {
		name = s.ProjectName
	}
	sd := s.ServiceStart
	share := "-"
	if s.Share != nil {
		share = ShareRatioText(s.Share.Pea.String(), s.Share.Company.String())
	}
	return HeaderValues{
		"projectName":  name,
		"contractNo":   orDash(s.ContractNo),
		"contractLife": contractLifeText(s.LifeYears, s.LifeMonths),
		"serviceStart": DateTH(&sd, true),
		"feeMonth":     PeriodLabelTH(s.Period, true),
		"periodNo":     fmt.Sprintf("%d/%d", s.Index, s.TotalPeriods),
		"tariffType":   orDash(s.TariffType),
		"readDate":     DateTH(s.ReadDate, true),
		"shareRatio":   share,
		"meterNos":     orDash(strings.Join(s.MeterNos, ", ")),
	}
}

// EffectiveHeader ค่าอัตโนมัติ + ค่าที่ผู้ตรวจแก้
func EffectiveHeader(auto HeaderValues, ov map[string]string) HeaderValues {
	out := HeaderValues{}
	for _, f := range HeaderFields {
		if v, ok := ov[f.Key]; ok && strings.TrimSpace(v) != "" {
			out[f.Key] = v
		} else {
			out[f.Key] = auto[f.Key]
		}
	}
	return out
}

// ---- หน้าใบสรุปรายเดือน

type ReportPage struct {
	N      int
	Label  string
	Detail bool
}

var ReportPages = []ReportPage{
	{1, "หนังสือยืนยันค่าจัดการพลังงาน (สำหรับ กฟภ.)", false},
	{2, "สรุปค่าจัดการพลังงาน (สำหรับผู้รับบริการ)", false},
	{3, "ใบสรุปรายละเอียด — ภาพรวม/รหัสหมายเหตุ", true},
	{5, "รายละเอียดตามเครื่องวัดพลังงาน (แยกรายมิเตอร์)", true},
	{6, "สถิติรายเดือน + ย้อนหลัง", true},
	{7, "ตารางเปรียบเทียบประมาณการ", true},
	{4, "ข้อมูลเลขอ่านมิเตอร์สะสม (ภาพโปรแกรม CEWE)", true},
}

type VisiblePage struct {
	ReportPage
	No  int
	Sub int
}

type Visible struct {
	Pages       []VisiblePage
	Total       int
	DetailTotal int
	hide        map[int]bool
}

func (v Visible) Has(n int) bool { return !v.hide[n] }

func VisiblePages(hidden []int) Visible {
	hide := map[int]bool{}
	for _, h := range hidden {
		hide[h] = true
	}
	var shown []ReportPage
	detail := 0
	for _, p := range ReportPages {
		if !hide[p.N] {
			shown = append(shown, p)
			if p.Detail {
				detail++
			}
		}
	}
	v := Visible{Total: len(shown), DetailTotal: detail, hide: hide}
	di := 0
	for i, p := range shown {
		vp := VisiblePage{ReportPage: p, No: i + 1}
		if p.Detail {
			di++
			vp.Sub = di
		}
		v.Pages = append(v.Pages, vp)
	}
	return v
}

func contractLifeText(years, months int) string {
	if months > 0 {
		return fmt.Sprintf("%d ปี %d เดือน ( %d เดือน )", years, months, years*12+months)
	}
	return fmt.Sprintf("%d ปี ( %d เดือน )", years, years*12)
}
