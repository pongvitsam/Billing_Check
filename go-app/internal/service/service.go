// Package service ประเมินงวดของสถานที่/โครงการ (พอร์ตจาก src/lib/service.ts)
package service

import (
	"fmt"
	"strconv"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

type Thresholds struct{ LowPct, HighPct calc.Dec }

type Shared struct {
	Thresholds Thresholds
	SunHours   float64
}

func LoadShared(st *store.Store) Shared {
	low := calc.D(st.SettingOr("anomaly_low_pct", "50"))
	high := calc.D(st.SettingOr("anomaly_high_pct", "150"))
	sun := 4.0
	if v, err := strconv.ParseFloat(st.SettingOr("peak_sun_hours", "4"), 64); err == nil && v > 0 {
		sun = v
	}
	return Shared{Thresholds{low, high}, sun}
}

// Ctx = สถานที่ที่โหลดข้อมูลครบ + ตัวช่วยประมาณการ
type Ctx struct {
	Site     *store.Site
	Project  *store.Project
	Forecast calc.ForecastInput
	Shared   Shared
}

func BuildCtx(site *store.Site, sh Shared) *Ctx {
	f := calc.ForecastInput{FirstPeriod: site.FirstPeriod, LifeYears: site.Project.LifeYears, LifeMonths: site.Project.LifeMonths,
		Years: map[int]calc.YearPt{}, Overrides: map[int]calc.OvPt{}}
	for _, y := range site.ForecastYears {
		f.Years[y.YearNo] = calc.YearPt{Kwh: y.Kwh, Baht: y.Baht}
	}
	for _, o := range site.ForecastOverrides {
		f.Overrides[o.MonthNo] = calc.OvPt{Kwh: o.Kwh, Baht: o.Baht}
	}
	return &Ctx{Site: site, Project: site.Project, Forecast: f, Shared: sh}
}

func LoadSiteCtx(st *store.Store, siteID string) (*Ctx, error) {
	site, err := st.LoadSite(siteID)
	if err != nil {
		return nil, err
	}
	return BuildCtx(site, LoadShared(st)), nil
}

func LoadProjectCtxs(st *store.Store, projectID string) ([]*Ctx, error) {
	sites, err := st.LoadProjectSites(projectID)
	if err != nil {
		return nil, err
	}
	sh := LoadShared(st)
	out := make([]*Ctx, len(sites))
	for i, s := range sites {
		out[i] = BuildCtx(s, sh)
	}
	return out, nil
}

type MeterEval struct {
	MeterID, MeterNo, Name string
	Active                 bool
	ReadingID              string // "" = ยังไม่มี
	Latest, Previous       *calc.Tou
	NaturalPrevious        *calc.Tou
	PreviousSource         string // reading | initial | override | ""
	PreviousPeriod         string
	GapMonths              int
	IsReset, IsProblem     bool
	PreviousEstimated      bool
	OldFinal, NewStart     *calc.Tou
	Note, UpdatedBy        string
	UpdatedAt              *time.Time
	Usage                  calc.MeterUsage
}

type SiteEval struct {
	Period                string
	Index, TotalPeriods   int
	ContractYear          int
	MonthInYear           int
	BeforeStart, AfterEnd bool
	ReadDate              time.Time
	ReadDateIsDefault     bool
	Range                 calc.ReadRange
	Meters                []MeterEval
	BaseRate, PaidRate    *calc.Tou
	Share                 *calc.Share
	Forecast              *calc.ForecastMonth
	Bill                  *store.Bill
	Result                calc.SitePeriodResult
	Warnings              []string
}

func pickEffectiveRate(rates []store.Rate, siteID *string, at time.Time) *store.Rate {
	var best *store.Rate
	for i := range rates {
		r := &rates[i]
		if (siteID == nil) != (r.SiteID == nil) {
			continue
		}
		if siteID != nil && *r.SiteID != *siteID {
			continue
		}
		if !r.EffectiveFrom.After(at) && (best == nil || r.EffectiveFrom.After(best.EffectiveFrom)) {
			best = r
		}
	}
	return best
}

func pickEffectiveTerm(ts []store.Term, at time.Time) *store.Term {
	var best *store.Term
	for i := range ts {
		t := &ts[i]
		if !t.EffectiveFrom.After(at) && (best == nil || t.EffectiveFrom.After(best.EffectiveFrom)) {
			best = t
		}
	}
	return best
}

type EvalOpts struct{ SkipAverage bool }

// EvaluateSite ประเมินสถานที่ ณ งวดที่กำหนด
func EvaluateSite(ctx *Ctx, period string, opts EvalOpts) *SiteEval {
	site, project := ctx.Site, ctx.Project
	index := calc.PeriodIndex(site.FirstPeriod, period)
	total := project.TotalMonths()
	ev := &SiteEval{Period: period, Index: index, TotalPeriods: total, BeforeStart: index < 1, AfterEnd: index > total}
	var warnings []string

	var bill, prevBill *store.Bill
	for _, b := range site.Bills {
		if b.Period == period {
			bill = b
		}
		if b.Period < period {
			prevBill = b
		}
	}
	readDate := calc.DefaultReadDate(period, site.ReadDay)
	if bill != nil && bill.ReadDate != nil {
		readDate = *bill.ReadDate
	}
	prevPeriod := calc.ShiftPeriod(period, -1)
	var prevReadDate *time.Time
	if prevBill != nil && prevBill.Period == prevPeriod && prevBill.ReadDate != nil {
		prevReadDate = prevBill.ReadDate
	} else if index > 1 {
		d := calc.DefaultReadDate(prevPeriod, site.ReadDay)
		prevReadDate = &d
	}
	rng := calc.ReadRangeOf(index, site.ServiceStart, prevReadDate, readDate)
	ev.Bill, ev.ReadDate, ev.ReadDateIsDefault, ev.Range = bill, readDate, bill == nil || bill.ReadDate == nil, rng

	for _, m := range site.Meters {
		active := !ev.BeforeStart && calc.MeterActiveIn(rng, m.InstalledAt, m.RemovedAt)
		var cur, last *store.Reading
		for _, r := range m.Readings {
			if r.Period == period {
				cur = r
			}
			if r.Period < period {
				last = r
			}
		}
		var latest, override, oldFinal, newStart *calc.Tou
		if cur != nil {
			l := cur.Latest
			latest = &l
			override = cur.PrevOverride.T()
			oldFinal, newStart = cur.OldFinal.T(), cur.NewStart.T()
		}
		var natural *calc.Tou
		naturalSource := ""
		if last != nil {
			l := last.Latest
			natural = &l
			naturalSource = "reading"
		} else {
			natural = m.Init.T()
			if natural != nil {
				naturalSource = "initial"
			}
		}
		previous, prevSource := natural, naturalSource
		if override != nil {
			previous, prevSource = override, "override"
		}
		gap := 0
		if last != nil && naturalSource == "reading" && last.Period != prevPeriod {
			gap = calc.MonthsBetween(last.Period, period) - 1
		}
		isReset := cur != nil && cur.IsReset
		isProblem := cur != nil && cur.IsProblem
		prevEst := last != nil && last.IsProblem
		var reset *calc.ResetInput
		if isReset {
			reset = &calc.ResetInput{OldFinal: oldFinal, NewStart: newStart}
		}
		usage := calc.ComputeMeterUsage(calc.MeterUsageInput{Active: active, Latest: latest, Previous: previous, Reset: reset})
		if active && isProblem {
			warnings = append(warnings, fmt.Sprintf("มิเตอร์ %s: มิเตอร์มีปัญหา — ใช้หน่วยที่กรอกเอง (ดูหมายเหตุงวด)", m.MeterNo))
		}
		if active && prevEst && override == nil && latest != nil {
			warnings = append(warnings, fmt.Sprintf(`มิเตอร์ %s: ครั้งก่อนเป็นค่าประมาณ (งวด %s มิเตอร์มีปัญหา) — ถ้าซ่อม/เปลี่ยนมิเตอร์แล้ว ให้กด "แก้ครั้งก่อน" เป็นเลขหน้าเครื่องจริง`, m.MeterNo, last.Period))
		}
		if active && gap > 0 && latest != nil {
			warnings = append(warnings, fmt.Sprintf("มิเตอร์ %s: ครั้งก่อนมาจากงวด %s (ไม่มีการอ่าน %d เดือน) หน่วยจะรวมหลายเดือน", m.MeterNo, last.Period, gap))
		}
		me := MeterEval{MeterID: m.ID, MeterNo: m.MeterNo, Name: m.Name, Active: active, Latest: latest, Previous: previous,
			NaturalPrevious: natural, PreviousSource: prevSource, GapMonths: gap, IsReset: isReset, IsProblem: isProblem,
			PreviousEstimated: prevEst, OldFinal: oldFinal, NewStart: newStart, Usage: usage}
		if last != nil {
			me.PreviousPeriod = last.Period
		}
		if cur != nil {
			me.ReadingID, me.Note, me.UpdatedBy = cur.ID, cur.Note, cur.UpdatedBy
			u := cur.UpdatedAt
			me.UpdatedAt = &u
		}
		ev.Meters = append(ev.Meters, me)
	}

	// เรท/ส่วนแบ่ง ที่มีผล ณ วันแรกของเดือนงวดนั้น
	y, mo := calc.PeriodParts(period)
	effAt := time.Date(y, time.Month(mo), 1, 0, 0, 0, 0, time.UTC)
	rate := pickEffectiveRate(project.Rates, &site.ID, effAt)
	if rate == nil {
		rate = pickEffectiveRate(project.Rates, nil, effAt)
	}
	if rate != nil {
		b, p := rate.Base, rate.Paid
		ev.BaseRate, ev.PaidRate = &b, &p
	}
	if t := pickEffectiveTerm(project.Terms, effAt); t != nil {
		ev.Share = &calc.Share{Pea: t.PeaSharePct, Company: t.CompanySharePct}
	}
	ev.Forecast = ctx.Forecast.Month(index)

	var histAvg *calc.Dec
	if (ev.Forecast == nil || ev.Forecast.Kwh == nil) && !opts.SkipAverage {
		var vals []calc.Dec
		for k := 1; k <= 6; k++ {
			e := EvaluateSite(ctx, calc.ShiftPeriod(period, -k), EvalOpts{SkipAverage: true})
			if e.Result.MetersComplete && e.Result.TotalKwh.IsPositive() {
				vals = append(vals, e.Result.TotalKwh)
			}
		}
		if len(vals) >= 2 {
			sum := calc.Zero
			for _, v := range vals {
				sum = sum.Add(v)
			}
			a := sum.Div(calc.DI(int64(len(vals))))
			histAvg = &a
		}
	}

	in := calc.SitePeriodInput{BaseRate: ev.BaseRate, PaidRate: ev.PaidRate, Share: ev.Share, VatPct: project.VatPercent,
		HistoricalAvgKwh: histAvg, LowPct: ctx.Shared.Thresholds.LowPct, HighPct: ctx.Shared.Thresholds.HighPct}
	for _, x := range ev.Meters {
		in.Meters = append(in.Meters, calc.MeterIn{MeterID: x.MeterID, MeterNo: x.MeterNo, Usage: x.Usage})
	}
	if ev.Forecast != nil {
		in.Forecast = &calc.ForecastPt{Kwh: ev.Forecast.Kwh, Baht: ev.Forecast.Baht}
	}
	if bill != nil {
		in.AnomalyConfirmed = bill.AnomalyConfirmed
		in.Company = &calc.CompanyIn{Kwh: bill.CompanyKwh, Amount: bill.CompanyAmount}
	}
	ev.Result = calc.ComputeSitePeriod(in)
	if ev.BeforeStart {
		ev.Result.Issues = append([]calc.SiteIssue{{Code: "no_meters", Message: "งวดนี้อยู่ก่อนเริ่มให้บริการ", Blocking: true}}, ev.Result.Issues...)
		ev.Result.Complete = false
	}
	if ev.AfterEnd {
		warnings = append(warnings, "งวดนี้เกินอายุสัญญาแล้ว")
	}
	anyLatest := false
	for _, m := range ev.Meters {
		if m.Latest != nil {
			anyLatest = true
		}
	}
	if (bill == nil || bill.ReadDate == nil) && !ev.BeforeStart && anyLatest {
		warnings = append(warnings, "ยังไม่ได้กรอกวันที่อ่านหน่วย (ใช้วันที่ตามปกติแทน)")
	}
	if bill != nil && bill.ReadDate != nil && calc.PeriodOfReadDate(*bill.ReadDate) != period {
		warnings = append(warnings, fmt.Sprintf("วันที่อ่านหน่วยทำให้ช่วงอ่านสิ้นสุดในเดือน %s ไม่ใช่งวด %s — ตรวจว่าเลือกงวดถูกหรือไม่", calc.PeriodOfReadDate(*bill.ReadDate), period))
	}
	idx := index
	if idx < 1 {
		idx = 1
	}
	ev.ContractYear, ev.MonthInYear = calc.ContractYearOf(idx), calc.MonthInYearOf(idx)
	ev.Warnings = warnings
	return ev
}

type Status struct{ Key, Label string }

// SiteStatus before | empty | partial | error | anomaly | mismatch | ok | verified
func SiteStatus(ev *SiteEval) Status {
	if ev.BeforeStart {
		return Status{"before", "ยังไม่เริ่ม"}
	}
	var active []MeterEval
	for _, m := range ev.Meters {
		if m.Active {
			active = append(active, m)
		}
	}
	entered := 0
	for _, m := range active {
		if m.Latest != nil {
			entered++
		}
	}
	r := &ev.Result
	switch {
	case entered == 0:
		return Status{"empty", "ยังไม่กรอก"}
	case entered < len(active):
		return Status{"partial", "กรอกไม่ครบ"}
	case r.HasIssue("meter_error") || r.HasIssue("no_rate") || r.HasIssue("no_share"):
		return Status{"error", "ข้อมูลผิดพลาด"}
	case r.Anomaly != "" && (ev.Bill == nil || !ev.Bill.AnomalyConfirmed):
		return Status{"anomaly", "ค่าผิดปกติ"}
	case r.HasIssue("company_mismatch"):
		return Status{"mismatch", "ไม่ตรงกับบริษัท"}
	case ev.Bill != nil && ev.Bill.Verified:
		return Status{"verified", "ตรวจแล้ว"}
	}
	return Status{"ok", "ครบ"}
}

type ProjectEvalRow struct {
	Ctx    *Ctx
	Ev     *SiteEval
	Status Status
}

type Totals struct {
	Sites, CompleteSites                            int
	KwhOn, KwhOff, KwhHol, TotalKwh                 calc.Dec
	BaseAmount, Amount, Vat, PeaShare, CompanyShare calc.Dec
	ForecastKwh, ForecastBaht                       calc.Dec
}

func EvaluateProject(st *store.Store, projectID, period string) ([]ProjectEvalRow, Totals, error) {
	ctxs, err := LoadProjectCtxs(st, projectID)
	if err != nil {
		return nil, Totals{}, err
	}
	var rows []ProjectEvalRow
	var evs []*SiteEval
	for _, c := range ctxs {
		ev := EvaluateSite(c, period, EvalOpts{})
		if !c.Site.Active {
			any := false
			for _, m := range ev.Meters {
				if m.Latest != nil {
					any = true
				}
			}
			if !any {
				continue
			}
		}
		rows = append(rows, ProjectEvalRow{c, ev, SiteStatus(ev)})
		evs = append(evs, ev)
	}
	return rows, Summarize(evs), nil
}

// Summarize ยอดรวม — นับเฉพาะสถานที่ที่ข้อมูลครบ
func Summarize(evs []*SiteEval) Totals {
	t := Totals{Sites: len(evs)}
	add := func(a *calc.Dec, b *calc.Dec) {
		if b != nil {
			*a = a.Add(*b)
		}
	}
	for _, e := range evs {
		if e.BeforeStart {
			continue
		}
		r := &e.Result
		if !r.Complete {
			continue
		}
		t.CompleteSites++
		t.KwhOn, t.KwhOff, t.KwhHol = t.KwhOn.Add(r.Kwh.On), t.KwhOff.Add(r.Kwh.Off), t.KwhHol.Add(r.Kwh.Hol)
		t.TotalKwh = t.TotalKwh.Add(r.TotalKwh)
		add(&t.BaseAmount, r.BaseAmount)
		add(&t.Amount, r.Amount)
		add(&t.Vat, r.Vat)
		add(&t.PeaShare, r.PeaShare)
		add(&t.CompanyShare, r.CompanyShare)
		add(&t.ForecastKwh, r.ForecastKwh)
		add(&t.ForecastBaht, r.ForecastBaht)
	}
	return t
}

type StatMonth struct {
	Period string
	Ev     *SiteEval
	Has    bool
}

type YearTotals struct {
	KwhOn, KwhOff, KwhHol, BahtOn, BahtOff, BahtHol, Kwh, Amount, BaseAmount calc.Dec
	Max, Min                                                                 *calc.Dec
	Count                                                                    int
}

func yearTotals(evs []*SiteEval) YearTotals {
	var t YearTotals
	for _, e := range evs {
		r := &e.Result
		t.Count++
		t.KwhOn, t.KwhOff, t.KwhHol = t.KwhOn.Add(r.Kwh.On), t.KwhOff.Add(r.Kwh.Off), t.KwhHol.Add(r.Kwh.Hol)
		if r.AmountLines != nil {
			t.BahtOn, t.BahtOff, t.BahtHol = t.BahtOn.Add(r.AmountLines.On), t.BahtOff.Add(r.AmountLines.Off), t.BahtHol.Add(r.AmountLines.Hol)
		}
		t.Kwh = t.Kwh.Add(r.TotalKwh)
		if r.Amount != nil {
			t.Amount = t.Amount.Add(*r.Amount)
		}
		if r.BaseAmount != nil {
			t.BaseAmount = t.BaseAmount.Add(*r.BaseAmount)
		}
		v := r.TotalKwh
		if t.Max == nil || v.GreaterThan(*t.Max) {
			mx := v
			t.Max = &mx
		}
		if t.Min == nil || v.LessThan(*t.Min) {
			mn := v
			t.Min = &mn
		}
	}
	return t
}

// CalendarYearStats สถิติรายเดือนของปีปฏิทิน (ม.ค.–ธ.ค.); upto = ไม่เกินงวดนี้ ("" = ทั้งหมด)
func CalendarYearStats(ctx *Ctx, yearCE int, upto string) ([]StatMonth, YearTotals) {
	months := make([]StatMonth, 12)
	var have []*SiteEval
	for i := range months {
		p := fmt.Sprintf("%04d-%02d", yearCE, i+1)
		ev := EvaluateSite(ctx, p, EvalOpts{SkipAverage: true})
		has := !ev.BeforeStart && ev.Result.Complete && (upto == "" || p <= upto)
		months[i] = StatMonth{p, ev, has}
		if has {
			have = append(have, ev)
		}
	}
	return months, yearTotals(have)
}

type YearHist struct {
	YearCE, YearBE int
	YearTotals
}

// YearlyHistory สถิติย้อนหลังรายปีปฏิทิน เริ่มปีที่เริ่มให้บริการ
func YearlyHistory(ctx *Ctx, rows int, upto string) []YearHist {
	start := ctx.Site.ServiceStart.Year()
	out := make([]YearHist, rows)
	for i := range out {
		_, t := CalendarYearStats(ctx, start+i, upto)
		out[i] = YearHist{start + i, start + i + 543, t}
	}
	return out
}

type CompareRow struct {
	MonthNo, Index int
	Period, Label  string
	Forecast       *calc.ForecastMonth
	Ev             *SiteEval
}

type YearComparison struct {
	Rows                                                   []CompareRow
	Year                                                   *calc.YearPt
	FKwhElapsed, FBahtElapsed, Kwh, Base, Amount, DiffBaht calc.Dec
	DiffKwh                                                calc.Dec
	DiffPct                                                *calc.Dec
	TitleYearBE                                            int
	AnyActual                                              bool
}

// ContractYearComparison ตารางเปรียบเทียบประมาณการกับผลจริงของปีสัญญาที่ N
func ContractYearComparison(ctx *Ctx, contractYear int, upto string) YearComparison {
	first := (contractYear-1)*12 + 1
	yc := YearComparison{}
	for i := 0; i < 12; i++ {
		idx := first + i
		p := calc.PeriodByIndex(ctx.Site.FirstPeriod, idx)
		fc := ctx.Forecast.Month(idx)
		var ev *SiteEval
		if upto == "" || p <= upto {
			e := EvaluateSite(ctx, p, EvalOpts{SkipAverage: true})
			if e.Result.Complete {
				ev = e
			}
		}
		_, m := calc.PeriodParts(p)
		row := CompareRow{MonthNo: i + 1, Index: idx, Period: p, Forecast: fc, Ev: ev,
			Label: fmt.Sprintf("%s - งวดที่ %d", calc.ThMonthsFull[m-1], idx)}
		yc.Rows = append(yc.Rows, row)
		if ev == nil {
			continue
		}
		yc.AnyActual = true
		res := &ev.Result
		yc.Kwh = yc.Kwh.Add(res.TotalKwh)
		if res.BaseAmount != nil {
			yc.Base = yc.Base.Add(*res.BaseAmount)
		}
		if res.Amount != nil {
			yc.Amount = yc.Amount.Add(*res.Amount)
		}
		if fc != nil && fc.Kwh != nil {
			yc.FKwhElapsed = yc.FKwhElapsed.Add(*fc.Kwh)
		}
		if fc != nil && fc.Baht != nil {
			yc.FBahtElapsed = yc.FBahtElapsed.Add(*fc.Baht)
		}
		if res.DiffBaht != nil {
			yc.DiffBaht = yc.DiffBaht.Add(*res.DiffBaht)
		}
	}
	if y, ok := ctx.Forecast.Years[contractYear]; ok {
		yc.Year = &y
	}
	yc.DiffKwh = yc.Kwh.Sub(yc.FKwhElapsed)
	if yc.FKwhElapsed.IsPositive() {
		p := yc.DiffKwh.Div(yc.FKwhElapsed).Mul(calc.DI(100)).Round(2)
		yc.DiffPct = &p
	}
	yy, _ := calc.PeriodParts(calc.PeriodByIndex(ctx.Site.FirstPeriod, first))
	yc.TitleYearBE = yy + 543
	return yc
}

// CurrentPeriod เดือนนี้ตามเวลาไทย
func CurrentPeriod() string {
	t := time.Now().UTC().Add(7 * time.Hour)
	return fmt.Sprintf("%04d-%02d", t.Year(), int(t.Month()))
}

// SiteHeader หัวตารางเอกสารของงวด
type Header struct {
	Auto      calc.HeaderValues
	Overrides map[string]string
	Values    calc.HeaderValues
}

func SiteHeaderOf(ctx *Ctx, ev *SiteEval) Header {
	var nos []string
	for _, m := range ev.Meters {
		if m.Active {
			nos = append(nos, m.MeterNo)
		}
	}
	rd := ev.ReadDate
	auto := calc.AutoHeader(calc.HeaderSource{
		ProjectFullName: ctx.Project.FullName, ProjectName: ctx.Project.Name, ContractNo: ctx.Project.ContractNo,
		LifeYears: ctx.Project.LifeYears, LifeMonths: ctx.Project.LifeMonths, ServiceStart: ctx.Site.ServiceStart, Period: ev.Period, Index: ev.Index,
		TotalPeriods: ev.TotalPeriods, TariffType: ctx.Site.TariffType, ReadDate: &rd, Share: ev.Share, MeterNos: nos})
	var ov map[string]string
	if ev.Bill != nil {
		ov = ev.Bill.HeaderOverrides
	}
	return Header{auto, ov, calc.EffectiveHeader(auto, ov)}
}
