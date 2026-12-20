package web

// ใบสรุปรายเดือน (7 หน้า A4) — พอร์ตจาก src/app/(app)/report/page.tsx
// ตัวเลขทั้งหมดจัดรูปในฝั่ง Go (calc.Kwh/Baht/Pct) แล้วส่งให้ template แสดงผล

import (
	"fmt"
	"html/template"
	"net/http"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /report", s.Auth(s.reportPage))
	})
}

// หน้า 1–2 แยกรายมิเตอร์: ไม่เกินนี้บีบให้อยู่หน้าเดียว · เกินนี้ขึ้นหน้าใหม่ได้
const rptMaxMetersOnePage = 6

type rptTou struct{ K, Name, Rate string }

var rptTous = []rptTou{{"on", "ON PEAK", "RATE A"}, {"off", "OFF PEAK", "RATE B"}, {"hol", "HOLIDAY", "RATE C"}}

type rptPageData struct {
	Sel    Selection
	Report *RptReport
	Msg    string // ข้อความแทนใบสรุป (ยังไม่เลือกสถานที่ / ก่อนเริ่มให้บริการ)
}

type rptOvRow struct{ Label, Rate, Latest, Prev, Usage string }

type rptOvBlock struct {
	Idx     int
	MeterNo string
	Name    string
	Problem bool
	Rows    []rptOvRow
	Total   rptOvRow
}

type rptCalcRow struct{ Label, Kwh, Base, Paid, Amount string }

type rptHdrRow struct{ K, V, V2 string }

type rptLh struct {
	Logo     template.URL
	Rows     []string
	Fallback string
}

type rptCodeRow struct{ Code, A, AV, B, BV string }
type rptNotStored struct{ Code, A, B string }

type rptP3Block struct {
	Title     string
	Range     string
	Rows      []rptOvRow
	Total     rptOvRow
	Codes     []rptCodeRow
	NotStored []rptNotStored
}

type rptP4Row struct {
	Name, Time, Total, A, B, C, Period string
	Cur                                bool
}

type rptP5Row struct {
	Idx   string
	Name  string
	Name2 string
	Cells []string // A ล่าสุด, A ก่อน, B ล่าสุด, B ก่อน, C ล่าสุด, C ก่อน
	Total string
}

type rptP6Month struct {
	Month string
	Cells []string // A หน่วย, A บาท, B หน่วย, B บาท, C หน่วย, C บาท
	Kwh   string
	Baht  string
}

type rptP6Hist struct {
	Year                int
	Max, Min, Kwh, Baht string
}

type rptP7Row struct {
	Label, FKwh, FBaht, Kwh, Base, Amount, DKwh, DBaht, DPct string
}

type RptReport struct {
	Ctx               *service.Ctx
	Ev                *service.SiteEval
	R                 *calc.SitePeriodResult
	Layout            calc.Visible
	Hidden            int
	CheckBad, CheckOK bool
	SiteID            string
	Period            string
	Letter            Letterhead
	Flow              bool
	HasPrev           bool

	Tous   []rptTou
	Active []service.MeterEval
	// ภาพรวม (หน้า 1–2)
	Multi     bool
	OvBlocks  []rptOvBlock
	OvRows    []rptOvRow
	OvTotal   rptOvRow
	OvRange   string
	Problems  string
	DiscLabel string
	CalcRows  []rptCalcRow
	CalcTotal string
	PeaPct    string
	CoPct     string
	Note      string
	Lh1, Lh2  *rptLh

	DocNo, IssueDate, MeterNos string

	P3     []rptP3Block
	P4     []rptP4Row
	P5     []rptP5Row
	P5Tot  rptP5Row
	P6Year int
	P6     []rptP6Month
	P6Tot  rptP6Month
	P6Hist []rptP6Hist
	P7     []rptP7Row
	P7Tot  rptP7Row
	P7Year int
	P7Warn bool
	P7Head string
	Amount bool // stats แสดงบาทเป็นยอดเงิน
}

func (r *RptReport) Me(n int) calc.VisiblePage {
	for _, p := range r.Layout.Pages {
		if p.N == n {
			return p
		}
	}
	return calc.VisiblePage{}
}

