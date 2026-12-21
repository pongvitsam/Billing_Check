package web

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

// หน้า "กรอกเลขอ่านมิเตอร์รายเดือน" (พอร์ตจาก src/app/(app)/readings/*)
// ส่วนคำนวณสดฝั่งเบราว์เซอร์ของเดิม → เรียก POST /readings/preview ที่คำนวณด้วย calc ของ Go (ตัวเลขตรงกับตอนบันทึก 100%)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /readings", s.Auth(s.readingsPage))
		s.mux.HandleFunc("POST /readings/preview", s.rdAPI(false, s.readingsPreview))
		s.mux.HandleFunc("POST /readings/save", s.rdAPI(true, s.readingsSave))
		s.mux.HandleFunc("POST /readings/verify", s.rdAPI(true, s.readingsVerify))
		s.mux.HandleFunc("POST /readings/cancel", s.rdAPI(true, s.readingsCancel))
		s.mux.HandleFunc("POST /readings/restore", s.rdAPI(true, s.readingsRestore))
		s.mux.HandleFunc("POST /readings/header", s.rdAPI(true, s.readingsHeader))
		s.mux.HandleFunc("GET /static/ocr/{file...}", s.ocrAsset)
	})
}

// ---------------------------------------------------------------- ตัวช่วยทั่วไป

type rdRaw struct{ On, Off, Hol string }

func (t rdRaw) get(k string) string {
	switch k {
	case "on":
		return t.On
	case "off":
		return t.Off
	}
	return t.Hol
}

func (t rdRaw) set(k, v string) rdRaw {
	switch k {
	case "on":
		t.On = v
	case "off":
		t.Off = v
	default:
		t.Hol = v
	}
	return t
}

func rdClean(s string) string { return strings.TrimSpace(strings.ReplaceAll(s, ",", "")) }

// tou: ครบทั้ง 3 ช่องและเป็นตัวเลขทั้งหมด จึงมีค่า (เหมือน toTou เดิม)
func (t rdRaw) tou() *calc.Tou {
	a, b, c := calc.DN(rdClean(t.On)), calc.DN(rdClean(t.Off)), calc.DN(rdClean(t.Hol))
	return calc.TouFromPtr(a, b, c)
}

func rdRawFromTou(t *calc.Tou) rdRaw {
	if t == nil {
		return rdRaw{}
	}
	return rdRaw{t.On.String(), t.Off.String(), t.Hol.String()}
}

func rdRawFromN(t store.TouN) rdRaw { return rdRawFromTou(t.T()) }

func rdKwh(d *calc.Dec) string  { return calc.Kwh(d) }
func rdBaht(d *calc.Dec) string { return calc.Baht(d) }

func rdSum(t *calc.Tou) string {
	if t == nil {
		return "-"
	}
	s := t.Sum()
	return calc.Kwh(&s)
}

func rdTouS(t *calc.Tou) map[string]string {
	if t == nil {
		return nil
	}
	return map[string]string{"on": t.On.String(), "off": t.Off.String(), "hol": t.Hol.String()}
}

func rdTouFixed(t *calc.Tou, dp int32) map[string]string {
	if t == nil {
		return nil
	}
	return map[string]string{"on": t.On.StringFixed(dp), "off": t.Off.StringFixed(dp), "hol": t.Hol.StringFixed(dp)}
}

func rdFixedP(d *calc.Dec, dp int32) *string {
	if d == nil {
		return nil
	}
	s := d.StringFixed(dp)
	return &s
}

func rdStrP(d *calc.Dec) *string {
	if d == nil {
		return nil
	}
	s := d.String()
	return &s
}

// วันที่/เวลาแบบ พ.ศ. เช่น 21/10/2569 14:30:00 (เวลาไทย)
func rdDateTimeBE(t time.Time) string {
	x := t.In(bangkok)
	return fmt.Sprintf("%02d/%02d/%d %02d:%02d:%02d", x.Day(), int(x.Month()), x.Year()+543, x.Hour(), x.Minute(), x.Second())
}

func rdISODate(t *time.Time) any {
	if t == nil || t.IsZero() {
		return nil
	}
	return calc.Ymd(*t) + "T00:00:00.000Z"
}

// ---------------------------------------------------------------- สถานะฟอร์มต่อมิเตอร์ (ค่าที่ผู้ใช้กรอกอยู่)

type rdState struct {
	Remove, Problem, Reset, PrevOv bool
	Latest, OldFinal, NewStart     rdRaw
	Prev, Init, Manual             rdRaw
}

func rdFirst(m *service.MeterEval) bool {
	return m.PreviousPeriod == "" && m.PreviousSource != "override"
}

// ค่าตั้งต้นของฟอร์มจากข้อมูลที่บันทึกไว้
func rdStateFromDB(m *service.MeterEval) *rdState {
	st := &rdState{Reset: m.IsReset, Problem: m.IsProblem, PrevOv: m.PreviousSource == "override"}
	st.Latest = rdRawFromTou(m.Latest)
	st.OldFinal, st.NewStart = rdRawFromTou(m.OldFinal), rdRawFromTou(m.NewStart)
	st.Prev = rdRawFromTou(m.Previous)
	if rdFirst(m) {
		if m.NaturalPrevious != nil {
			st.Init = rdRawFromTou(m.NaturalPrevious)
		} else {
			st.Init = rdRawFromTou(m.Previous)
		}
	}
	if m.IsProblem {
		st.Manual = rdRawFromTou(m.Usage.Kwh)
	}
	return st
}

