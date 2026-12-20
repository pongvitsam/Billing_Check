package calc

import (
	"fmt"
	"time"
)

// 3 อัตรา: A = On-peak, B = Off-peak, C = Holiday
var TouKeys = []string{"on", "off", "hol"}

var TouLabel = map[string]string{"on": "ON PEAK (RATE A)", "off": "OFF PEAK (RATE B)", "hol": "HOLIDAY (RATE C)"}
var TouShort = map[string]string{"on": "A On", "off": "B Off", "hol": "C Hol"}

type Tou struct{ On, Off, Hol Dec }

func (t Tou) Get(k string) Dec {
	switch k {
	case "on":
		return t.On
	case "off":
		return t.Off
	}
	return t.Hol
}

func (t Tou) Map(f func(v Dec, k string) Dec) Tou {
	return Tou{On: f(t.On, "on"), Off: f(t.Off, "off"), Hol: f(t.Hol, "hol")}
}
func (t Tou) Sum() Dec      { return t.On.Add(t.Off).Add(t.Hol) }
func (t Tou) Add(o Tou) Tou { return t.Map(func(v Dec, k string) Dec { return v.Add(o.Get(k)) }) }
func TouZero() Tou          { return Tou{Zero, Zero, Zero} }
func TouP(t Tou) *Tou       { return &t }
func TouFromStr(on, off, hol string) *Tou {
	if on == "" || off == "" || hol == "" {
		return nil
	}
	return &Tou{D(on), D(off), D(hol)}
}

// TouFromPtr คืน nil ถ้าตัวใดตัวหนึ่งเป็น nil
func TouFromPtr(on, off, hol *Dec) *Tou {
	if on == nil || off == nil || hol == nil {
		return nil
	}
	return &Tou{*on, *off, *hol}
}

type MeterStatus string

const (
	MeterOK              MeterStatus = "ok"
	MeterInactive        MeterStatus = "inactive"
	MeterMissing         MeterStatus = "missing"
	MeterNoInitial       MeterStatus = "no_initial"
	MeterNegative        MeterStatus = "negative"
	MeterResetIncomplete MeterStatus = "reset_incomplete"
)

var MeterStatusLabel = map[MeterStatus]string{
	MeterOK:              "ปกติ",
	MeterInactive:        "ไม่ใช้งานในงวดนี้",
	MeterMissing:         "ยังไม่กรอก",
	MeterNoInitial:       "ยังไม่มีค่าเริ่มต้นมิเตอร์",
	MeterNegative:        "เลขล่าสุดน้อยกว่าครั้งก่อน",
	MeterResetIncomplete: "เปลี่ยนมิเตอร์ แต่ไม่ระบุเลขสุดท้ายเครื่องเก่า",
}

type ResetInput struct{ OldFinal, NewStart *Tou }

type MeterUsageInput struct {
	Active   bool
	Latest   *Tou
	Previous *Tou
	Reset    *ResetInput
}

type MeterUsage struct {
	Status       MeterStatus
	Kwh          *Tou
	NegativeKeys []string
}

// ComputeMeterUsage kWh = ล่าสุด − ครั้งก่อน; เปลี่ยนมิเตอร์ = (เลขสุดท้ายเก่า − ครั้งก่อน) + (ล่าสุด − เลขเริ่มใหม่)
// ไม่คืนค่าติดลบเด็ดขาด
func ComputeMeterUsage(i MeterUsageInput) MeterUsage {
	if !i.Active {
		return MeterUsage{Status: MeterInactive}
	}
	if i.Latest == nil {
		return MeterUsage{Status: MeterMissing}
	}
	if i.Previous == nil {
		return MeterUsage{Status: MeterNoInitial}
	}
	prev := *i.Previous
	if i.Reset != nil {
		if i.Reset.OldFinal == nil {
			return MeterUsage{Status: MeterResetIncomplete}
		}
		ns := TouZero()
		if i.Reset.NewStart != nil {
			ns = *i.Reset.NewStart
		}
		oldPart := i.Reset.OldFinal.Map(func(v Dec, k string) Dec { return v.Sub(prev.Get(k)) })
		newPart := i.Latest.Map(func(v Dec, k string) Dec { return v.Sub(ns.Get(k)) })
		var neg []string
		for _, k := range TouKeys {
			if oldPart.Get(k).IsNegative() || newPart.Get(k).IsNegative() {
				neg = append(neg, k)
			}
		}
		if len(neg) > 0 {
			return MeterUsage{Status: MeterNegative, NegativeKeys: neg}
		}
		s := oldPart.Add(newPart)
		return MeterUsage{Status: MeterOK, Kwh: &s}
	}
	kwh := i.Latest.Map(func(v Dec, k string) Dec { return v.Sub(prev.Get(k)) })
	var neg []string
	for _, k := range TouKeys {
		if kwh.Get(k).IsNegative() {
			neg = append(neg, k)
		}
	}
	if len(neg) > 0 {
		return MeterUsage{Status: MeterNegative, NegativeKeys: neg}
	}
	return MeterUsage{Status: MeterOK, Kwh: &kwh}
}