// HeaderRows แถวหัวตารางเอกสาร (variant: pea | customer | detail)
func (r *RptReport) HeaderRows(variant string) []rptHdrRow {
	h := service.SiteHeaderOf(r.Ctx, r.Ev).Values
	p := r.Ctx.Project
	name := rptHdrRow{K: "ชื่อโครงการ", V: h["projectName"]}
	if p.ProjectType != "single" {
		name.V2 = "(" + r.Ctx.Site.Name + ")"
	}
	contract := h["contractNo"]
	if variant == "customer" {
		contract = p.CustomerContractNo
		if contract == "" {
			contract = "-"
		}
	}
	rows := []rptHdrRow{
		name,
		{K: "เลขที่สัญญา", V: contract},
		{K: "อายุสัญญา", V: h["contractLife"]},
		{K: "วันที่เริ่มให้บริการ", V: h["serviceStart"]},
		{K: "ค่าจัดการพลังงานเดือน", V: h["feeMonth"]},
		{K: "งวดการจ่ายเงินที่", V: h["periodNo"]},
		{K: "ประเภทอัตรา", V: h["tariffType"]},
		{K: "วันที่อ่านหน่วย", V: h["readDate"]},
	}
	if variant != "customer" {
		rows = append(rows, rptHdrRow{K: "อัตราส่วนแบ่งค่าจัดการพลังงาน", V: h["shareRatio"]})
	}
	k := "รหัสเครื่องวัด"
	if variant == "detail" {
		k = "หมายเลขเครื่องวัด"
	}
	return append(rows, rptHdrRow{K: k, V: h["meterNos"]})
}

// ---------------------------------------------------------------- ตัวช่วยจัดรูป

func rptTouK(t *calc.Tou, k string) *calc.Dec {
	if t == nil {
		return nil
	}
	d := t.Get(k)
	return &d
}

func rptTouSum(t *calc.Tou) *calc.Dec {
	if t == nil {
		return nil
	}
	d := t.Sum()
	return &d
}

func rptSumActive(ms []service.MeterEval, prev bool) *calc.Tou {
	var acc *calc.Tou
	for _, m := range ms {
		t := m.Latest
		if prev {
			t = m.Previous
		}
		if t == nil {
			continue
		}
		if acc == nil {
			z := calc.TouZero()
			acc = &z
		}
		s := acc.Add(*t)
		acc = &s
	}
	return acc
}

// dashIf คืน "-" เมื่อไม่มีค่า
func rptKwh(d *calc.Dec) string    { return calc.Kwh(d) }
func rptKwhV(d calc.Dec) string    { return calc.Kwh(&d) }
func rptBaht(d *calc.Dec) string   { return calc.Baht(d) }
func rptBahtV(d calc.Dec) string   { return calc.Baht(&d) }
func rptBlank4(d *calc.Dec) string { return calc.Fmt(d, 4, "") }
func rptBlank2(d *calc.Dec) string { return calc.Fmt(d, 2, "") }

func rptFixed4(d *calc.Dec) string {
	if d == nil {
		return "-"
	}
	return d.StringFixed(4)
}

func (s *Server) reportPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	sel := s.ResolveSelection(r, "latest")
	data := &rptPageData{Sel: sel}
	switch {
	case sel.SiteID == "":
		data.Msg = "เลือกสถานที่"
	default:
		ctx, err := service.LoadSiteCtx(s.St, sel.SiteID)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		rep := s.buildReport(ctx, sel.Period)
		if rep.Ev.BeforeStart {
			data.Msg = "งวดนี้อยู่ก่อนเริ่มให้บริการ"
		} else {
			data.Report = rep
		}
	}
	s.Render(w, r, u, "report", "ใบสรุปรายเดือน", "/report", data)
}

// BuildReport สร้างข้อมูลใบสรุป (ใช้ทดสอบได้โดยไม่ต้องผ่าน HTTP)
func (s *Server) buildReport(ctx *service.Ctx, period string) *RptReport {
	ev := service.EvaluateSite(ctx, period, service.EvalOpts{})
	return rptBuildFrom(ctx, ev, s.Letterhead())
}