func rdFormTou(r *http.Request, prefix string) rdRaw {
	return rdRaw{r.PostFormValue(prefix + "_on"), r.PostFormValue(prefix + "_off"), r.PostFormValue(prefix + "_hol")}
}

func rdStateFromForm(r *http.Request, m *service.MeterEval) *rdState {
	p := "m_" + m.MeterID
	return &rdState{
		Remove:   r.PostFormValue(p+"_remove") == "1",
		Problem:  r.PostFormValue(p+"_problem") == "1",
		Reset:    r.PostFormValue(p+"_reset") == "1",
		PrevOv:   r.PostFormValue(p+"_prevov") == "1",
		Latest:   rdFormTou(r, p+"_latest"),
		OldFinal: rdFormTou(r, p+"_oldfinal"),
		NewStart: rdFormTou(r, p+"_newstart"),
		Prev:     rdFormTou(r, p+"_prev"),
		Init:     rdFormTou(r, p+"_init"),
		Manual:   rdFormTou(r, p+"_manual"),
	}
}

type rdInput struct {
	States           map[string]*rdState
	ReadDate         string
	CompanyKwh       string
	CompanyAmount    string
	AnomalyConfirmed bool
}

// ---------------------------------------------------------------- สภาพแวดล้อมของคำขอ

type rdEnv struct {
	Ctx     *service.Ctx
	Ev      *service.SiteEval
	User    *store.User
	Period  string
	IsAdmin bool
	HistAvg *calc.Dec
	Header  service.Header
}

func (s *Server) rdLoad(u *store.User, siteID, period string) (*rdEnv, error) {
	ctx, err := service.LoadSiteCtx(s.St, siteID)
	if err != nil {
		return nil, err
	}
	ev := service.EvaluateSite(ctx, period, service.EvalOpts{})
	env := &rdEnv{Ctx: ctx, Ev: ev, User: u, Period: period, IsAdmin: u.Role == store.RoleAdmin}
	env.Header = service.SiteHeaderOf(ctx, ev)
	// ค่าเฉลี่ยย้อนหลัง (ใช้ตรวจค่าผิดปกติเมื่อไม่มีประมาณการ) — ตรรกะเดียวกับ service.EvaluateSite
	if ev.Forecast == nil || ev.Forecast.Kwh == nil {
		var vals []calc.Dec
		for k := 1; k <= 6; k++ {
			e := service.EvaluateSite(ctx, calc.ShiftPeriod(period, -k), service.EvalOpts{SkipAverage: true})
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
			env.HistAvg = &a
		}
	}
	return env, nil
}

// แก้ "ครั้งก่อน": ผู้ดูแลเสมอ · ผู้ใช้ทั่วไปเมื่อครั้งก่อนเป็นค่าประมาณ (งวดก่อนมิเตอร์มีปัญหา)
func (e *rdEnv) canOv(m *service.MeterEval) bool { return e.IsAdmin || m.PreviousEstimated }

func (e *rdEnv) canUnlock() bool { return CanEditDepartment(e.User, e.Ctx.Project.Department) }

func (e *rdEnv) readOnly() bool { return e.User.Role == store.RoleViewer }

func (e *rdEnv) locked() bool {
	return e.readOnly() || (e.Ev.Bill != nil && e.Ev.Bill.Verified) // งวดที่ตรวจแล้วล็อกทุกคน ต้องกด "ปลดล็อก" ก่อนจึงแก้ได้
}

// ค่าตั้งต้นของฟอร์มทั้งหมดจากข้อมูลที่บันทึกไว้
func (e *rdEnv) inputFromDB() *rdInput {
	in := &rdInput{States: map[string]*rdState{}}
	for i := range e.Ev.Meters {
		m := &e.Ev.Meters[i]
		in.States[m.MeterID] = rdStateFromDB(m)
	}
	rd := e.Ev.ReadDate
	in.ReadDate = calc.Ymd(rd)
	if b := e.Ev.Bill; b != nil {
		if b.ReadDate != nil {
			in.ReadDate = calc.Ymd(*b.ReadDate)
		}
		if b.CompanyKwh != nil {
			in.CompanyKwh = b.CompanyKwh.String()
		}
		if b.CompanyAmount != nil {
			in.CompanyAmount = b.CompanyAmount.String()
		}
		in.AnomalyConfirmed = b.AnomalyConfirmed
	}
	return in
}

func (e *rdEnv) inputFromForm(r *http.Request) *rdInput {
	in := &rdInput{States: map[string]*rdState{}, ReadDate: strings.TrimSpace(r.PostFormValue("readDate")),
		CompanyKwh: r.PostFormValue("companyKwh"), CompanyAmount: r.PostFormValue("companyAmount"),
		AnomalyConfirmed: r.PostFormValue("anomalyConfirmed") == "1"}
	for i := range e.Ev.Meters {
		m := &e.Ev.Meters[i]
		in.States[m.MeterID] = rdStateFromForm(r, m)
	}
	return in
}

// ---------------------------------------------------------------- คำนวณจากค่าในฟอร์ม (= useMemo "preview" ของเดิม)

type rdMeterCalc struct {
	M        *service.MeterEval
	St       *rdState
	Previous *calc.Tou
	Latest   *calc.Tou
	Usage    calc.MeterUsage
}

type rdCalc struct {
	Meters   []rdMeterCalc
	Res      calc.SitePeriodResult
	ReadDate *time.Time
}

