package web

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

// การบันทึก/ตรวจแล้ว/ยกเลิกบิล/กู้คืน/แก้หัวตาราง ของหน้ากรอกเลขมิเตอร์ (พอร์ตจาก readings/actions.ts)

func rdTruncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func rdTouJSON(t *calc.Tou) any {
	if t == nil {
		return nil
	}
	return map[string]string{"on": t.On.String(), "off": t.Off.String(), "hol": t.Hol.String()}
}

// ตัวสะสมข้อผิดพลาดตอนอ่านฟอร์มบันทึก
type rdSaveForm struct {
	r    *http.Request
	errs []string
}

func (f *rdSaveForm) errf(format string, a ...any) {
	f.errs = append(f.errs, fmt.Sprintf(format, a...))
}

// num: dp = ทศนิยมสูงสุด — หน่วย/เลขอ่าน 4 ตำแหน่ง, เงิน 2 ตำแหน่ง
func (f *rdSaveForm) num(name, label string, dp int) *calc.Dec {
	s := rdClean(f.r.PostFormValue(name))
	if s == "" {
		return nil
	}
	if !regexp.MustCompile(fmt.Sprintf(`^-?\d+(\.\d{1,%d})?$`, dp)).MatchString(s) {
		f.errf("%s: ต้องเป็นตัวเลข ทศนิยมไม่เกิน %d ตำแหน่ง (%s)", label, dp, s)
		return nil
	}
	d := calc.D(s)
	if d.IsNegative() {
		f.errf("%s: ห้ามติดลบ", label)
		return nil
	}
	return &d
}

func (f *rdSaveForm) tou(prefix, label string) (t *calc.Tou, partial bool) {
	var vals [3]*calc.Dec
	filled := 0
	for i, k := range calc.TouKeys {
		vals[i] = f.num(prefix+"_"+k, label+" "+strings.ToUpper(k), 4)
		if vals[i] != nil {
			filled++
		}
	}
	if filled == 0 {
		return nil, false
	}
	if filled < 3 {
		f.errf("%s: ต้องกรอกให้ครบทั้ง 3 อัตรา (A/B/C)", label)
		return nil, true
	}
	return &calc.Tou{On: *vals[0], Off: *vals[1], Hol: *vals[2]}, false
}

func rdDateStrict(s string) (*time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, true
	}
	if len(s) != 10 {
		return nil, false
	}
	t, ok := calc.ParseDate(s)
	if !ok {
		return nil, false
	}
	return &t, true
}

type rdPlan struct {
	MeterID, MeterNo, ExistingID string
	Old                          any
	Data                         map[string]any
	W                            store.ReadingWrite
	Remove                       bool
	InitOld                      *calc.Tou
	InitNew                      *calc.Tou
}