// DiscountPct ส่วนลด % = (1 − เรทจ่ายจริง ÷ เรทฐาน) × 100
func DiscountPct(base, paid Tou) Tou {
	return base.Map(func(b Dec, k string) Dec {
		if b.IsZero() {
			return Zero
		}
		return DI(1).Sub(paid.Get(k).Div(b)).Mul(DI(100))
	})
}

// PaidFromDiscount หาเรทจ่ายจริงจาก % ส่วนลด — ปัด 4 ตำแหน่ง
func PaidFromDiscount(base, discount Tou) Tou {
	return base.Map(func(b Dec, k string) Dec {
		return Round(b.Mul(DI(1).Sub(discount.Get(k).Div(DI(100)))), 4)
	})
}

// AmountLines เงินรายอัตรา ปัด 2 ตำแหน่งรายบรรทัด แล้วรวม
func AmountLines(kwh, rate Tou) (Tou, Dec) {
	lines := kwh.Map(func(v Dec, k string) Dec { return Round(v.Mul(rate.Get(k)), 2) })
	return lines, lines.Sum()
}

type Share struct{ Pea, Company Dec }

type ForecastPt struct{ Kwh, Baht *Dec }

type MeterIn struct {
	MeterID, MeterNo string
	Usage            MeterUsage
}

type CompanyIn struct{ Kwh, Amount *Dec }

type SitePeriodInput struct {
	Meters           []MeterIn
	BaseRate         *Tou
	PaidRate         *Tou
	Share            *Share
	VatPct           Dec
	Forecast         *ForecastPt
	HistoricalAvgKwh *Dec
	LowPct, HighPct  Dec
	AnomalyConfirmed bool
	Company          *CompanyIn
}

type SiteIssue struct {
	Code     string // meter_missing meter_error no_rate no_share no_meters anomaly_low anomaly_high company_mismatch
	Message  string
	MeterNo  string
	Blocking bool
}

type CompanyCheck struct {
	KwhMatch, AmountMatch *bool
	KwhDiff, AmountDiff   *Dec
}

type SitePeriodResult struct {
	Kwh            Tou
	TotalKwh       Dec
	MetersComplete bool
	Complete       bool
	DiscountPct    *Tou
	BaseLines      *Tou
	BaseAmount     *Dec
	AmountLines    *Tou
	Amount         *Dec
	Vat            *Dec
	AmountInclVat  *Dec
	PeaShare       *Dec
	CompanyShare   *Dec
	ForecastKwh    *Dec
	ForecastBaht   *Dec
	DiffKwh        *Dec
	DiffBaht       *Dec
	DiffPct        *Dec
	Anomaly        string // "", "low", "high"
	CompanyCheck   *CompanyCheck
	Issues         []SiteIssue
}

func (r *SitePeriodResult) HasIssue(code string) bool {
	for _, i := range r.Issues {
		if i.Code == code {
			return true
		}
	}
	return false
}

func boolp(b bool) *bool { return &b }