func (e *rdEnv) compute(in *rdInput) *rdCalc {
	out := &rdCalc{}
	var inputs []calc.MeterIn
	for i := range e.Ev.Meters {
		m := &e.Ev.Meters[i]
		s := in.States[m.MeterID]
		var previous *calc.Tou
		switch {
		case s.PrevOv && e.canOv(m):
			previous = s.Prev.tou()
		case rdFirst(m):
			previous = s.Init.tou()
			if previous == nil {
				previous = m.NaturalPrevious
			}
		case e.canOv(m):
			previous = m.NaturalPrevious
		default:
			previous = m.Previous
		}
		var manual *calc.Tou
		if s.Problem {
			manual = s.Manual.tou()
		}
		var latest *calc.Tou
		switch {
		case s.Remove:
		case s.Problem:
			if previous != nil && manual != nil {
				l := calc.Tou{On: previous.On.Add(manual.On), Off: previous.Off.Add(manual.Off), Hol: previous.Hol.Add(manual.Hol)}
				latest = &l
			}
		default:
			latest = s.Latest.tou()
		}
		var reset *calc.ResetInput
		if s.Reset && !s.Problem {
			reset = &calc.ResetInput{OldFinal: s.OldFinal.tou(), NewStart: s.NewStart.tou()}
		}
		usage := calc.ComputeMeterUsage(calc.MeterUsageInput{Active: m.Active, Latest: latest, Previous: previous, Reset: reset})
		out.Meters = append(out.Meters, rdMeterCalc{M: m, St: s, Previous: previous, Latest: latest, Usage: usage})
		inputs = append(inputs, calc.MeterIn{MeterID: m.MeterID, MeterNo: m.MeterNo, Usage: usage})
	}
	site := calc.SitePeriodInput{Meters: inputs, BaseRate: e.Ev.BaseRate, PaidRate: e.Ev.PaidRate, Share: e.Ev.Share,
		VatPct: e.Ctx.Project.VatPercent, HistoricalAvgKwh: e.HistAvg,
		LowPct: e.Ctx.Shared.Thresholds.LowPct, HighPct: e.Ctx.Shared.Thresholds.HighPct, AnomalyConfirmed: in.AnomalyConfirmed,
		Company: &calc.CompanyIn{Kwh: calc.DN(rdClean(in.CompanyKwh)), Amount: calc.DN(rdClean(in.CompanyAmount))}}
	if f := e.Ev.Forecast; f != nil {
		site.Forecast = &calc.ForecastPt{Kwh: f.Kwh, Baht: f.Baht}
	}
	out.Res = calc.ComputeSitePeriod(site)
	if t, ok := calc.ParseDate(in.ReadDate); ok && in.ReadDate != "" {
		out.ReadDate = &t
	}
	return out
}

// ---------------------------------------------------------------- ส่วนแสดงผลคำนวณ (template readings_calc)

type rdCalcRow struct{ Label, Kwh, Base, Paid, BaseLine, Amount string }

type rdLowProd struct {
	Actual, Expected, Pct, Kwp, Sun string
	Days                            int
}

type rdCalcView struct {
	DiscText                     string
	Rows                         []rdCalcRow
	TotalKwh, BaseAmount, Amount string
	PeaLabel, CompanyLabel       string
	PeaShare, CompanyShare       string
	ShowVat                      bool
	VatText, Vat, AmountInclVat  string
	FKwh, FBaht                  string
	ActKwh, ActBaht              string
	DiffPct, DiffKwh, DiffBaht   string
	CheckShow, CheckBad          bool
	CheckKwh, CheckAmount        string
	Issues                       []calc.SiteIssue
	LowProd                      *rdLowProd
	Warnings                     []string
	OKMsg                        bool
}

func (e *rdEnv) lowProd(c *rdCalc) *rdLowProd {
	site := e.Ctx.Site
	kwp := site.Kwp
	if site.KwpActual != nil && site.KwpActual.IsPositive() {
		kwp = site.KwpActual
	}
	if kwp == nil || !kwp.IsPositive() || c.ReadDate == nil || !c.Res.MetersComplete {
		return nil
	}
	rangeEnd := calc.AddDays(*c.ReadDate, -1)
	days := int(rangeEnd.Sub(calc.DateOnly(e.Ev.Range.Start)).Hours()/24+0.5) + 1
	if days <= 0 {
		return nil
	}
	sun := calc.D(fmt.Sprint(e.Ctx.Shared.SunHours))
	expected := kwp.Mul(sun).Mul(calc.DI(int64(days)))
	if c.Res.TotalKwh.GreaterThanOrEqual(expected) {
		return nil
	}
	pct := c.Res.TotalKwh.Div(expected).Mul(calc.DI(100))
	return &rdLowProd{Actual: rdKwh(&c.Res.TotalKwh), Expected: rdKwh(&expected), Pct: calc.Pct(&pct, 2), Kwp: kwp.String(), Sun: sun.String(), Days: days}
}