func (s *Server) readingsSave(w http.ResponseWriter, r *http.Request, u *store.User) {
	siteID, period := r.PostFormValue("siteId"), r.PostFormValue("period")
	if !calc.IsValidPeriod(period) {
		rdJSON(w, 200, rdFail("งวดไม่ถูกต้อง"))
		return
	}
	env, err := s.rdLoad(u, siteID, period)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบสถานที่"))
		return
	}
	ctx, ev := env.Ctx, env.Ev
	if ev.BeforeStart {
		rdJSON(w, 200, rdFail("งวดนี้อยู่ก่อนวันเริ่มให้บริการของสถานที่"))
		return
	}
	// งวดที่ล็อก: แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ แก้ไขได้เลย
	if ev.Bill != nil && ev.Bill.Verified && !CanEditDepartment(u, ctx.Project.Department) {
		rdJSON(w, 200, rdFail("งวดนี้ตรวจแล้ว (ล็อก) — ต้องเป็นแอดมินหรือผู้ใช้แผนกเดียวกับโครงการจึงแก้ไขได้"))
		return
	}

	f := &rdSaveForm{r: r}
	var plans []rdPlan
	anyProblem := false

	for i := range ev.Meters {
		m := &ev.Meters[i]
		if !m.Active {
			continue
		}
		label := "มิเตอร์ " + m.MeterNo
		p := "m_" + m.MeterID
		if r.PostFormValue(p+"_remove") == "1" {
			if m.ReadingID != "" {
				plans = append(plans, rdPlan{MeterID: m.MeterID, MeterNo: m.MeterNo, ExistingID: m.ReadingID, Old: rdTouJSON(m.Latest), Remove: true,
					W: store.ReadingWrite{MeterID: m.MeterID, ExistingID: m.ReadingID, Remove: true}})
			}
			continue
		}
		isProblem := r.PostFormValue(p+"_problem") == "1"
		// มิเตอร์มีปัญหา: ไม่มีเลขอ่าน — กรอกหน่วยเดือนนี้ A/B/C เอง แล้วสร้างเลขสะสมเสมือน = ครั้งก่อน + หน่วยที่กรอก
		var manual, latest *calc.Tou
		if isProblem {
			var partial bool
			manual, partial = f.tou(p+"_manual", label+" หน่วยเดือนนี้ (มิเตอร์มีปัญหา)")
			if manual == nil {
				if !partial {
					f.errf("%s: มิเตอร์มีปัญหา ต้องกรอกหน่วยเดือนนี้ครบ 3 อัตรา (A/B/C)", label)
				}
				continue
			}
		} else {
			latest, _ = f.tou(p+"_latest", label)
			if latest == nil {
				continue // ว่าง = ยังไม่กรอก (ระบบจะแสดงสถานะ "ยังไม่กรอก")
			}
		}
		isReset := !isProblem && r.PostFormValue(p+"_reset") == "1"
		var oldFinal, newStart *calc.Tou
		if isReset {
			oldFinal, _ = f.tou(p+"_oldfinal", label+" เลขสุดท้ายเครื่องเก่า")
			newStart, _ = f.tou(p+"_newstart", label+" เลขเริ่มเครื่องใหม่")
		}

		// ครั้งก่อน: แก้ได้เฉพาะผู้ดูแล / เมื่อครั้งก่อนเป็นค่าประมาณจากมิเตอร์มีปัญหา
		canOv := env.canOv(m)
		var prevOverride *calc.Tou
		if canOv && r.PostFormValue(p+"_prevov") == "1" {
			prevOverride, _ = f.tou(p+"_prev", label+" ครั้งก่อน (แก้โดยผู้ดูแล)")
		}
		// งวดแรกของมิเตอร์ (ยังไม่มีเลขอ่านงวดก่อน): ครั้งก่อน = ค่าเริ่มต้นมิเตอร์ → กรอก/แก้ได้จากเอกสารงวดแรก
		first := rdFirst(m)
		var initNew *calc.Tou
		if first && prevOverride == nil {
			initNew, _ = f.tou(p+"_init", label+" ครั้งก่อน (งวดแรก)")
		}
		var previous *calc.Tou
		switch {
		case prevOverride != nil:
			previous = prevOverride
		case initNew != nil:
			previous = initNew
		case canOv:
			previous = m.NaturalPrevious
		default:
			previous = m.Previous
		}
		initChanged := false
		if initNew != nil {
			same := m.NaturalPrevious != nil
			if same {
				for _, k := range calc.TouKeys {
					if !m.NaturalPrevious.Get(k).Equal(initNew.Get(k)) {
						same = false
					}
				}
			}
			initChanged = !same
		}
		if previous == nil {
			f.errf("%s: ยังไม่มีค่าเริ่มต้นของมิเตอร์ — ไปที่หน้าสถานที่เพื่อกรอกค่าเริ่มต้นก่อน", label)
			continue
		}
		if isProblem {
			anyProblem = true
			l := calc.Tou{On: previous.On.Add(manual.On), Off: previous.Off.Add(manual.Off), Hol: previous.Hol.Add(manual.Hol)}
			latest = &l
		}
		if isReset {
			if oldFinal == nil {
				f.errf("%s: ติ๊กเปลี่ยนมิเตอร์แล้ว ต้องระบุเลขสุดท้ายของเครื่องเก่าครบ 3 อัตรา", label)
				continue
			}
			for _, k := range calc.TouKeys {
				if oldFinal.Get(k).LessThan(previous.Get(k)) {
					f.errf("%s %s: เลขสุดท้ายเครื่องเก่า (%s) น้อยกว่าครั้งก่อน (%s)", label, strings.ToUpper(k), oldFinal.Get(k).String(), previous.Get(k).String())
				}
				ns := calc.Zero
				if newStart != nil {
					ns = newStart.Get(k)
				}
				if latest.Get(k).LessThan(ns) {
					f.errf("%s %s: เลขล่าสุด (%s) น้อยกว่าเลขเริ่มเครื่องใหม่ (%s)", label, strings.ToUpper(k), latest.Get(k).String(), ns.String())
				}
			}
		} else {
			for _, k := range calc.TouKeys {
				if latest.Get(k).LessThan(previous.Get(k)) {
					f.errf(`%s %s: เลขล่าสุด (%s) น้อยกว่าครั้งก่อน (%s) — ถ้าเปลี่ยนมิเตอร์/รีเซ็ตเลข ให้ติ๊ก "เปลี่ยนมิเตอร์"`, label, strings.ToUpper(k), latest.Get(k).String(), previous.Get(k).String())
				}
			}
		}
		// งวดถัดไปที่กรอกไว้แล้ว ต้องไม่น้อยกว่าค่าใหม่
		for _, sm := range ctx.Site.Meters {
			if sm.ID != m.MeterID {
				continue
			}
			for _, rd := range sm.Readings {
				if rd.Period > period {
					if !rd.IsReset && rd.PrevOverride.On == nil {
						for _, k := range calc.TouKeys {
							nv := rd.Latest.Get(k)
							if nv.LessThan(latest.Get(k)) {
								f.errf("%s %s: เลขงวดถัดไป %s (%s) จะน้อยกว่าค่าที่กรอก (%s)", label, strings.ToUpper(k), rd.Period, nv.String(), latest.Get(k).String())
							}
						}
					}
					break
				}
			}
		}

		data := map[string]any{
			"onPeak": latest.On.String(), "offPeak": latest.Off.String(), "holiday": latest.Hol.String(),
			"isReset": isReset, "isProblem": isProblem,
			"oldFinalOnPeak": nil, "oldFinalOffPeak": nil, "oldFinalHoliday": nil,
			"newStartOnPeak": nil, "newStartOffPeak": nil, "newStartHoliday": nil,
			// ไม่มีช่องกรอกหมายเหตุรายมิเตอร์ในหน้านี้ — คงค่าเดิมไว้ (ฟอร์มส่งค่าเดิมกลับมา)
			"note": rdTruncRunes(r.PostFormValue(p+"_note"), 500),
		}
		if oldFinal != nil {
			data["oldFinalOnPeak"], data["oldFinalOffPeak"], data["oldFinalHoliday"] = oldFinal.On.String(), oldFinal.Off.String(), oldFinal.Hol.String()
		}
		if newStart != nil {
			data["newStartOnPeak"], data["newStartOffPeak"], data["newStartHoliday"] = newStart.On.String(), newStart.Off.String(), newStart.Hol.String()
		}
		rw := &store.ReadingData{Latest: *latest, IsReset: isReset, IsProblem: isProblem, OldFinal: oldFinal, NewStart: newStart,
			Note: data["note"].(string), SetPrevOverride: canOv, PrevOverride: prevOverride}
		if canOv {
			data["prevOverrideOnPeak"], data["prevOverrideOffPeak"], data["prevOverrideHoliday"] = nil, nil, nil
			if prevOverride != nil {
				data["prevOverrideOnPeak"], data["prevOverrideOffPeak"], data["prevOverrideHoliday"] = prevOverride.On.String(), prevOverride.Off.String(), prevOverride.Hol.String()
			}
		}
		plan := rdPlan{MeterID: m.MeterID, MeterNo: m.MeterNo, ExistingID: m.ReadingID, Data: data,
			W: store.ReadingWrite{MeterID: m.MeterID, ExistingID: m.ReadingID, Data: rw}}
		if m.ReadingID != "" {
			plan.Old = map[string]any{"latest": rdTouJSON(m.Latest), "isReset": m.IsReset, "prev": rdTouJSON(m.Previous), "prevSource": m.PreviousSource}
		}
		if initChanged {
			plan.InitOld, plan.InitNew = m.NaturalPrevious, initNew
			plan.W.InitNew = initNew
		}
		plans = append(plans, plan)
	}

	// ข้อมูลงวด (วันที่อ่าน / เลขเอกสาร / ยอดบริษัท)
	readDate, ok := rdDateStrict(r.PostFormValue("readDate"))
	if !ok {
		f.errf("วันที่อ่านหน่วยไม่ถูกต้อง")
	}
	issueDate, ok := rdDateStrict(r.PostFormValue("issueDate"))
	if !ok {
		f.errf("วันที่ออกเอกสารไม่ถูกต้อง")
	}
	if anyProblem && strings.TrimSpace(r.PostFormValue("billNote")) == "" {
		f.errf(`มิเตอร์มีปัญหา: ต้องระบุสาเหตุ/รายละเอียดในช่อง "หมายเหตุงวด" ด้านล่าง`)
	}
	companyKwh := f.num("companyKwh", "หน่วยรวมตามเอกสารบริษัท", 4)
	companyAmount := f.num("companyAmount", "ค่าจัดการตามเอกสารบริษัท", 2)
	if len(f.errs) > 0 {
		rdJSON(w, 200, rdFail(f.errs...))
		return
	}

	bw := store.BillWrite{ReadDate: readDate, IssueDate: issueDate,
		CompanyDocNo: rdTruncRunes(strings.TrimSpace(r.PostFormValue("companyDocNo")), 100), CompanyKwh: companyKwh, CompanyAmount: companyAmount,
		AnomalyConfirmed: r.PostFormValue("anomalyConfirmed") == "1", AnomalyNote: rdTruncRunes(r.PostFormValue("anomalyNote"), 500),
		Note: rdTruncRunes(r.PostFormValue("billNote"), 1000), UpdatedBy: u.Username}
	var ws []store.ReadingWrite
	for _, p := range plans {
		ws = append(ws, p.W)
	}
	if err := s.St.SaveReadings(siteID, period, u.Username, ws, bw); err != nil {
		rdJSON(w, 200, rdFail("บันทึกไม่สำเร็จ: "+err.Error()))
		return
	}

	for _, p := range plans {
		if p.InitNew != nil {
			s.St.Audit(u, "meter", p.MeterID, "update", fmt.Sprintf("ค่าเริ่มต้นมิเตอร์ %s (ครั้งก่อนของงวดแรก %s)", p.MeterNo, period), rdTouJSON(p.InitOld), rdTouJSON(p.InitNew))
		}
		switch {
		case p.Remove:
			s.St.Audit(u, "reading", p.ExistingID, "delete", fmt.Sprintf("ลบเลขอ่าน %s งวด %s", p.MeterNo, period), p.Old, nil)
		case p.ExistingID != "":
			s.St.Audit(u, "reading", p.ExistingID, "update", fmt.Sprintf("แก้เลขอ่าน %s งวด %s", p.MeterNo, period), p.Old, p.Data)
		default:
			s.St.Audit(u, "reading", p.MeterID, "create", fmt.Sprintf("กรอกเลขอ่าน %s งวด %s", p.MeterNo, period), nil, p.Data)
		}
	}
	var oldBill any
	if b := ev.Bill; b != nil {
		oldBill = map[string]any{"readDate": rdISODate(b.ReadDate), "issueDate": rdISODate(b.IssueDate), "companyDocNo": b.CompanyDocNo,
			"companyKwh": rdStrP(b.CompanyKwh), "companyAmount": rdStrP(b.CompanyAmount), "anomalyConfirmed": b.AnomalyConfirmed}
	}
	action := "create"
	if ev.Bill != nil {
		action = "update"
	}
	s.St.Audit(u, "bill", siteID+":"+period, action, fmt.Sprintf("ข้อมูลงวด %s %s", ctx.Site.Name, period), oldBill, map[string]any{
		"readDate": rdISODate(bw.ReadDate), "issueDate": rdISODate(bw.IssueDate), "companyDocNo": bw.CompanyDocNo,
		"companyKwh": rdStrP(bw.CompanyKwh), "companyAmount": rdStrP(bw.CompanyAmount), "anomalyConfirmed": bw.AnomalyConfirmed,
		"anomalyNote": bw.AnomalyNote, "note": bw.Note, "updatedBy": bw.UpdatedBy})

	n := 0
	for _, p := range plans {
		if p.Data != nil || p.Remove {
			n++
		}
	}
	msg := fmt.Sprintf("บันทึกแล้ว %d มิเตอร์", n)
	s.SetFlash(w, "ok", msg)
	rdJSON(w, 200, rdResp{"ok": true, "message": msg})
}

