package xlsx

import (
	"fmt"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

var touLabelX = map[string]string{"on": "ON PEAK (RATE A)", "off": "OFF PEAK (RATE B)", "hol": "HOLIDAY (RATE C)"}

// รหัสหน้า (n) ของแต่ละชีตตามลำดับที่สร้าง — หน้า 4 (เลขอ่านสะสม) อยู่ท้ายสุด
var sheetPageN = []int{1, 2, 3, 5, 6, 7, 4}

func activeMeters(ev *service.SiteEval) []service.MeterEval {
	var out []service.MeterEval
	for _, m := range ev.Meters {
		if m.Active {
			out = append(out, m)
		}
	}
	return out
}

func sumTou(ms []service.MeterEval, prev bool) *calc.Tou {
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

func touSumP(t *calc.Tou) any {
	if t == nil {
		return nil
	}
	return numv(t.Sum())
}

func touGetP(t *calc.Tou, k string) any {
	if t == nil {
		return nil
	}
	return numv(t.Get(k))
}

func share2(ev *service.SiteEval) (pea, co string) {
	if ev.Share == nil {
		return "", ""
	}
	return ev.Share.Pea.String(), ev.Share.Company.String()
}

// ReportWorkbook ใบสรุปรายเดือนของสถานที่ (7 ชีต ตามรูปแบบเอกสารบริษัท; ตัดหน้าที่โครงการปิดไว้)
func ReportWorkbook(ctx *service.Ctx, period string) ([]byte, error) {
	ev := service.EvaluateSite(ctx, period, service.EvalOpts{})
	r := &ev.Result
	b := newBook()
	active := activeMeters(ev)
	bd := ropt{Border: true}
	withFmt := func(m map[int]string) ropt { return ropt{Border: true, Fmt: m} }

	// 1) หนังสือยืนยัน
	ws := b.sheet("1 หนังสือยืนยัน")
	ws.widths(34, 20, 18, 18, 22, 22)
	ws.add([]any{"หนังสือยืนยันค่าจัดการพลังงาน"}, ropt{Bold: true, Size: 14})
	name := ctx.Project.FullName
	if name == "" {
		name = ctx.Project.Name
	}
	if ctx.Project.ProjectType != "single" {
		name = fmt.Sprintf("%s (%s)", name, ctx.Site.Name)
	}
	sd := ctx.Site.ServiceStart
	rd := ev.ReadDate
	shareTxt := "-"
	pea, co := share2(ev)
	if ev.Share != nil {
		shareTxt = fmt.Sprintf("กฟภ. %s%% / บริษัท %s%%", pea, co)
	}
	var nos []string
	for _, m := range active {
		nos = append(nos, m.MeterNo)
	}
	docNo := ""
	if ev.Bill != nil {
		docNo = ev.Bill.CompanyDocNo
	}
	type kv struct{ k, v string }
	info := []kv{
		{"ชื่อโครงการ", name},
		{"เลขที่สัญญา", ctx.Project.ContractNo},
		{"อายุสัญญา", lifeTextXL(ctx.Project.LifeYears, ctx.Project.LifeMonths)},
		{"วันที่เริ่มให้บริการ", calc.DateTH(&sd, true)},
		{"ค่าจัดการพลังงานเดือน", calc.PeriodLabelTH(period, true)},
		{"งวดการจ่ายเงินที่", fmt.Sprintf("%d/%d", ev.Index, ev.TotalPeriods)},
		{"ประเภทอัตรา", ctx.Site.TariffType},
		{"วันที่อ่านหน่วย", calc.DateTH(&rd, true)},
		{"ช่วงเวลาที่อ่านหน่วย", calc.DateSlashTH(ev.Range.Start) + "-" + calc.DateSlashTH(ev.Range.End)},
		{"อัตราส่วนแบ่ง", shareTxt},
		{"รหัสเครื่องวัด", strings.Join(nos, ", ")},
		{"เลขที่เอกสารบริษัท", docNo},
	}
	for _, x := range info {
		ws.add([]any{x.k, x.v}, ropt{})
	}
	ws.add(nil, ropt{})
	ws.add([]any{"TOU Rate", "ปริมาณพลังงานไฟฟ้า (หน่วย)", "อัตราปกติ", "หักส่วนลด", "ก่อนส่วนลด (บาท)", "รวมเป็นเงิน (บาท)"}, ropt{Header: true})
	f1 := map[int]string{2: N4, 3: "0.0000", 4: "0.0000", 5: N2, 6: N2}
	for _, k := range calc.TouKeys {
		var kw, br, pr, bl, al any
		if r.MetersComplete {
			kw = numv(r.Kwh.Get(k))
		}
		if ev.BaseRate != nil {
			br = numv(ev.BaseRate.Get(k))
		}
		if ev.PaidRate != nil {
			pr = numv(ev.PaidRate.Get(k))
		}
		if r.BaseLines != nil {
			bl = numv(r.BaseLines.Get(k))
		}
		if r.AmountLines != nil {
			al = numv(r.AmountLines.Get(k))
		}
		ws.add([]any{"kWh " + touLabelX[k], kw, br, pr, bl, al}, withFmt(f1))
	}
	var totKwh any
	if r.MetersComplete {
		totKwh = numv(r.TotalKwh)
	}
	f1b := ropt{Border: true, Bold: true, Fmt: f1}
	ws.add([]any{"รวม", totKwh, nil, nil, num(r.BaseAmount), num(r.Amount)}, f1b)
	ws.add([]any{"ส่วนแบ่ง กฟภ. " + pea + "%", nil, nil, nil, nil, num(r.PeaShare)}, f1b)
	ws.add([]any{"ส่วนแบ่งบริษัท " + co + "%", nil, nil, nil, nil, num(r.CompanyShare)}, f1b)
	ws.add(nil, ropt{})
	if cc := r.CompanyCheck; cc != nil {
		st := func(match *bool, diff *calc.Dec) string {
			if match == nil {
				return "-"
			}
			if *match {
				return "ตรง"
			}
			return "ต่าง " + diff.String()
		}
		ws.add([]any{"เทียบเอกสารบริษัท — หน่วย", st(cc.KwhMatch, cc.KwhDiff)}, ropt{})
		ws.add([]any{"เทียบเอกสารบริษัท — ค่าจัดการ", st(cc.AmountMatch, cc.AmountDiff)}, ropt{})
	}
	for _, i := range r.Issues {
		ws.add([]any{"หมายเหตุ", i.Message}, ropt{})
	}

	// 2) สรุปค่าจัดการพลังงาน สำหรับผู้รับบริการ (เลขที่สัญญา กฟภ.–ผู้รับบริการ, ไม่มีส่วนแบ่ง)
	w2 := b.sheet("2 สรุปผู้รับบริการ")
	w2.widths(34, 20, 18, 18, 22)
	w2.add([]any{"สรุปค่าจัดการพลังงาน (สำหรับผู้รับบริการ)"}, ropt{Bold: true, Size: 14})
	for _, x := range info {
		if x.k == "อัตราส่วนแบ่ง" || x.k == "เลขที่เอกสารบริษัท" {
			continue
		}
		v := x.v
		if x.k == "เลขที่สัญญา" {
			v = ctx.Project.CustomerContractNo
		}
		w2.add([]any{x.k, v}, ropt{})
	}
	w2.add(nil, ropt{})
	w2.add([]any{"TOU Rate", "ปริมาณพลังงานไฟฟ้า (หน่วย)", "อัตราปกติ", "หักส่วนลด", "รวมเป็นเงิน (บาท)"}, ropt{Header: true})
	f2 := map[int]string{2: N4, 3: "0.0000", 4: "0.0000", 5: N2}
	for _, k := range calc.TouKeys {
		var kw, br, pr, al any
		if r.MetersComplete {
			kw = numv(r.Kwh.Get(k))
		}
		if ev.BaseRate != nil {
			br = numv(ev.BaseRate.Get(k))
		}
		if ev.PaidRate != nil {
			pr = numv(ev.PaidRate.Get(k))
		}
		if r.AmountLines != nil {
			al = numv(r.AmountLines.Get(k))
		}
		w2.add([]any{"kWh " + touLabelX[k], kw, br, pr, al}, withFmt(f2))
	}
	w2.add([]any{"รวมค่าจัดการพลังงานไฟฟ้าหลังหักส่วนลด", nil, nil, nil, num(r.Amount)}, ropt{Border: true, Bold: true, Fmt: f2})

	// 3) ใบสรุปรายละเอียด หน้า 1/5 — ตารางรหัสหมายเหตุ ต่อมิเตอร์
	w3 := b.sheet("3 รายละเอียด (1-5)")
	w3.widths(8, 40, 18, 8, 40, 18)
	w3.add([]any{"ใบสรุปรายละเอียดการจัดการพลังงาน", "", "", "", "เลขที่เอกสาร: " + docNo}, ropt{Bold: true})
	type blk struct {
		no           string
		prev, latest *calc.Tou
	}
	var blocks []blk
	if ctx.Project.MeterLayout == "combined" && len(active) > 1 {
		blocks = []blk{{strings.Join(nos, ", "), sumTou(active, true), sumTou(active, false)}}
	} else {
		for _, m := range active {
			blocks = append(blocks, blk{m.MeterNo, m.Previous, m.Latest})
		}
	}
	rngTxt := calc.DateSlashTH(ev.Range.Start) + "-" + calc.DateSlashTH(ev.Range.End)
	first := ev.Index <= 1
	for _, m := range blocks {
		pv := m.prev
		if first {
			pv = nil
		}
		w3.add(nil, ropt{})
		w3.add([]any{"หมายเลขเครื่องวัด", m.no, "", "ช่วงเวลาที่อ่านหน่วย", rngTxt}, ropt{Bold: true})
		w3.add([]any{"รหัส", "ความหมาย", "ค่าที่อ่านได้", "รหัส", "ความหมาย", "ค่าที่อ่านได้"}, ropt{Header: true})
		f3 := map[int]string{3: N4, 6: N4}
		var prevDate any = "-"
		if !first {
			prevDate = calc.DateTHShort(&ev.Range.Start)
		}
		w3.add([]any{"095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งก่อน", prevDate, "095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งสุดท้าย", calc.DateTHShort(&rd)}, withFmt(f3))
		w3.add([]any{"111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งก่อน", touSumP(pv), "111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งสุดท้าย", touSumP(m.latest)}, withFmt(f3))
		for _, c := range [][3]string{{"010", "on", "A"}, {"020", "off", "B"}, {"030", "hol", "C"}} {
			w3.add([]any{c[0], "กิโลวัตต์-ชั่วโมง Rate " + c[2] + " Reset ครั้งก่อน", touGetP(pv, c[1]), c[0], "กิโลวัตต์-ชั่วโมง Rate " + c[2] + " Reset ครั้งสุดท้าย", touGetP(m.latest, c[1])}, withFmt(f3))
		}
		for _, c := range []string{"050", "060", "070", "015", "016", "017", "222", "280", "118"} {
			w3.add([]any{c, "(ค่า Demand / kVAr — ไม่ได้บันทึก)", "-", c, "", "-"}, withFmt(f3))
		}
	}

	// 5) รายเครื่องวัด
	wm := b.sheet("5 รายเครื่องวัด (3-5)")
	wm.widths(append([]float64{8, 18}, append(repeatW(6, 16), 18)...)...)
	wm.add([]any{"ลำดับ", "เครื่องวัด", "A ล่าสุด", "A ครั้งก่อน", "B ล่าสุด", "B ครั้งก่อน", "C ล่าสุด", "C ครั้งก่อน", "หน่วยรวม"}, ropt{Header: true})
	fm := map[int]string{3: N4, 4: N4, 5: N4, 6: N4, 7: N4, 8: N4, 9: N4}
	for i, m := range active {
		row := []any{i + 1, m.MeterNo}
		for _, k := range calc.TouKeys {
			row = append(row, touGetP(m.Latest, k))
			if ev.Index > 1 {
				row = append(row, touGetP(m.Previous, k))
			} else {
				row = append(row, nil)
			}
		}
		row = append(row, touSumP(m.Usage.Kwh))
		wm.add(row, withFmt(fm))
	}

	// 6) สถิติรายเดือน + ย้อนหลัง
	y, _ := calc.PeriodParts(period)
	months, totals := service.CalendarYearStats(ctx, y, period)
	wsS := b.sheet("6 สถิติ (4-5)")
	wsS.widths(append([]float64{14}, repeatW(8, 16)...)...)
	wsS.add([]any{fmt.Sprintf("สถิติการจัดการพลังงานรายเดือน ปี %d", y+543)}, ropt{Bold: true})
	amountMode := ctx.Project.StatsBaht == "amount"
	bl := "บาท/หน่วย"
	if amountMode {
		bl = "บาท"
	}
	wsS.add([]any{"เดือน", "A หน่วย", "A " + bl, "B หน่วย", "B " + bl, "C หน่วย", "C " + bl, "รวมหน่วย", "ค่าจัดการ (บาท)"}, ropt{Header: true})
	fs := map[int]string{2: N4, 3: N4, 4: N4, 5: N4, 6: N4, 7: N4, 8: N4, 9: N2}
	if amountMode {
		fs[3], fs[5], fs[7] = N2, N2, N2
	}
	for i, m := range months {
		if !m.Has {
			wsS.add([]any{calc.ThMonthsFull[i]}, withFmt(fs))
			continue
		}
		x := &m.Ev.Result
		row := []any{calc.ThMonthsFull[i]}
		for _, k := range calc.TouKeys {
			row = append(row, numv(x.Kwh.Get(k)))
			if amountMode {
				row = append(row, touGetP(x.AmountLines, k))
			} else {
				row = append(row, touGetP(m.Ev.PaidRate, k))
			}
		}
		row = append(row, numv(x.TotalKwh), num(x.Amount))
		wsS.add(row, withFmt(fs))
	}
	var bOn, bOff, bHol any
	if amountMode {
		bOn, bOff, bHol = numv(totals.BahtOn), numv(totals.BahtOff), numv(totals.BahtHol)
	}
	wsS.add([]any{"รวม", numv(totals.KwhOn), bOn, numv(totals.KwhOff), bOff, numv(totals.KwhHol), bHol, numv(totals.Kwh), numv(totals.Amount)},
		ropt{Border: true, Bold: true, Fmt: fs})
	wsS.add(nil, ropt{})
	wsS.add([]any{"สถิติการจัดการพลังงานย้อนหลัง 10 ปี"}, ropt{Bold: true})
	wsS.add([]any{"ปี", "สูงสุด (kWh)", "ต่ำสุด (kWh)", "รวมหน่วย", "รวมค่าจัดการ (บาท)"}, ropt{Header: true})
	fh := map[int]string{2: N4, 3: N4, 4: N4, 5: N2}
	for _, h := range service.YearlyHistory(ctx, 9, period) {
		if h.Count > 0 {
			wsS.add([]any{h.YearBE, num(h.Max), num(h.Min), numv(h.Kwh), numv(h.Amount)}, withFmt(fh))
		} else {
			wsS.add([]any{h.YearBE}, withFmt(fh))
		}
	}

	// 7) เทียบประมาณการปีสัญญา
	c := service.ContractYearComparison(ctx, ev.ContractYear, period)
	wf := b.sheet("7 เทียบประมาณการ (5-5)")
	wf.widths(append([]float64{24}, repeatW(8, 16)...)...)
	wf.add([]any{fmt.Sprintf("ค่าพลังงานไฟฟ้าประมาณการของปี %d (ปีสัญญาที่ %d)", c.TitleYearBE, ev.ContractYear)}, ropt{Bold: true})
	wf.add([]any{"เดือนที่", "ประมาณการ หน่วย", "ประมาณการ บาท", "จริง หน่วย", "จริง บาท", "ภายหลังส่วนลด", "ส่วนต่าง หน่วย", "ส่วนต่าง บาท", "ส่วนต่าง %"}, ropt{Header: true})
	ff := map[int]string{2: N4, 4: N4, 7: N4, 3: N2, 5: N2, 6: N2, 8: N2, 9: "0.00%"}
	for _, row := range c.Rows {
		var fk, fb any
		if row.Forecast != nil {
			fk, fb = num(row.Forecast.Kwh), num(row.Forecast.Baht)
		}
		if row.Ev != nil {
			x := &row.Ev.Result
			wf.add([]any{row.Label, fk, fb, numv(x.TotalKwh), num(x.BaseAmount), num(x.Amount), num(x.DiffKwh), num(x.DiffBaht), frac(x.DiffPct)}, withFmt(ff))
		} else {
			wf.add([]any{row.Label, fk, fb, nil, nil, nil, nil, nil, nil}, withFmt(ff))
		}
	}
	var yk, yb any
	if c.Year != nil {
		yk, yb = numv(c.Year.Kwh), numv(c.Year.Baht)
	}
	wf.add([]any{"รวม", yk, yb, numv(c.Kwh), numv(c.Base), numv(c.Amount), numv(c.DiffKwh), numv(c.DiffBaht), frac(c.DiffPct)}, ropt{Border: true, Bold: true, Fmt: ff})

	// 4) ข้อมูลเลขอ่านสะสม — ชีตสุดท้าย (เทียบภาพโปรแกรม CEWE หน้า 2/5)
	w4 := b.sheet("4 ข้อมูลมิเตอร์ (2-5)")
	w4.widths(22, 18, 18, 18, 18, 18)
	w4.add([]any{"Name", "Time", "Total kWh Total", "Total kWh Rate A", "Total kWh Rate B", "Total kWh Rate C"}, ropt{Header: true})
	billDates := map[string]string{}
	for _, bl := range ctx.Site.Bills {
		if bl.ReadDate != nil {
			t := calc.DateOnly(*bl.ReadDate)
			billDates[bl.Period] = fmt.Sprintf("%d/%d/%d 00:00", int(t.Month()), t.Day(), t.Year())
		}
	}
	for _, m := range ctx.Site.Meters {
		for _, rd := range m.Readings {
			if rd.Period > period {
				continue
			}
			w4.add([]any{"CEWE (" + m.MeterNo + ")", billDates[rd.Period], numv(rd.Latest.Sum()), numv(rd.Latest.On), numv(rd.Latest.Off), numv(rd.Latest.Hol)}, bd)
		}
	}

	// ปิดหน้าที่โครงการตั้งไว้ไม่แสดง แล้วเรียงเลขชีตใหม่ให้ตรงกับไฟล์บริษัท
	layout := calc.VisiblePages(ctx.Project.HiddenReportPages)
	names := b.f.GetSheetList()
	var created []string
	for _, n := range names {
		if n != "Sheet1" {
			created = append(created, n)
		}
	}
	for i, n := range created {
		var pg *calc.VisiblePage
		for j := range layout.Pages {
			if layout.Pages[j].N == sheetPageN[i] {
				pg = &layout.Pages[j]
			}
		}
		if pg == nil {
			_ = b.f.DeleteSheet(n)
			continue
		}
		base := trimNo(n)
		if k := strings.LastIndex(base, " ("); k >= 0 && strings.HasSuffix(base, ")") && len(base)-k == 6 {
			base = base[:k]
		}
		nn := fmt.Sprintf("%d %s", pg.No, base)
		if pg.Sub > 0 {
			nn += fmt.Sprintf(" (%d-%d)", pg.Sub, layout.DetailTotal)
		}
		nn = truncRunes(nn, 31)
		if nn != n {
			if err := b.f.SetSheetName(n, nn); err != nil {
				return nil, err
			}
		}
	}
	return b.bytes()
}

// ProjectSummaryWorkbook สรุปรายโครงการต่องวด — ทุกสถานที่ + ยอดรวม
func ProjectSummaryWorkbook(st *store.Store, projectID, projectName, period string) ([]byte, error) {
	rows, totals, err := service.EvaluateProject(st, projectID, period)
	if err != nil {
		return nil, err
	}
	b := newBook()
	ws := b.sheet("สรุปโครงการ")
	ws.widths(append([]float64{6, 46, 14, 10}, append(repeatW(10, 15), 14, 22)...)...)
	ws.add([]any{fmt.Sprintf("สรุปค่าจัดการพลังงาน %s — งวด %s", projectName, calc.PeriodLabelTH(period, true))}, ropt{Bold: true, Size: 13})
	ws.add([]any{"#", "สถานที่", "มิเตอร์", "งวดที่", "A (kWh)", "B (kWh)", "C (kWh)", "รวม (kWh)", "ก่อนส่วนลด", "ค่าจัดการ", "กฟภ.", "บริษัท", "ประมาณการ kWh", "ส่วนต่าง %", "สถานะ", "เลขเอกสารบริษัท", "VAT 7%", "ค่าจัดการรวม VAT"}, ropt{Header: true})
	fm := map[int]string{5: N4, 6: N4, 7: N4, 8: N4, 13: N4, 9: N2, 10: N2, 11: N2, 12: N2, 17: N2, 18: N2, 14: "0.00%"}
	for i, p := range rows {
		r := &p.Ev.Result
		ok := r.Complete
		var nos []string
		for _, m := range p.Ev.Meters {
			if m.Active {
				nos = append(nos, m.MeterNo)
			}
		}
		idx := "-"
		if !p.Ev.BeforeStart {
			idx = fmt.Sprintf("%d/%d", p.Ev.Index, p.Ev.TotalPeriods)
		}
		g := func(d *calc.Dec) any {
			if ok {
				return num(d)
			}
			return nil
		}
		gv := func(d calc.Dec) any {
			if ok {
				return numv(d)
			}
			return nil
		}
		var diff any
		if ok && r.DiffPct != nil {
			diff = frac(r.DiffPct)
		}
		doc := ""
		if p.Ev.Bill != nil {
			doc = p.Ev.Bill.CompanyDocNo
		}
		ws.add([]any{i + 1, p.Ctx.Site.Name, strings.Join(nos, ", "), idx,
			gv(r.Kwh.On), gv(r.Kwh.Off), gv(r.Kwh.Hol), gv(r.TotalKwh), g(r.BaseAmount), g(r.Amount), g(r.PeaShare), g(r.CompanyShare),
			num(r.ForecastKwh), diff, p.Status.Label, doc, g(r.Vat), g(r.AmountInclVat)}, ropt{Border: true, Fmt: fm})
	}
	incl := totals.Amount.Add(totals.Vat)
	ws.add([]any{"", fmt.Sprintf("รวม (เฉพาะที่ข้อมูลครบ %d/%d สถานที่)", totals.CompleteSites, totals.Sites), "", "",
		numv(totals.KwhOn), numv(totals.KwhOff), numv(totals.KwhHol), numv(totals.TotalKwh), numv(totals.BaseAmount), numv(totals.Amount),
		numv(totals.PeaShare), numv(totals.CompanyShare), numv(totals.ForecastKwh), nil, nil, nil, numv(totals.Vat), numv(incl)},
		ropt{Border: true, Bold: true, Fmt: fm})
	ws.freeze(2)
	return b.bytes()
}

// ForecastWorkbook ตารางประมาณการครบอายุ (240/300 เดือน) เทียบผลจริง
func ForecastWorkbook(ctx *service.Ctx) ([]byte, error) {
	b := newBook()
	ws := b.sheet("ประมาณการ")
	ws.widths(append([]float64{8, 12, 8, 8}, repeatW(7, 16)...)...)
	ws.add([]any{fmt.Sprintf("ตารางประมาณการ %s — %s", lifeTextXL(ctx.Project.LifeYears, ctx.Project.LifeMonths), ctx.Site.Name)}, ropt{Bold: true})
	ws.add([]any{"งวดที่", "เดือน", "ปีที่", "เดือนที่", "ประมาณการ kWh", "ประมาณการ บาท", "จริง kWh", "จริง บาท (ก่อนส่วนลด)", "ค่าจัดการ", "ส่วนต่าง kWh", "ส่วนต่าง %"}, ropt{Header: true})
	ff := map[int]string{5: N4, 7: N4, 10: N4, 6: N2, 8: N2, 9: N2, 11: "0.00%"}
	for _, f := range ctx.Forecast.Table() {
		ev := service.EvaluateSite(ctx, f.Period, service.EvalOpts{SkipAverage: true})
		var tk, ba, am, dk, dp any
		if ev.Result.Complete {
			r := &ev.Result
			tk, ba, am, dk, dp = numv(r.TotalKwh), num(r.BaseAmount), num(r.Amount), num(r.DiffKwh), frac(r.DiffPct)
		}
		ws.add([]any{f.MonthNo, calc.PeriodLabelTH(f.Period, false), f.ContractYear, f.MonthInYear, num(f.Kwh), num(f.Baht), tk, ba, am, dk, dp},
			ropt{Border: true, Fmt: ff})
	}
	ws.freeze(2)
	return b.bytes()
}

// ImportTemplateRow มิเตอร์ที่เติมไว้ในแม่แบบ
type ImportTemplateRow struct{ MeterNo, Site string }

// ImportTemplateWorkbook แม่แบบนำเข้าเลขอ่าน — ถ้าระบุโครงการ/งวด จะเติมเลขมิเตอร์ไว้ให้
func ImportTemplateWorkbook(rows []ImportTemplateRow, period string) ([]byte, error) {
	b := newBook()
	ws := b.sheet("readings")
	ws.widths(append(repeatW(len(store.ImportColumns), 20), 46)...)
	head := make([]any, 0, len(store.ImportColumns)+1)
	for _, c := range store.ImportColumns {
		head = append(head, c)
	}
	head = append(head, "สถานที่ (ไม่ต้องแก้)")
	ws.add(head, ropt{Header: true})
	for _, r := range rows {
		ws.add([]any{r.MeterNo, period, "", nil, nil, nil, "", nil, nil, r.Site}, ropt{})
	}
	ws.freeze(1)
	help := b.sheet("คำอธิบาย")
	help.widths(100)
	for _, t := range []string{
		"กรอก 1 แถว ต่อ 1 มิเตอร์ ต่อ 1 งวด — Rate A/B/C คือเลขอ่าน 'สะสมล่าสุด' (ไม่ใช่หน่วยที่ใช้)",
		"ระบบจะดึง 'ครั้งก่อน' จากงวดก่อนหน้าเอง และตรวจว่าเลขไม่ลดลง",
		"งวด = เดือนของวันที่อ่านหน่วย เช่น อ่าน 21 ต.ค. 2569 → 2026-10",
		"เลขเอกสาร/หน่วยรวม/ค่าจัดการตามบริษัท ไม่บังคับ — ถ้ากรอก ระบบจะเทียบให้ (ใช้ค่าจากแถวแรกของสถานที่)",
		"นำเข้าหลายงวดในไฟล์เดียวได้ ระบบเรียงตามงวดให้เอง",
	} {
		help.add([]any{t}, ropt{})
	}
	return b.bytes()
}

func lifeTextXL(years, months int) string {
	switch {
	case months <= 0:
		return fmt.Sprintf("%d ปี", years)
	case years <= 0:
		return fmt.Sprintf("%d เดือน", months)
	}
	return fmt.Sprintf("%d ปี %d เดือน", years, months)
}