func (e *rdEnv) calcView(c *rdCalc) rdCalcView {
	r := &c.Res
	v := rdCalcView{}
	if r.DiscountPct != nil {
		d := r.DiscountPct.On
		v.DiscText = calc.Pct(&d, 0)
	}
	for _, k := range calc.TouKeys {
		row := rdCalcRow{Label: calc.TouLabel[k], Base: "-", Paid: "-"}
		kd := r.Kwh.Get(k)
		row.Kwh = rdKwh(&kd)
		if e.Ev.BaseRate != nil {
			row.Base = e.Ev.BaseRate.Get(k).String()
		}
		if e.Ev.PaidRate != nil {
			row.Paid = e.Ev.PaidRate.Get(k).String()
		}
		row.BaseLine, row.Amount = "-", "-"
		if r.BaseLines != nil {
			b := r.BaseLines.Get(k)
			row.BaseLine = rdBaht(&b)
		}
		if r.AmountLines != nil {
			a := r.AmountLines.Get(k)
			row.Amount = rdBaht(&a)
		}
		v.Rows = append(v.Rows, row)
	}
	v.TotalKwh, v.BaseAmount, v.Amount = rdKwh(&r.TotalKwh), rdBaht(r.BaseAmount), rdBaht(r.Amount)
	if sh := e.Ev.Share; sh != nil {
		v.PeaLabel, v.CompanyLabel = sh.Pea.String()+"%", sh.Company.String()+"%"
	}
	v.PeaShare, v.CompanyShare = rdBaht(r.PeaShare), rdBaht(r.CompanyShare)
	vat := e.Ctx.Project.VatPercent
	v.ShowVat = vat.IsPositive()
	v.VatText = vat.String()
	v.Vat, v.AmountInclVat = rdBaht(r.Vat), rdBaht(r.AmountInclVat)
	if f := e.Ev.Forecast; f != nil {
		v.FKwh, v.FBaht = rdKwh(f.Kwh), rdBaht(f.Baht)
	} else {
		v.FKwh, v.FBaht = "-", "-"
	}
	v.ActKwh = "-"
	if r.MetersComplete {
		v.ActKwh = rdKwh(&r.TotalKwh)
	}
	v.ActBaht = rdBaht(r.BaseAmount)
	v.DiffPct, v.DiffKwh, v.DiffBaht = calc.Pct(r.DiffPct, 2), rdKwh(r.DiffKwh), rdBaht(r.DiffBaht)
	if cc := r.CompanyCheck; cc != nil {
		v.CheckShow = true
		v.CheckBad = (cc.AmountMatch != nil && !*cc.AmountMatch) || (cc.KwhMatch != nil && !*cc.KwhMatch)
		if cc.KwhMatch != nil {
			if *cc.KwhMatch {
				v.CheckKwh = "หน่วยรวม: ✓ ตรงกัน"
			} else {
				v.CheckKwh = "หน่วยรวม: ✗ ต่าง " + rdKwh(cc.KwhDiff) + " หน่วย"
			}
		}
		if cc.AmountMatch != nil {
			if *cc.AmountMatch {
				v.CheckAmount = "ค่าจัดการ: ✓ ตรงกัน"
			} else {
				v.CheckAmount = "ค่าจัดการ: ✗ บริษัทเรียกเก็บต่าง " + rdBaht(cc.AmountDiff) + " บาท"
			}
		}
	}
	v.Issues = r.Issues
	v.LowProd = e.lowProd(c)
	v.Warnings = e.Ev.Warnings
	v.OKMsg = r.Complete && len(r.Issues) == 0
	return v
}

func (s *Server) rdRenderCalc(v rdCalcView) string {
	ts := s.tpl["readings_calc"]
	if ts == nil {
		return ""
	}
	var buf bytes.Buffer
	if err := ts.t.ExecuteTemplate(&buf, "page", v); err != nil {
		return "<div class=\"text-bad\">แสดงผลคำนวณไม่ได้: " + err.Error() + "</div>"
	}
	return buf.String()
}

// ---------------------------------------------------------------- ข้อมูลให้ตรวจเอกสาร (ProgramSide ของ verifyBill)

func (e *rdEnv) lastKwh() map[string]map[string]string {
	prev := service.EvaluateSite(e.Ctx, calc.ShiftPeriod(e.Period, -1), service.EvalOpts{SkipAverage: true})
	out := map[string]map[string]string{}
	for _, m := range prev.Meters {
		if m.Usage.Kwh != nil {
			out[m.MeterID] = rdTouS(m.Usage.Kwh)
		}
	}
	return out
}

func rdMaxMin(vals []calc.Dec) (mx, mn calc.Dec) {
	mx, mn = vals[0], vals[0]
	for _, v := range vals[1:] {
		if v.GreaterThan(mx) {
			mx = v
		}
		if v.LessThan(mn) {
			mn = v
		}
	}
	return
}