// ---------------------------------------------------------------- ตรวจแล้ว (ล็อก) / ปลดล็อก

func (s *Server) readingsVerify(w http.ResponseWriter, r *http.Request, u *store.User) {
	siteID, period := r.PostFormValue("siteId"), r.PostFormValue("period")
	verified := r.PostFormValue("verified") == "1"
	if !calc.IsValidPeriod(period) {
		rdJSON(w, 200, rdFail("งวดไม่ถูกต้อง"))
		return
	}
	ctx, err := service.LoadSiteCtx(s.St, siteID)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบสถานที่"))
		return
	}
	// ปลดล็อกได้: แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ
	if !verified && !CanEditDepartment(u, ctx.Project.Department) {
		rdJSON(w, 200, rdFail("ปลดล็อกได้เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกับโครงการ"))
		return
	}
	ev := service.EvaluateSite(ctx, period, service.EvalOpts{})
	if verified && !ev.Result.Complete {
		rdJSON(w, 200, rdFail("ข้อมูลยังไม่ครบหรือมีค่าผิดปกติที่ยังไม่ยืนยัน จึงยังกด 'ตรวจแล้ว' ไม่ได้"))
		return
	}
	rd := ev.ReadDate
	if err := s.St.SetBillVerified(siteID, period, u.Username, verified, &rd); err != nil {
		rdJSON(w, 200, rdFail("บันทึกไม่สำเร็จ: "+err.Error()))
		return
	}
	act, txt, msg := "unverify", "ปลดล็อก", "ปลดล็อกแล้ว"
	if verified {
		act, txt, msg = "verify", "ตรวจแล้ว/ล็อก", "ทำเครื่องหมายตรวจแล้ว"
	}
	s.St.Audit(u, "bill", siteID+":"+period, act, fmt.Sprintf("%s %s %s", txt, ctx.Site.Name, period), nil, nil)
	s.SetFlash(w, "ok", msg)
	rdJSON(w, 200, rdResp{"ok": true, "message": msg})
}