// ComputeSitePeriod ค่าจัดการ = Σ ROUND(kWh × เรทจ่ายจริง, 2); ส่วน กฟภ. = ROUND(ค่าจัดการ × สัดส่วน, 2); ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ.
// ถ้ามิเตอร์ไม่ครบ/ผิดพลาด จะไม่คืนยอดเงิน
func ComputeSitePeriod(i SitePeriodInput) SitePeriodResult {
	var issues []SiteIssue
	kwh := TouZero()
	var active []MeterIn
	for _, m := range i.Meters {
		if m.Usage.Status != MeterInactive {
			active = append(active, m)
		}
	}
	if len(active) == 0 {
		issues = append(issues, SiteIssue{Code: "no_meters", Message: "ไม่มีมิเตอร์ที่ใช้งานในงวดนี้", Blocking: true})
	}
	for _, m := range active {
		switch {
		case m.Usage.Status == MeterOK && m.Usage.Kwh != nil:
			kwh = kwh.Add(*m.Usage.Kwh)
		case m.Usage.Status == MeterMissing:
			issues = append(issues, SiteIssue{Code: "meter_missing", MeterNo: m.MeterNo, Blocking: true, Message: fmt.Sprintf("มิเตอร์ %s: ยังไม่กรอก", m.MeterNo)})
		default:
			issues = append(issues, SiteIssue{Code: "meter_error", MeterNo: m.MeterNo, Blocking: true, Message: fmt.Sprintf("มิเตอร์ %s: %s", m.MeterNo, MeterStatusLabel[m.Usage.Status])})
		}
	}
	ratesOk := i.BaseRate != nil && i.PaidRate != nil
	if !ratesOk {
		issues = append(issues, SiteIssue{Code: "no_rate", Message: "ยังไม่ได้ตั้งเรทฐาน/เรทจ่ายจริงที่มีผล ณ งวดนี้", Blocking: true})
	}
	if i.Share == nil {
		issues = append(issues, SiteIssue{Code: "no_share", Message: "ยังไม่ได้ตั้งส่วนแบ่ง กฟภ./บริษัท", Blocking: true})
	}

	totalKwh := kwh.Sum()
	metersComplete := len(active) > 0
	for _, m := range active {
		if m.Usage.Status != MeterOK {
			metersComplete = false
		}
	}

	anomaly := ""
	var fk *Dec
	if i.Forecast != nil {
		fk = i.Forecast.Kwh
	}
	var refV *Dec
	refT := ""
	if fk != nil && fk.IsPositive() {
		refV, refT = fk, "ประมาณการ"
	} else if i.HistoricalAvgKwh != nil && i.HistoricalAvgKwh.IsPositive() {
		refV, refT = i.HistoricalAvgKwh, "ค่าเฉลี่ยย้อนหลัง"
	}
	if metersComplete && refV != nil {
		pct := totalKwh.Div(*refV).Mul(DI(100))
		if pct.LessThan(i.LowPct) {
			anomaly = "low"
		} else if pct.GreaterThan(i.HighPct) {
			anomaly = "high"
		}
		if anomaly != "" {
			word, code := "สูง", "anomaly_high"
			if anomaly == "low" {
				word, code = "ต่ำ", "anomaly_low"
			}
			tail := " ต้องยืนยันก่อนนับเข้ายอดรวม"
			if i.AnomalyConfirmed {
				tail = " (ยืนยันแล้ว)"
			}
			issues = append(issues, SiteIssue{Code: code, Blocking: !i.AnomalyConfirmed,
				Message: fmt.Sprintf("หน่วยรวม %s = %s%% ของ%s (%s) — %sผิดปกติ%s", totalKwh.StringFixed(4), Round(pct, 1).StringFixed(1), refT, refV.StringFixed(4), word, tail)})
		}
	}

	res := SitePeriodResult{Kwh: kwh, TotalKwh: totalKwh, MetersComplete: metersComplete, Anomaly: anomaly}
	if ratesOk {
		d := DiscountPct(*i.BaseRate, *i.PaidRate)
		res.DiscountPct = &d
	}
	if metersComplete && ratesOk {
		bl, bt := AmountLines(kwh, *i.BaseRate)
		pl, pt := AmountLines(kwh, *i.PaidRate)
		res.BaseLines, res.BaseAmount = &bl, &bt
		res.AmountLines, res.Amount = &pl, &pt
		vat := Round(pt.Mul(i.VatPct).Div(DI(100)), 2)
		incl := pt.Add(vat)
		res.Vat, res.AmountInclVat = &vat, &incl
		if i.Share != nil {
			pea := Round(pt.Mul(i.Share.Pea).Div(DI(100)), 2)
			co := pt.Sub(pea)
			res.PeaShare, res.CompanyShare = &pea, &co
		}
	}
	if i.Forecast != nil {
		res.ForecastKwh, res.ForecastBaht = i.Forecast.Kwh, i.Forecast.Baht
	}
	if metersComplete && res.ForecastKwh != nil {
		dk := totalKwh.Sub(*res.ForecastKwh)
		res.DiffKwh = &dk
		if !res.ForecastKwh.IsZero() {
			p := Round(dk.Div(*res.ForecastKwh).Mul(DI(100)), 2)
			res.DiffPct = &p
		}
	}
	if res.BaseAmount != nil && res.ForecastBaht != nil {
		db := res.BaseAmount.Sub(*res.ForecastBaht)
		res.DiffBaht = &db
	}

	if i.Company != nil && (i.Company.Kwh != nil || i.Company.Amount != nil) && metersComplete {
		cc := &CompanyCheck{}
		if i.Company.Kwh != nil {
			d := i.Company.Kwh.Sub(totalKwh)
			cc.KwhDiff = &d
			cc.KwhMatch = boolp(d.IsZero())
		}
		if i.Company.Amount != nil && res.Amount != nil {
			d := i.Company.Amount.Sub(*res.Amount)
			cc.AmountDiff = &d
			cc.AmountMatch = boolp(d.IsZero())
		}
		res.CompanyCheck = cc
		if (cc.KwhMatch != nil && !*cc.KwhMatch) || (cc.AmountMatch != nil && !*cc.AmountMatch) {
			msg := "ยอดไม่ตรงกับเอกสารบริษัท"
			if cc.KwhDiff != nil && !cc.KwhDiff.IsZero() {
				msg += " หน่วยต่าง " + cc.KwhDiff.StringFixed(4)
			}
			if cc.AmountDiff != nil && !cc.AmountDiff.IsZero() {
				msg += " เงินต่าง " + cc.AmountDiff.StringFixed(2) + " บาท"
			}
			issues = append(issues, SiteIssue{Code: "company_mismatch", Blocking: false, Message: msg})
		}
	}
	res.Issues = issues
	res.Complete = true
	for _, x := range issues {
		if x.Blocking {
			res.Complete = false
		}
	}
	return res
}

// Effective เลือกค่าที่มีผล ณ วันที่ (effectiveFrom ล่าสุดที่ไม่เกิน at)
func PickEffectiveIdx(from []time.Time, at time.Time) int {
	best := -1
	for i, f := range from {
		if !f.After(at) && (best < 0 || f.After(from[best])) {
			best = i
		}
	}
	return best
}