// prog ข้อมูลฝั่งโปรแกรมสำหรับเทียบกับเอกสาร (ฝั่งเบราว์เซอร์เติมเลขล่าสุด/สถานะ OCR เพิ่ม)
func (e *rdEnv) prog(c *rdCalc, in *rdInput) map[string]any {
	res := &c.Res
	ev := e.Ev
	last := e.lastKwh()
	meters := []map[string]any{}
	for _, mc := range c.Meters {
		if !mc.M.Active {
			continue
		}
		first := rdFirst(mc.M) && !(mc.St.PrevOv && e.canOv(mc.M))
		var prevFrom any
		if mc.M.PreviousPeriod != "" {
			prevFrom = mc.M.PreviousPeriod
		}
		meters = append(meters, map[string]any{
			"meterId": mc.M.MeterID, "meterNo": mc.M.MeterNo, "name": mc.M.Name,
			"previous": rdTouFixed(mc.Previous, 4), "kwh": rdTouFixed(mc.Usage.Kwh, 4),
			"lastKwh": last[mc.M.MeterID], "firstReading": first, "previousFrom": prevFrom,
		})
	}
	hdr := map[string]string{}
	for k, v := range e.Header.Values {
		hdr[k] = v
	}
	if _, ov := e.Header.Overrides["readDate"]; !ov && c.ReadDate != nil {
		hdr["readDate"] = calc.DateTH(c.ReadDate, true)
	}
	p := map[string]any{
		"period": e.Period, "rangeStart": calc.Ymd(ev.Range.Start), "meters": meters,
		"baseRate": rdTouS(ev.BaseRate), "paidRate": rdTouS(ev.PaidRate),
		"amountLines": rdTouFixed(res.AmountLines, 2), "amount": rdFixedP(res.Amount, 2),
		"pea": rdFixedP(res.PeaShare, 2), "company": rdFixedP(res.CompanyShare, 2),
		"header": hdr, "customerContractNo": e.Ctx.Project.CustomerContractNo,
	}
	if res.MetersComplete {
		p["siteKwh"] = rdTouFixed(&res.Kwh, 4)
	} else {
		p["siteKwh"] = nil
	}
	if ev.Share != nil {
		p["share"] = map[string]string{"pea": ev.Share.Pea.String(), "company": ev.Share.Company.String()}
	}
	if c.ReadDate != nil {
		p["readDate"] = calc.Ymd(*c.ReadDate)
	}
	// ตารางเปรียบเทียบของปีสัญญานี้: งวดปัจจุบันใช้ค่าที่ฟอร์มคำนวณ งวดอื่นใช้ค่าที่บันทึก
	cmp := service.ContractYearComparison(e.Ctx, (ev.Index-1)/12+1, "")
	yearRows := []map[string]any{}
	for _, r := range cmp.Rows {
		row := map[string]any{"index": r.Index, "label": r.Label, "fKwh": nil, "fBaht": nil,
			"kwh": nil, "base": nil, "amount": nil, "dKwh": nil, "dBaht": nil, "pct": nil}
		if r.Forecast != nil {
			row["fKwh"], row["fBaht"] = rdFixedP(r.Forecast.Kwh, 4), rdFixedP(r.Forecast.Baht, 2)
		}
		var rr *calc.SitePeriodResult
		if r.Index == ev.Index {
			if res.Complete {
				rr = res
			}
		} else if r.Ev != nil {
			rr = &r.Ev.Result
		}
		if rr != nil {
			row["kwh"] = rr.TotalKwh.StringFixed(4)
			row["base"], row["amount"] = rdFixedP(rr.BaseAmount, 2), rdFixedP(rr.Amount, 2)
			row["dKwh"], row["dBaht"], row["pct"] = rdFixedP(rr.DiffKwh, 4), rdFixedP(rr.DiffBaht, 2), rdFixedP(rr.DiffPct, 2)
		}
		yearRows = append(yearRows, row)
	}
	p["yearRows"] = yearRows
	// สถิติรายเดือนของปีปฏิทิน + ย้อนหลังรายปี
	yearCE, monthNo := calc.PeriodParts(e.Period)
	months, _ := service.CalendarYearStats(e.Ctx, yearCE, e.Period)
	statRows := []map[string]any{}
	var totals []calc.Dec
	var amounts []calc.Dec
	for i, m := range months {
		row := map[string]any{"month": i + 1, "has": false, "kwh": nil, "rate": nil, "lines": nil, "total": nil, "amount": nil}
		var rr *calc.SitePeriodResult
		var rate *calc.Tou
		if i+1 == monthNo {
			if res.Complete {
				rr, rate = res, ev.PaidRate
			}
		} else if m.Has {
			rr, rate = &m.Ev.Result, m.Ev.PaidRate
		}
		if rr != nil {
			row = map[string]any{"month": i + 1, "has": true, "kwh": rdTouS(&rr.Kwh), "rate": rdTouS(rate), "lines": rdTouS(rr.AmountLines),
				"total": rr.TotalKwh.String(), "amount": rdFixedP(rr.Amount, 2)}
			totals = append(totals, rr.TotalKwh)
			a := calc.Zero
			if rr.Amount != nil {
				a = *rr.Amount
			}
			amounts = append(amounts, a)
		}
		statRows = append(statRows, row)
	}
	p["monthStats"] = map[string]any{"yearCE": yearCE, "rows": statRows}
	hist := []map[string]any{}
	for _, h := range service.YearlyHistory(e.Ctx, 10, e.Period) {
		row := map[string]any{"yearBE": h.YearBE, "count": h.Count, "max": nil, "min": nil, "kwh": nil, "amount": nil}
		if h.Max != nil {
			row["max"] = h.Max.String()
		}
		if h.Min != nil {
			row["min"] = h.Min.String()
		}
		if h.Count > 0 {
			row["kwh"], row["amount"] = h.Kwh.String(), h.Amount.StringFixed(2)
		}
		if h.YearBE == yearCE+543 {
			row["count"] = len(totals)
			row["max"], row["min"], row["kwh"], row["amount"] = nil, nil, nil, nil
			if len(totals) > 0 {
				mx, mn := rdMaxMin(totals)
				sum, asum := calc.Zero, calc.Zero
				for i, t := range totals {
					sum = sum.Add(t)
					asum = asum.Add(amounts[i])
				}
				row["max"], row["min"], row["kwh"], row["amount"] = mx.String(), mn.String(), sum.String(), asum.StringFixed(2)
			}
		}
		hist = append(hist, row)
	}
	p["yearHist"] = hist
	return p
}

// ---------------------------------------------------------------- GET /readings

type rdTouRow struct {
	K, Label, PrevText, UsageText                    string
	Latest, Manual, PrevOv, Init, OldFinal, NewStart string
}