// ---------------------------------------------------------------- ยกเลิก / กู้คืนบิล

func rdSnapReading(x *store.Reading, meterNo string) store.SnapReading {
	n := func(t store.TouN) (any, any, any) {
		a := t.T()
		if a == nil {
			return nil, nil, nil
		}
		return a.On.String(), a.Off.String(), a.Hol.String()
	}
	o1, o2, o3 := n(x.OldFinal)
	n1, n2, n3 := n(x.NewStart)
	p1, p2, p3 := n(x.PrevOverride)
	return store.SnapReading{"meterId": x.MeterID, "meterNo": meterNo,
		"onPeak": x.Latest.On.String(), "offPeak": x.Latest.Off.String(), "holiday": x.Latest.Hol.String(),
		"isReset": x.IsReset, "isProblem": x.IsProblem,
		"oldFinalOnPeak": o1, "oldFinalOffPeak": o2, "oldFinalHoliday": o3,
		"newStartOnPeak": n1, "newStartOffPeak": n2, "newStartHoliday": n3,
		"prevOverrideOnPeak": p1, "prevOverrideOffPeak": p2, "prevOverrideHoliday": p3,
		"note": x.Note, "createdBy": x.CreatedBy}
}

func (s *Server) readingsCancel(w http.ResponseWriter, r *http.Request, u *store.User) {
	siteID, period, reason := r.PostFormValue("siteId"), r.PostFormValue("period"), strings.TrimSpace(r.PostFormValue("reason"))
	if !calc.IsValidPeriod(period) {
		rdJSON(w, 200, rdFail("งวดไม่ถูกต้อง"))
		return
	}
	if reason == "" {
		rdJSON(w, 200, rdFail("กรุณาระบุเหตุผลที่ยกเลิกบิล"))
		return
	}
	site, err := s.St.GetSite(siteID)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบสถานที่"))
		return
	}
	project, err := s.St.GetProject(site.ProjectID)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบโครงการ"))
		return
	}
	nos, _ := s.St.MeterNosOfSite(siteID)
	readings, err := s.St.ReadingsOfSitePeriod(siteID, period)
	if err != nil {
		rdJSON(w, 200, rdFail(err.Error()))
		return
	}
	bill, err := s.St.BillOf(siteID, period)
	if err != nil {
		rdJSON(w, 200, rdFail(err.Error()))
		return
	}
	if len(readings) == 0 && bill == nil {
		rdJSON(w, 200, rdFail("งวดนี้ยังไม่มีข้อมูลให้ยกเลิก"))
		return
	}
	if later := s.St.HasLaterReading(siteID, period); later != "" {
		rdJSON(w, 200, rdFail(fmt.Sprintf(`ยกเลิกได้เฉพาะงวดล่าสุด — มีข้อมูลงวด %s แล้ว (งวดก่อนหน้าให้ใช้วิธีแก้ไขตัวเลขแทน เพราะงวดถัดไปใช้เลขอ่านงวดนี้เป็น "ครั้งก่อน")`, later)))
		return
	}
	if bill != nil && bill.Verified && !CanEditDepartment(u, project.Department) {
		rdJSON(w, 200, rdFail("งวดนี้ตรวจแล้ว (ล็อก) — ยกเลิกได้เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกับโครงการ"))
		return
	}
	snap := store.BillSnapshot{SiteID: siteID, Period: period, Readings: []store.SnapReading{}}
	var ids []string
	for _, x := range readings {
		snap.Readings = append(snap.Readings, rdSnapReading(x, nos[x.MeterID]))
		ids = append(ids, x.ID)
	}
	if bill != nil {
		snap.Bill = map[string]any{"readDate": rdISODate(bill.ReadDate), "issueDate": rdISODate(bill.IssueDate), "companyDocNo": bill.CompanyDocNo,
			"companyKwh": rdStrP(bill.CompanyKwh), "companyAmount": rdStrP(bill.CompanyAmount), "anomalyConfirmed": bill.AnomalyConfirmed,
			"anomalyNote": bill.AnomalyNote, "note": bill.Note}
	}
	if err := s.St.CancelBill(siteID, period, ids); err != nil {
		rdJSON(w, 200, rdFail("ยกเลิกไม่สำเร็จ: "+err.Error()))
		return
	}
	s.St.Audit(u, "bill", siteID+":"+period, "cancel", fmt.Sprintf("ยกเลิกบิล %s งวด %s — เหตุผล: %s", site.Name, period, reason), snap, nil)
	msg := fmt.Sprintf(`ยกเลิกบิลงวดนี้แล้ว (%d มิเตอร์) — กู้คืนได้ด้วยปุ่ม "กู้คืนบิลที่ยกเลิก"`, len(readings))
	s.SetFlash(w, "ok", msg)
	rdJSON(w, 200, rdResp{"ok": true, "message": msg})
}