func rptBuildFrom(ctx *service.Ctx, ev *service.SiteEval, lh Letterhead) *RptReport {
	res := &ev.Result
	layout := calc.VisiblePages(ctx.Project.HiddenReportPages)
	rep := &RptReport{Ctx: ctx, Ev: ev, R: res, Layout: layout, Hidden: 7 - layout.Total, SiteID: ctx.Site.ID, Period: ev.Period, Letter: lh,
		Tous: rptTous, HasPrev: ev.Index > 1}
	for _, m := range ev.Meters {
		if m.Active {
			rep.Active = append(rep.Active, m)
		}
	}
	rep.Flow = len(rep.Active) > rptMaxMetersOnePage
	var nos []string
	for _, m := range rep.Active {
		nos = append(nos, m.MeterNo)
	}
	rep.MeterNos = strings.Join(nos, ", ")
	if ev.Bill != nil {
		rep.DocNo = ev.Bill.CompanyDocNo
	}
	if rep.DocNo == "" {
		rep.DocNo = "-"
	}
	issue := ev.ReadDate
	if ev.Bill != nil && ev.Bill.IssueDate != nil {
		issue = *ev.Bill.IssueDate
	}
	rep.IssueDate = calc.DateTH(&issue, true)

	latest := rptSumActive(rep.Active, false)
	var prev *calc.Tou
	if rep.HasPrev {
		prev = rptSumActive(rep.Active, true)
	}

	// ---- ตารางภาพรวม (หน้า 1–2)
	rep.OvRange = calc.DateSlashTH(ev.Range.Start) + "-" + calc.DateSlashTH(ev.Range.End)
	rep.Multi = len(rep.Active) > 1 && ctx.Project.MeterLayout != "combined"
	orDash := func(ok bool, s string) string {
		if ok {
			return s
		}
		return "-"
	}
	if rep.Multi {
		for i, m := range rep.Active {
			var mp *calc.Tou
			if rep.HasPrev {
				mp = m.Previous
			}
			b := rptOvBlock{Idx: i + 1, MeterNo: m.MeterNo, Name: m.Name, Problem: m.IsProblem}
			for _, t := range rptTous {
				b.Rows = append(b.Rows, rptOvRow{"kWh " + t.Name, t.Rate, rptKwh(rptTouK(m.Latest, t.K)), orDash(mp != nil, rptKwh(rptTouK(mp, t.K))), rptKwh(rptTouK(m.Usage.Kwh, t.K))})
			}
			b.Total = rptOvRow{Label: "รวมหน่วยการจัดการพลังงาน", Latest: orDash(m.Latest != nil, rptKwh(rptTouSum(m.Latest))),
				Prev: orDash(mp != nil, rptKwh(rptTouSum(mp))), Usage: orDash(m.Usage.Kwh != nil, rptKwh(rptTouSum(m.Usage.Kwh)))}
			rep.OvBlocks = append(rep.OvBlocks, b)
		}
	} else {
		for _, t := range rptTous {
			rep.OvRows = append(rep.OvRows, rptOvRow{"kWh " + t.Name, t.Rate, rptKwh(rptTouK(latest, t.K)), orDash(prev != nil, rptKwh(rptTouK(prev, t.K))),
				orDash(res.MetersComplete, rptKwhV(res.Kwh.Get(t.K)))})
		}
		rep.OvTotal = rptOvRow{Label: "รวมหน่วยการจัดการพลังงาน", Latest: orDash(latest != nil, rptKwh(rptTouSum(latest))),
			Prev: orDash(prev != nil, rptKwh(rptTouSum(prev))), Usage: orDash(res.MetersComplete, rptKwhV(res.TotalKwh))}
	}
	var probs []string
	for _, m := range rep.Active {
		if m.IsProblem {
			probs = append(probs, m.MeterNo)
		}
	}
	if len(probs) > 0 {
		rep.Problems = fmt.Sprintf("* มิเตอร์ %s มีปัญหา ไม่มีเลขอ่านงวดนี้ — ใช้หน่วยที่กรอกเอง (ดูหมายเหตุงวด)", strings.Join(probs, ", "))
	}

	// ---- ตารางคำนวณ (หน้า 1–2)
	if res.DiscountPct != nil {
		rep.DiscLabel = calc.Pct(&res.DiscountPct.On, 0)
	}
	for _, t := range rptTous {
		row := rptCalcRow{Label: "kWh " + t.Name, Kwh: orDash(res.MetersComplete, rptKwhV(res.Kwh.Get(t.K))), Base: "-", Paid: "-", Amount: "-"}
		if ev.BaseRate != nil {
			row.Base = ev.BaseRate.Get(t.K).StringFixed(4)
		}
		if ev.PaidRate != nil {
			row.Paid = ev.PaidRate.Get(t.K).StringFixed(4)
		}
		row.Amount = rptBaht(rptTouK(res.AmountLines, t.K))
		rep.CalcRows = append(rep.CalcRows, row)
	}
	rep.CalcTotal = rptBaht(res.Amount)
	if ev.Share != nil {
		rep.PeaPct, rep.CoPct = ev.Share.Pea.String(), ev.Share.Company.String()
	}
	if ev.Bill != nil {
		rep.Note = strings.TrimSpace(ev.Bill.Note)
	}
	if cc := res.CompanyCheck; cc != nil {
		rep.CheckBad = (cc.AmountMatch != nil && !*cc.AmountMatch) || (cc.KwhMatch != nil && !*cc.KwhMatch)
		rep.CheckOK = cc.AmountMatch != nil && *cc.AmountMatch
	}

	// ---- หัวกระดาษ
	info := lh.Info
	if strings.TrimSpace(info) == "" {
		info = ctx.Project.Company
	}
	rep.Lh1 = &rptLh{Logo: lh.CompanyLogo, Rows: rptSplitLines(info), Fallback: rptOrElse(ctx.Project.Company, "บริษัท")}
	rep.Lh2 = &rptLh{Logo: lh.PeaLogo, Fallback: "การไฟฟ้าส่วนภูมิภาค"}

	// ---- หน้า 3
	first := ev.Index <= 1
	type blk struct {
		no, name     string
		prev, latest *calc.Tou
		usage        *calc.Tou
	}
	var blocks []blk
	if ctx.Project.MeterLayout == "combined" && len(rep.Active) > 1 {
		var u *calc.Tou
		if res.MetersComplete {
			k := res.Kwh
			u = &k
		}
		blocks = []blk{{strings.Join(nos, ", "), fmt.Sprintf("รวม %d เครื่อง", len(rep.Active)), rptSumActive(rep.Active, true), latest, u}}
	} else {
		for _, m := range rep.Active {
			blocks = append(blocks, blk{m.MeterNo, m.Name, m.Previous, m.Latest, m.Usage.Kwh})
		}
	}
	rd := ev.ReadDate
	for _, m := range blocks {
		pv := m.prev
		if first {
			pv = nil
		}
		lt := m.latest
		b := rptP3Block{Title: m.no, Range: rep.OvRange}
		if m.name != "" {
			b.Title += " — " + m.name
		}
		for _, t := range rptTous {
			b.Rows = append(b.Rows, rptOvRow{t.Name, t.Rate, rptKwh(rptTouK(lt, t.K)), orDash(pv != nil, rptKwh(rptTouK(pv, t.K))), rptKwh(rptTouK(m.usage, t.K))})
		}
		b.Total = rptOvRow{Label: "kWh TOTAL", Latest: orDash(lt != nil, rptKwh(rptTouSum(lt))), Prev: orDash(pv != nil, rptKwh(rptTouSum(pv))), Usage: orDash(m.usage != nil, rptKwh(rptTouSum(m.usage)))}
		prevDate := "-"
		if !first {
			st := ev.Range.Start
			prevDate = calc.DateTHShort(&st)
		}
		s := func(t *calc.Tou) string { return orDash(t != nil, rptKwh(rptTouSum(t))) }
		pk := func(k string) string { return orDash(pv != nil, rptKwh(rptTouK(pv, k))) }
		b.Codes = []rptCodeRow{
			{"095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งก่อน", prevDate, "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งสุดท้าย", calc.DateTHShort(&rd)},
			{"111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งก่อน", s(pv), "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งสุดท้าย", s(lt)},
			{"010", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งก่อน", pk("on"), "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งสุดท้าย", rptKwh(rptTouK(lt, "on"))},
			{"020", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งก่อน", pk("off"), "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งสุดท้าย", rptKwh(rptTouK(lt, "off"))},
			{"030", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งก่อน", pk("hol"), "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งสุดท้าย", rptKwh(rptTouK(lt, "hol"))},
		}
		b.NotStored = []rptNotStored{
			{"050", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งสุดท้าย"},
			{"060", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งสุดท้าย"},
			{"070", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งสุดท้าย"},
			{"015", "กิโลวัตต์สะสม Rate A ปัจจุบัน", "กิโลวัตต์สะสม Rate A ปัจจุบัน"},
			{"016", "กิโลวัตต์สะสม Rate B ปัจจุบัน", "กิโลวัตต์สะสม Rate B ปัจจุบัน"},
			{"017", "กิโลวัตต์สะสม Rate C ปัจจุบัน", "กิโลวัตต์สะสม Rate C ปัจจุบัน"},
			{"222", "กิโลวาร์-ชั่วโมงรวม Reset ครั้งก่อน", "กิโลวาร์-ชั่วโมงรวม Reset ครั้งสุดท้าย"},
			{"280", "กิโลวาร์สูงสุด Reset ครั้งก่อน", "กิโลวาร์สูงสุด Reset ครั้งสุดท้าย"},
			{"118", "กิโลวาร์สะสม Reset ครั้งก่อน", "กิโลวาร์สะสม Reset ครั้งสุดท้าย"},
		}
		rep.P3 = append(rep.P3, b)
	}

	// ---- หน้า 4 (ข้อมูลเลขอ่านสะสม)
	billDates := map[string]*rptStr{}
	for _, b := range ctx.Site.Bills {
		if b.ReadDate != nil {
			t := calc.DateOnly(*b.ReadDate)
			billDates[b.Period] = &rptStr{fmt.Sprintf("%d/%d/%d 00:00", int(t.Month()), t.Day(), t.Year())}
		}
	}
	for _, m := range ctx.Site.Meters {
		for _, rdg := range m.Readings {
			if rdg.Period > ev.Period {
				continue
			}
			tm := "-"
			if bd := billDates[rdg.Period]; bd != nil {
				tm = bd.s
			}
			rep.P4 = append(rep.P4, rptP4Row{Name: "CEWE (" + m.MeterNo + ")", Time: tm, Total: rptRaw4(rdg.Latest.Sum()), A: rptRaw4(rdg.Latest.On),
				B: rptRaw4(rdg.Latest.Off), C: rptRaw4(rdg.Latest.Hol), Period: calc.PeriodLabelTH(rdg.Period, false), Cur: rdg.Period == ev.Period})
		}
	}

	// ---- หน้า 5
	for i, m := range rep.Active {
		row := rptP5Row{Idx: fmt.Sprint(i + 1), Name: "เครื่องวัดรหัส " + m.MeterNo}
		nm := m.Name
		if nm == "" {
			nm = ctx.Site.Name
		}
		row.Name2 = "-" + nm
		for _, t := range rptTous {
			row.Cells = append(row.Cells, rptKwh(rptTouK(m.Latest, t.K)), orDash(rep.HasPrev, rptKwh(rptTouK(m.Previous, t.K))))
		}
		row.Total = orDash(m.Usage.Kwh != nil, rptKwh(rptTouSum(m.Usage.Kwh)))
		rep.P5 = append(rep.P5, row)
	}
	for _, t := range rptTous {
		rep.P5Tot.Cells = append(rep.P5Tot.Cells, rptKwh(rptTouK(latest, t.K)), orDash(prev != nil, rptKwh(rptTouK(prev, t.K))))
	}
	rep.P5Tot.Total = orDash(res.MetersComplete, rptKwhV(res.TotalKwh))

	// ---- หน้า 6
	y, _ := calc.PeriodParts(ev.Period)
	rep.P6Year = y + 543
	rep.Amount = ctx.Project.StatsBaht == "amount"
	months, tot := service.CalendarYearStats(ctx, y, ev.Period)
	for i, m := range months {
		row := rptP6Month{Month: calc.ThMonthsFull[i], Cells: make([]string, 6)}
		if m.Has {
			x := &m.Ev.Result
			for j, t := range rptTous {
				row.Cells[j*2] = rptKwhV(x.Kwh.Get(t.K))
				if rep.Amount {
					row.Cells[j*2+1] = rptBaht(rptTouK(x.AmountLines, t.K))
				} else {
					row.Cells[j*2+1] = rptKwh(rptTouK(m.Ev.PaidRate, t.K))
				}
			}
			row.Kwh, row.Baht = rptKwhV(x.TotalKwh), rptBaht(x.Amount)
		}
		rep.P6 = append(rep.P6, row)
	}
	rep.P6Tot = rptP6Month{Month: "รวม", Kwh: rptKwhV(tot.Kwh), Baht: rptBahtV(tot.Amount), Cells: []string{rptKwhV(tot.KwhOn), "", rptKwhV(tot.KwhOff), "", rptKwhV(tot.KwhHol), ""}}
	if rep.Amount {
		rep.P6Tot.Cells[1], rep.P6Tot.Cells[3], rep.P6Tot.Cells[5] = rptBahtV(tot.BahtOn), rptBahtV(tot.BahtOff), rptBahtV(tot.BahtHol)
	}
	for _, h := range service.YearlyHistory(ctx, 9, ev.Period) {
		row := rptP6Hist{Year: h.YearBE}
		if h.Count > 0 {
			row.Max, row.Min, row.Kwh, row.Baht = rptKwh(h.Max), rptKwh(h.Min), rptKwhV(h.Kwh), rptBahtV(h.Amount)
		}
		rep.P6Hist = append(rep.P6Hist, row)
	}

	// ---- หน้า 7
	c := service.ContractYearComparison(ctx, ev.ContractYear, ev.Period)
	rep.P7Year = c.TitleYearBE
	rep.P7Warn = c.Year == nil
	rep.P7Head = fmt.Sprintf("ปีสัญญาที่ %d", ev.ContractYear)
	for _, row := range c.Rows {
		pr := rptP7Row{Label: row.Label}
		if row.Forecast != nil {
			pr.FKwh, pr.FBaht = rptBlank4(row.Forecast.Kwh), rptBlank2(row.Forecast.Baht)
		}
		if row.Ev != nil {
			x := &row.Ev.Result
			pr.Kwh, pr.Base, pr.Amount = rptKwhV(x.TotalKwh), rptBaht(x.BaseAmount), rptBaht(x.Amount)
			pr.DKwh, pr.DBaht, pr.DPct = rptKwh(x.DiffKwh), rptBaht(x.DiffBaht), calc.Pct(x.DiffPct, 2)
		}
		rep.P7 = append(rep.P7, pr)
	}
	t := rptP7Row{Label: "รวม"}
	if c.Year != nil {
		t.FKwh, t.FBaht = rptBlank4(&c.Year.Kwh), rptBlank2(&c.Year.Baht)
	}
	if c.AnyActual {
		t.Kwh, t.Base, t.Amount = rptKwhV(c.Kwh), rptBahtV(c.Base), rptBahtV(c.Amount)
		if c.FKwhElapsed.IsPositive() {
			t.DKwh = rptKwhV(c.DiffKwh)
		}
		if c.FBahtElapsed.IsPositive() {
			t.DBaht = rptBahtV(c.DiffBaht)
		}
	}
	if c.DiffPct != nil {
		t.DPct = calc.Pct(c.DiffPct, 2)
	}
	rep.P7Tot = t
	return rep
}

type rptStr struct{ s string }

func rptOrElse(a, b string) string {
	if strings.TrimSpace(a) == "" {
		return b
	}
	return a
}

func rptSplitLines(s string) []string {
	var out []string
	for _, l := range strings.Split(s, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

// rptRaw4 ตัวเลขแบบโปรแกรม CEWE (ไม่คั่นหลักพัน ตัดศูนย์ท้าย ไม่เกิน 4 ตำแหน่ง)
func rptRaw4(d calc.Dec) string { return d.Round(4).String() }

// Sum ผลรวม 3 อัตรา (ใช้ใน template)
func (r *RptReport) Sum(t *calc.Tou) *calc.Dec { return rptTouSum(t) }