type rdMeterV struct {
	ID, No, Name                       string
	Active, HasReading, First, CanOv   bool
	Problem, Reset, PrevOv, Remove     bool
	PrevFrom                           string
	GapMonths                          int
	PrevEstimated                      bool
	UpdatedBy, Note                    string
	StatusLabel, StatusCls             string
	Rows                               []rdTouRow
	NegOn, NegOff, NegHol              bool
	PrevTotal, LatestTotal, UsageTotal string
	PrevOvLabel                        string
	Disabled                           bool
	CanRemove                          bool
}

type rdHeaderRow struct {
	Key, Label, Value, Auto string
	Override                bool
	Help                    string
	ShortName               string
}

type rdCancelV struct{ AuditID, At, By, Detail string }

type rdSiteV struct {
	ProjectID, SiteID, SiteName, Period, PeriodLabel string
	RangeShort                                       string
	Index, TotalPeriods, ContractYear                int
	BeforeStart                                      bool
	FirstPeriodLabel                                 string
	ReadOnly, Locked, CanUnlock, IsAdmin             bool
	Verified                                         bool
	VerifiedBy, VerifiedAt                           string
	Meters                                           []rdMeterV
	ActiveMeters                                     int
	Headers                                          []rdHeaderRow
	OverrideCount                                    int
	ReadDate, IssueDate, DocNo                       string
	RangeText                                        string
	CompanyKwh, CompanyAmount                        string
	AnomalyConfirmed                                 bool
	AnomalyNote, BillNote                            string
	AnomalyWord                                      string
	CalcHTML                                         string
	Complete                                         bool
	HasData                                          bool
	Cancelled                                        *rdCancelV
	Config                                           map[string]any
}

type rdProjRow struct {
	N                int
	SiteID, SiteName string
	Meters           int
	Index            string
	Kwh, Amount      string
	Status           service.Status
}

type rdProjV struct {
	ProjectID, Period             string
	Count, Done, Empty, Warn, Bad int
	Total                         string
	Rows                          []rdProjRow
}

type rdPage struct {
	Sel     Selection
	Site    *rdSiteV
	Project *rdProjV
}

func (s *Server) readingsPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	sel := s.ResolveSelection(r, "next")
	pg := rdPage{Sel: sel}
	switch {
	case sel.SiteID != "":
		sv, err := s.rdSiteView(u, sel)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		pg.Site = sv
	case sel.ProjectID != "":
		pv, err := s.rdProjectView(sel)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		pg.Project = pv
	}
	s.Render(w, r, u, "readings", "กรอกเลขมิเตอร์", "/readings", pg)
}

func (s *Server) rdProjectView(sel Selection) (*rdProjV, error) {
	rows, totals, err := service.EvaluateProject(s.St, sel.ProjectID, sel.Period)
	if err != nil {
		return nil, err
	}
	v := &rdProjV{ProjectID: sel.ProjectID, Period: sel.Period, Count: len(rows), Total: calc.Baht(&totals.Amount)}
	cnt := map[string]int{}
	for i, row := range rows {
		cnt[row.Status.Key]++
		pr := rdProjRow{N: i + 1, SiteID: row.Ctx.Site.ID, SiteName: row.Ctx.Site.Name, Status: row.Status, Index: "-", Kwh: "-", Amount: calc.Baht(row.Ev.Result.Amount)}
		for _, m := range row.Ev.Meters {
			if m.Active {
				pr.Meters++
			}
		}
		if !row.Ev.BeforeStart {
			pr.Index = fmt.Sprintf("%d/%d", row.Ev.Index, row.Ev.TotalPeriods)
		}
		if row.Ev.Result.MetersComplete {
			pr.Kwh = calc.Kwh(&row.Ev.Result.TotalKwh)
		}
		v.Rows = append(v.Rows, pr)
	}
	v.Done = cnt["ok"] + cnt["verified"] + cnt["mismatch"]
	v.Empty = cnt["empty"]
	v.Warn = cnt["anomaly"] + cnt["partial"]
	v.Bad = cnt["error"]
	return v, nil
}

var rdHeaderHelp = map[string]string{"contractLife": "contractLife", "feeMonth": "feeMonth", "periodNo": "periodNo", "readDate": "readDate", "shareRatio": "shareRatio"}