func (s *Server) readingsRestore(w http.ResponseWriter, r *http.Request, u *store.User) {
	auditID := r.PostFormValue("auditId")
	log, err := s.St.AuditByID(auditID)
	if err != nil || log.Entity != "bill" || log.Action != "cancel" || log.OldValue == "" {
		rdJSON(w, 200, rdFail("ไม่พบรายการยกเลิกบิล"))
		return
	}
	var snap store.BillSnapshot
	if err := json.Unmarshal([]byte(log.OldValue), &snap); err != nil {
		rdJSON(w, 200, rdFail("ข้อมูลสำเนาบิลไม่ถูกต้อง"))
		return
	}
	still, _ := s.St.LastCancelEvent(snap.SiteID, snap.Period)
	if still == nil || still.ID != auditID || still.Action != "cancel" || still.Old == "" {
		rdJSON(w, 200, rdFail("รายการนี้ถูกกู้คืนไปแล้ว หรือมีการยกเลิกครั้งใหม่กว่า"))
		return
	}
	site, err := s.St.GetSite(snap.SiteID)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบสถานที่"))
		return
	}
	nos, _ := s.St.MeterNosOfSite(snap.SiteID)
	existing := s.St.CountReadingsOfSitePeriod(snap.SiteID, snap.Period)
	bill, _ := s.St.BillOf(snap.SiteID, snap.Period)
	if existing > 0 || bill != nil {
		rdJSON(w, 200, rdFail("งวดนี้มีข้อมูลใหม่แล้ว — กู้คืนทับไม่ได้ (ยกเลิกข้อมูลใหม่ก่อน หรือแก้ไขตัวเลขแทน)"))
		return
	}
	var missing []string
	for _, rd := range snap.Readings {
		id, _ := rd["meterId"].(string)
		if _, ok := nos[id]; !ok {
			no, _ := rd["meterNo"].(string)
			missing = append(missing, no)
		}
	}
	if len(missing) > 0 {
		rdJSON(w, 200, rdFail(fmt.Sprintf("ไม่พบมิเตอร์ %s ในสถานที่นี้แล้ว", strings.Join(missing, ", "))))
		return
	}
	if err := s.St.RestoreBill(snap, u.Username); err != nil {
		rdJSON(w, 200, rdFail("กู้คืนไม่สำเร็จ: "+err.Error()))
		return
	}
	s.St.Audit(u, "bill", snap.SiteID+":"+snap.Period, "restore", fmt.Sprintf("กู้คืนบิลที่ยกเลิก %s งวด %s", site.Name, snap.Period), nil, snap)
	msg := fmt.Sprintf(`กู้คืนบิลงวด %s แล้ว (%d มิเตอร์) — สถานะ "ตรวจแล้ว" ต้องกดใหม่`, snap.Period, len(snap.Readings))
	s.SetFlash(w, "ok", msg)
	rdJSON(w, 200, rdResp{"ok": true, "message": msg})
}