func (s *Server) rdSiteView(u *store.User, sel Selection) (*rdSiteV, error) {
	env, err := s.rdLoad(u, sel.SiteID, sel.Period)
	if err != nil {
		return nil, err
	}
	ev, ctx := env.Ev, env.Ctx
	v := &rdSiteV{ProjectID: sel.ProjectID, SiteID: sel.SiteID, SiteName: ctx.Site.Name, Period: sel.Period,
		PeriodLabel: calc.PeriodLabelTH(sel.Period, true), Index: ev.Index, TotalPeriods: ev.TotalPeriods, ContractYear: ev.ContractYear,
		BeforeStart: ev.BeforeStart, FirstPeriodLabel: calc.PeriodLabelTH(ctx.Site.FirstPeriod, false),
		ReadOnly: env.readOnly(), CanUnlock: env.canUnlock(), IsAdmin: env.IsAdmin}
	v.ProjectID = ctx.Site.ProjectID
	if !ev.BeforeStart {
		v.RangeShort = "(" + calc.DateSlashShortTH(ev.Range.Start) + "-" + calc.DateSlashShortTH(ev.ReadDate) + ")"
	}
	if ev.BeforeStart {
		return v, nil
	}
	bill := ev.Bill
	v.Locked = env.locked()
	if bill != nil {
		v.Verified = bill.Verified
		v.VerifiedBy = bill.VerifiedBy
		if bill.VerifiedAt != nil {
			v.VerifiedAt = rdDateTimeBE(*bill.VerifiedAt)
		}
		v.DocNo = bill.CompanyDocNo
		if bill.IssueDate != nil {
			v.IssueDate = calc.Ymd(*bill.IssueDate)
		}
		v.AnomalyNote, v.BillNote = bill.AnomalyNote, bill.Note
	}
	in := env.inputFromDB()
	v.ReadDate, v.CompanyKwh, v.CompanyAmount, v.AnomalyConfirmed = in.ReadDate, in.CompanyKwh, in.CompanyAmount, in.AnomalyConfirmed
	c := env.compute(in)
	v.Complete = c.Res.Complete
	v.CalcHTML = s.rdRenderCalc(env.calcView(c))
	v.AnomalyWord = map[string]string{"low": "ต่ำ", "high": "สูง"}[c.Res.Anomaly]
	v.RangeText = rdRangeText(ev, c.ReadDate)

	// มิเตอร์
	for _, mc := range c.Meters {
		m, st := mc.M, mc.St
		mv := rdMeterV{ID: m.MeterID, No: m.MeterNo, Name: m.Name, Active: m.Active, HasReading: m.ReadingID != "", First: rdFirst(m), CanOv: env.canOv(m),
			Problem: st.Problem, Reset: st.Reset, PrevOv: st.PrevOv, GapMonths: m.GapMonths, PrevEstimated: m.PreviousEstimated,
			UpdatedBy: m.UpdatedBy, Note: m.Note, Disabled: v.Locked || !m.Active}
		if m.Active {
			v.ActiveMeters++
		}
		switch m.PreviousSource {
		case "reading":
			mv.PrevFrom = "งวด " + m.PreviousPeriod + " (ดึงอัตโนมัติ)"
		case "override":
			mv.PrevFrom = "ผู้ดูแลแก้ไข"
		default:
			mv.PrevFrom = "งวดแรก — กรอกตามเอกสาร (เป็นค่าเริ่มต้นมิเตอร์)"
		}
		mv.CanRemove = m.ReadingID != "" && !v.Locked
		if env.IsAdmin {
			mv.PrevOvLabel = "แก้ครั้งก่อน (ผู้ดูแล)"
		} else {
			mv.PrevOvLabel = "แก้ครั้งก่อน (ใส่เลขหน้าเครื่องจริง)"
		}
		mv.StatusLabel = calc.MeterStatusLabel[mc.Usage.Status]
		switch mc.Usage.Status {
		case calc.MeterOK:
			mv.StatusCls = "text-ok"
		case calc.MeterMissing:
			mv.StatusCls = "text-muted"
		default:
			mv.StatusCls = "text-bad"
		}
		for _, k := range mc.Usage.NegativeKeys {
			switch k {
			case "on":
				mv.NegOn = true
			case "off":
				mv.NegOff = true
			case "hol":
				mv.NegHol = true
			}
		}
		for _, k := range calc.TouKeys {
			row := rdTouRow{K: k, Label: calc.TouLabel[k], PrevText: "-", UsageText: "-",
				Latest: st.Latest.get(k), Manual: st.Manual.get(k), PrevOv: st.Prev.get(k), Init: st.Init.get(k),
				OldFinal: st.OldFinal.get(k), NewStart: st.NewStart.get(k)}
			if mc.Previous != nil {
				d := mc.Previous.Get(k)
				row.PrevText = rdKwh(&d)
			}
			if mc.Usage.Kwh != nil {
				d := mc.Usage.Kwh.Get(k)
				row.UsageText = rdKwh(&d)
			}
			mv.Rows = append(mv.Rows, row)
		}
		mv.PrevTotal = rdSum(mc.Previous)
		mv.LatestTotal = "-"
		if !st.Problem {
			mv.LatestTotal = rdSum(st.Latest.tou())
		}
		mv.UsageTotal = rdSum(mc.Usage.Kwh)
		v.Meters = append(v.Meters, mv)
	}

	// หัวตารางเอกสาร
	for _, f := range calc.HeaderFields {
		ov, has := env.Header.Overrides[f.Key]
		hr := rdHeaderRow{Key: f.Key, Label: f.Label, Auto: env.Header.Auto[f.Key], Override: has, Help: rdHeaderHelp[f.Key]}
		hr.Value = env.Header.Auto[f.Key]
		if has {
			hr.Value = ov
			v.OverrideCount++
		}
		if f.Key == "projectName" && !has {
			hr.ShortName = ctx.Project.Name
		}
		v.Headers = append(v.Headers, hr)
	}

	// เหตุการณ์ยกเลิกบิลล่าสุด
	for _, m := range ev.Meters {
		if m.ReadingID != "" {
			v.HasData = true
		}
	}
	if bill != nil {
		v.HasData = true
	}
	if !v.HasData && !v.ReadOnly {
		if ce, _ := s.St.LastCancelEvent(sel.SiteID, sel.Period); ce != nil && ce.Action == "cancel" && ce.Old != "" {
			v.Cancelled = &rdCancelV{AuditID: ce.ID, At: rdDateTimeBE(ce.At), By: ce.Username, Detail: ce.Detail}
		}
	}
	v.Config = s.rdConfig(env, v)
	return v, nil
}

func rdRangeText(ev *service.SiteEval, readDate *time.Time) string {
	end := "-"
	if readDate != nil {
		end = calc.DateSlashTH(calc.AddDays(*readDate, -1))
	}
	return calc.DateSlashTH(ev.Range.Start) + " – " + end
}

// ค่าที่ JavaScript ฝั่งเบราว์เซอร์ต้องใช้ (อ่านจาก <script type="application/json">)
func (s *Server) rdConfig(env *rdEnv, v *rdSiteV) map[string]any {
	last := env.lastKwh()
	meters := []map[string]any{}
	for i := range env.Ev.Meters {
		m := &env.Ev.Meters[i]
		if !m.Active {
			continue
		}
		prev := m.Previous
		if env.canOv(m) {
			prev = m.NaturalPrevious
		}
		meters = append(meters, map[string]any{"meterId": m.MeterID, "meterNo": m.MeterNo, "name": m.Name, "firstReading": rdFirst(m),
			"previous": rdTouS(prev), "lastKwh": last[m.MeterID]})
	}
	help := map[string]string{}
	for k, t := range rdHelp {
		help[k] = t
	}
	saved := ""
	if b := env.Ev.Bill; b != nil && b.ReadDate != nil {
		saved = calc.Ymd(*b.ReadDate)
	}
	return map[string]any{
		"savedReadDate": saved, "defaultReadDate": calc.Ymd(env.Ev.ReadDate),
		"siteId": v.SiteID, "projectId": v.ProjectID, "period": v.Period, "periodNo": env.Header.Values["periodNo"],
		"locked": v.Locked, "readOnly": v.ReadOnly, "verified": v.Verified, "canUnlock": v.CanUnlock,
		"meters": meters, "help": help, "ocrBase": "/static/ocr", "aggregate": env.Ctx.Site.DocAggregate,
	}
}

// ---------------------------------------------------------------- POST /readings/preview

func rdJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

type rdResp map[string]any

func rdFail(errs ...string) rdResp { return rdResp{"ok": false, "errors": errs} }

// rdAPI ห่อ handler JSON: ต้องล็อกอิน (และไม่ใช่ Viewer ถ้า write)
func (s *Server) rdAPI(write bool, h authedHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u := s.CurrentUser(r)
		if u == nil {
			rdJSON(w, http.StatusUnauthorized, rdFail("หมดเวลาเข้าสู่ระบบ — กรุณาเข้าสู่ระบบใหม่"))
			return
		}
		if write && u.Role == store.RoleViewer {
			rdJSON(w, http.StatusForbidden, rdFail("บัญชี Viewer ดูข้อมูลได้อย่างเดียว ไม่สามารถแก้ไขได้"))
			return
		}
		_ = r.ParseMultipartForm(32 << 20)
		h(w, r, u)
	}
}

func (s *Server) readingsPreview(w http.ResponseWriter, r *http.Request, u *store.User) {
	period := r.PostFormValue("period")
	if !calc.IsValidPeriod(period) {
		rdJSON(w, 400, rdFail("งวดไม่ถูกต้อง"))
		return
	}
	env, err := s.rdLoad(u, r.PostFormValue("siteId"), period)
	if err != nil {
		rdJSON(w, 404, rdFail("ไม่พบสถานที่"))
		return
	}
	in := env.inputFromForm(r)
	c := env.compute(in)
	meters := map[string]any{}
	for _, mc := range c.Meters {
		cls := "text-bad"
		switch mc.Usage.Status {
		case calc.MeterOK:
			cls = "text-ok"
		case calc.MeterMissing:
			cls = "text-muted"
		}
		prev, kwh := map[string]string{}, map[string]string{}
		for _, k := range calc.TouKeys {
			prev[k], kwh[k] = "-", "-"
			if mc.Previous != nil {
				d := mc.Previous.Get(k)
				prev[k] = rdKwh(&d)
			}
			if mc.Usage.Kwh != nil {
				d := mc.Usage.Kwh.Get(k)
				kwh[k] = rdKwh(&d)
			}
		}
		latestTotal := "-"
		if !mc.St.Problem {
			latestTotal = rdSum(mc.St.Latest.tou())
		}
		neg := mc.Usage.NegativeKeys
		if neg == nil {
			neg = []string{}
		}
		meters[mc.M.MeterID] = map[string]any{"statusLabel": calc.MeterStatusLabel[mc.Usage.Status], "cls": cls, "prev": prev, "kwh": kwh,
			"prevTotal": rdSum(mc.Previous), "latestTotal": latestTotal, "usageTotal": rdSum(mc.Usage.Kwh), "neg": neg}
	}
	out := rdResp{"ok": true, "meters": meters, "html": s.rdRenderCalc(env.calcView(c)), "complete": c.Res.Complete,
		"anomaly": c.Res.Anomaly, "anomalyWord": map[string]string{"low": "ต่ำ", "high": "สูง"}[c.Res.Anomaly],
		"rangeText": rdRangeText(env.Ev, c.ReadDate)}
	if c.ReadDate != nil {
		out["readDateText"] = calc.DateTH(c.ReadDate, true)
	} else {
		out["readDateText"] = "-"
	}
	if r.PostFormValue("verify") == "1" {
		out["prog"] = env.prog(c, in)
	}
	rdJSON(w, 200, out)
}

// อ่านข้อความภาษาไทยของ query สำหรับลิงก์
func rdLink(projectID, siteID, period string) string {
	return "/readings?project=" + url.QueryEscape(projectID) + "&site=" + url.QueryEscape(siteID) + "&period=" + url.QueryEscape(period)
}