// ---------------------------------------------------------------- หัวตารางเอกสาร (แก้เฉพาะงวด)

func (s *Server) readingsHeader(w http.ResponseWriter, r *http.Request, u *store.User) {
	siteID, period, key := r.PostFormValue("siteId"), r.PostFormValue("period"), r.PostFormValue("key")
	if !calc.IsValidPeriod(period) {
		rdJSON(w, 200, rdFail("งวดไม่ถูกต้อง"))
		return
	}
	var field *calc.HeaderField
	for i := range calc.HeaderFields {
		if calc.HeaderFields[i].Key == key {
			field = &calc.HeaderFields[i]
		}
	}
	if field == nil {
		rdJSON(w, 200, rdFail("ช่องไม่ถูกต้อง"))
		return
	}
	env, err := s.rdLoad(u, siteID, period)
	if err != nil {
		rdJSON(w, 200, rdFail("ไม่พบสถานที่"))
		return
	}
	ctx, ev := env.Ctx, env.Ev
	if ev.Bill != nil && ev.Bill.Verified && !CanEditDepartment(u, ctx.Project.Department) {
		rdJSON(w, 200, rdFail("งวดนี้ตรวจแล้ว (ล็อก) — ต้องเป็นแอดมินหรือผู้ใช้แผนกเดียวกับโครงการจึงแก้ไขได้"))
		return
	}
	v := ""
	if r.PostFormValue("clear") != "1" {
		v = rdTruncRunes(strings.TrimSpace(r.PostFormValue("value")), 500)
	}
	next := map[string]string{}
	for k, x := range env.Header.Overrides {
		next[k] = x
	}
	if v == "" || v == env.Header.Auto[key] {
		delete(next, key)
	} else {
		next[key] = v
	}
	rd := ev.ReadDate
	if err := s.St.SaveHeaderOverrides(siteID, period, u.Username, next, &rd); err != nil {
		rdJSON(w, 200, rdFail("บันทึกไม่สำเร็จ: "+err.Error()))
		return
	}
	var oldV any
	if x, ok := env.Header.Overrides[key]; ok {
		oldV = x
	}
	var newV any = "(อัตโนมัติ)"
	if x, ok := next[key]; ok {
		newV = x
	}
	s.St.Audit(u, "bill", siteID+":"+period, "update", fmt.Sprintf(`หัวตาราง "%s" %s งวด %s`, field.Label, ctx.Site.Name, period), oldV, newV)
	msg := fmt.Sprintf(`"%s" กลับเป็นค่าอัตโนมัติ`, field.Label)
	_, has := next[key]
	value := env.Header.Auto[key]
	if has {
		msg = fmt.Sprintf(`แก้ "%s" เฉพาะงวดนี้แล้ว`, field.Label)
		value = next[key]
	}
	rdJSON(w, 200, rdResp{"ok": true, "message": msg, "key": key, "value": value, "override": has, "auto": env.Header.Auto[key], "count": len(next)})
}
