package web

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

// ---------------------------------------------------------------- ตัวอ่านฟอร์มที่ใช้ร่วมกัน (พอร์ตจาก projects/actions.ts)

var pjZeroMin = pjF64(0)

// pjParseTerm ส่วนแบ่ง กฟภ./บริษัท
func pjParseTerm(f *Form) *store.TermEdit {
	pea := f.Dec("peaSharePct", "ส่วนแบ่ง กฟภ. %", DecOpts{Required: true, Min: pjZeroMin})
	co := f.Dec("companySharePct", "ส่วนแบ่งบริษัท %", DecOpts{Min: pjZeroMin})
	if pea != nil && co == nil {
		x := calc.DI(100).Sub(*pea)
		co = &x
	}
	if pea != nil && co != nil {
		if sum := pea.Add(*co); !sum.Equal(calc.DI(100)) {
			f.Err("ส่วนแบ่งรวมต้อง = 100%% (ตอนนี้ %s%%)", sum.String())
		} else if pea.GreaterThan(calc.DI(100)) {
			f.Err("ส่วนแบ่ง กฟภ. ต้องไม่เกิน 100%%")
		}
	}
	if pea == nil || co == nil {
		return nil
	}
	return &store.TermEdit{Pea: *pea, Company: *co, Note: f.Str("note")}
}

// pjParseRate เรทฐาน (บังคับ) + เรทจ่ายจริง หรือ % ส่วนลดตามสัญญา
func pjParseRate(f *Form) *store.RateEdit {
	o := DecOpts{Required: true, Min: pjZeroMin, DP: 4}
	bOn := f.Dec("baseOn", "เรทฐาน On-peak", o)
	bOff := f.Dec("baseOff", "เรทฐาน Off-peak", o)
	bHol := f.Dec("baseHol", "เรทฐาน Holiday", o)
	var paid *calc.Tou
	if f.Str("mode") == "discount" {
		do := DecOpts{Required: true, Min: pjZeroMin}
		dOn := f.Dec("discOn", "ส่วนลด On %", do)
		dOff := f.Dec("discOff", "ส่วนลด Off %", do)
		dHol := f.Dec("discHol", "ส่วนลด Holiday %", do)
		if bOn != nil && bOff != nil && bHol != nil && dOn != nil && dOff != nil && dHol != nil {
			p := calc.PaidFromDiscount(calc.Tou{On: *bOn, Off: *bOff, Hol: *bHol}, calc.Tou{On: *dOn, Off: *dOff, Hol: *dHol})
			paid = &p
		}
	} else {
		on := f.Dec("paidOn", "เรทจ่ายจริง On-peak", o)
		off := f.Dec("paidOff", "เรทจ่ายจริง Off-peak", o)
		hol := f.Dec("paidHol", "เรทจ่ายจริง Holiday", o)
		if on != nil && off != nil && hol != nil {
			paid = &calc.Tou{On: *on, Off: *off, Hol: *hol}
		}
	}
	if bOn == nil || bOff == nil || bHol == nil || paid == nil {
		return nil
	}
	note := f.Str("rateNote")
	if note == "" && f.Str("discountPct") != "" {
		note = "ส่วนลดตามสัญญา " + f.Str("discountPct") + "%"
	}
	return &store.RateEdit{Base: calc.Tou{On: *bOn, Off: *bOff, Hol: *bHol}, Paid: *paid, Note: note}
}

// pjParseSite old != nil = แก้ไข (ช่องที่ไม่ส่งมาคงค่าเดิม)
func pjParseSite(f *Form, projectID string, old *store.Site) store.SiteEdit {
	ss := f.Date("serviceStart", "วันที่เริ่มให้บริการ")
	if ss == nil && f.OK() {
		f.Err("ต้องระบุวันที่เริ่มให้บริการ")
	}
	firstPeriod := f.Str("firstPeriod")
	if firstPeriod == "" && ss != nil {
		firstPeriod = calc.DefaultFirstPeriod(*ss)
	}
	if ss != nil && !calc.IsValidPeriod(firstPeriod) {
		f.Err("เดือนของงวดที่ 1 ต้องเป็นรูปแบบ YYYY-MM")
	}
	readDef := 1
	if ss != nil {
		readDef = ss.Day()
	}
	readDay := f.Int("readDay", "วันที่อ่านหน่วย", readDef)
	if readDay < 1 || readDay > 31 {
		f.Err("วันที่อ่านหน่วยตามปกติต้องอยู่ระหว่าง 1-31")
	}
	deg := calc.Zero
	if old != nil && !f.Has("degradationPct") {
		deg = old.DegradationPct
	} else if d := f.Dec("degradationPct", "อัตราเสื่อม", DecOpts{Min: pjZeroMin}); d != nil {
		deg = *d
	}
	si := store.SiteEdit{
		ProjectID: projectID, Code: f.Str("siteCode"), Name: f.Str("siteName"), PeaRegion: f.Str("peaRegion"),
		Kwp:        f.Dec("kwp", "ขนาดติดตั้งตามสัญญา kWp", DecOpts{Min: pjZeroMin}),
		KwpActual:  f.Dec("kwpActual", "ขนาดติดตั้งจริง kWp", DecOpts{Min: pjZeroMin}),
		TariffType: f.Str("tariffType"), FirstPeriod: firstPeriod, ReadDay: readDay, DegradationPct: deg,
		SortOrder: f.Int("sortOrder", "ลำดับแสดง", 100), Active: pjActive(f), Notes: f.Str("siteNotes"),
		DocAggregate: pjChecked(f, "docAggregate"),
	}
	if ss != nil {
		si.ServiceStart = *ss
	}
	if si.Name == "" {
		f.Err("ต้องกรอกชื่อสถานที่")
	}
	return si
}

// pjParseMeters เครื่องวัด: ฟิลด์ meterNo[] / meterName[] (มิเตอร์ใหม่ ค่าเริ่มต้น = 0)
func (s *Server) pjParseMeters(f *Form) []store.NewMeter {
	nos, names := f.R.Form["meterNo"], f.R.Form["meterName"]
	var list []store.NewMeter
	seen := map[string]bool{}
	for i, raw := range nos {
		no := strings.ToUpper(strings.TrimSpace(raw))
		if no == "" {
			continue
		}
		if seen[no] {
			f.Err("หมายเลขเครื่องวัด %s กรอกซ้ำ", no)
			continue
		}
		seen[no] = true
		name := ""
		if i < len(names) {
			name = strings.TrimSpace(names[i])
		}
		list = append(list, store.NewMeter{MeterNo: no, Name: name})
	}
	if len(list) == 0 {
		f.Err("ต้องเพิ่มเครื่องวัดอย่างน้อย 1 เครื่อง")
		return list
	}
	var nums []string
	for _, m := range list {
		nums = append(nums, m.MeterNo)
	}
	if dup, err := s.St.MetersExisting(nums, ""); err == nil && len(dup) > 0 {
		f.Err("หมายเลขเครื่องวัดมีอยู่แล้วในระบบ: %s", strings.Join(dup, ", "))
	}
	return list
}

// pjParseForecast ตารางประเมินรายปี: fy_kwh_N, fy_savings_N, fy_fee_N, fy_agency_N
// baht (ที่ใช้เทียบ) = คอลัมน์ตาม basis ของโครงการ
func pjParseForecast(f *Form, lifeYears int, requireAll bool, basis string) []store.ForecastYearRow {
	useFee := basis != "savings"
	usedLabel := "ค่าผลประหยัด/ปี"
	if useFee {
		usedLabel = "ค่าจัดการพลังงาน/ปี"
	}
	var rows []store.ForecastYearRow
	var missing []string
	for n := 1; n <= lifeYears; n++ {
		kwh := f.Dec(fmt.Sprintf("fy_kwh_%d", n), fmt.Sprintf("ปีที่ %d หน่วย/ปี", n), DecOpts{Min: pjZeroMin, DP: 4})
		savings := f.Dec(fmt.Sprintf("fy_savings_%d", n), fmt.Sprintf("ปีที่ %d ค่าผลประหยัด", n), DecOpts{Min: pjZeroMin, DP: 2})
		fee := f.Dec(fmt.Sprintf("fy_fee_%d", n), fmt.Sprintf("ปีที่ %d ค่าจัดการพลังงาน", n), DecOpts{Min: pjZeroMin, DP: 2})
		agency := f.Dec(fmt.Sprintf("fy_agency_%d", n), fmt.Sprintf("ปีที่ %d ผลประหยัดหน่วยงาน", n), DecOpts{Min: pjZeroMin, DP: 2})
		used := fee
		if !useFee {
			used = savings
		}
		if kwh == nil && used == nil {
			missing = append(missing, strconv.Itoa(n))
			continue
		}
		if kwh == nil || used == nil {
			f.Err("ปีที่ %d: ต้องกรอกทั้งหน่วย/ปี และ%s", n, usedLabel)
			continue
		}
		rows = append(rows, store.ForecastYearRow{YearNo: n, Kwh: *kwh, Baht: *used, Savings: savings, Fee: fee, Agency: agency})
	}
	if requireAll && len(missing) > 0 {
		f.Err("ตารางประเมินค่าจัดการพลังงานต้องครบ %d ปี (ยังขาดปีที่ %s)", lifeYears, strings.Join(missing, ", "))
	}
	return rows
}

func pjParseProjectInfo(f *Form) store.ProjectEdit {
	life := f.Int("lifeYears", "อายุสัญญา (ปี)", 0)
	lifeMonths := f.Int("lifeMonths", "อายุสัญญา (เดือน)", 0)
	if life < 0 || life > 50 || lifeMonths < 0 || lifeMonths > 11 || life*12+lifeMonths < 1 {
		f.Err("อายุสัญญาต้องกรอกปี (0-50) และเดือน (0-11) อย่างน้อย 1 เดือน")
	}
	pt := "nationwide"
	if f.Str("projectType") == "single" {
		pt = "single"
	}
	d := store.ProjectEdit{
		Name: f.Str("name"), FullName: f.Str("fullName"), ContractNo: f.Str("contractNo"), CustomerContractNo: f.Str("customerContractNo"),
		Company: f.Str("company"), Customer: f.Str("customer"), Inspector: f.Str("inspector"), Department: f.Str("department"),
		ProjectType: pt, ForecastBasis: "fee", CompanyShareMethod: "remainder", // ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ.
		LifeYears: life, LifeMonths: lifeMonths, TariffType: pjOrS(f.Str("tariffType"), "3.2.2"), Active: pjActive(f), Notes: f.Str("notes"),
	}
	if pt == "nationwide" {
		d.PeaNexusPhase = f.Str("peaNexusPhase")
	}
	if f.Str("forecastBasis") == "savings" {
		d.ForecastBasis = "savings"
	}
	if f.Has("reportSettings") {
		d.SetReport = true
		show := map[string]bool{}
		for _, v := range f.R.Form["showPage"] {
			show[v] = true
		}
		d.HiddenReportPages = []int{}
		for _, pg := range calc.ReportPages {
			if !show[strconv.Itoa(pg.N)] {
				d.HiddenReportPages = append(d.HiddenReportPages, pg.N)
			}
		}
		d.MeterLayout = "per_meter"
		if f.Str("meterLayout") == "combined" {
			d.MeterLayout = "combined"
		}
		d.StatsBaht = "rate"
		if f.Str("statsBaht") == "amount" {
			d.StatsBaht = "amount"
		}
		if len(d.HiddenReportPages) == len(calc.ReportPages) {
			f.Err("ต้องแสดงใบสรุปอย่างน้อย 1 หน้า")
		}
	}
	if d.Name == "" {
		f.Err("ต้องกรอกชื่อโครงการ")
	}
	if d.Company == "" {
		f.Err("ต้องกรอกบริษัทผู้ให้บริการ")
	}
	return d
}

func pjNewProjectCode() string {
	return "PRJ-" + strings.ToUpper(strconv.FormatInt(time.Now().UnixMilli(), 36))
}

func pjSameDec(a, b *calc.Dec) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Equal(*b)
}

func (s *Server) pjCheckProject(u *store.User, projectID string) error {
	if _, err := s.St.GetProject(projectID); err != nil {
		return err
	}
	return s.RequireProjectEditor(u, projectID)
}

// pjSiteInProject ตรวจว่าสถานที่อยู่ในโครงการตาม URL และผู้ใช้แก้ได้
func (s *Server) pjSiteInProject(u *store.User, projectID, siteID string) (*store.Site, error) {
	site, err := s.St.GetSite(siteID)
	if err != nil {
		return nil, err
	}
	if site.ProjectID != projectID {
		return nil, store.ErrNotFound
	}
	if err := s.RequireProjectEditor(u, projectID); err != nil {
		return nil, err
	}
	return site, nil
}

// ---------------------------------------------------------------- สร้างโครงการ / เพิ่มสถานที่

// projectCreate: existingProjectId มีค่า → เพิ่มสถานที่ในโครงการ Nationwide เดิม; ไม่มี → สร้างโครงการใหม่พร้อมสถานที่แรก
func (s *Server) projectCreate(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	f := NewForm(r)
	existingID := f.Str("existingProjectId")
	if existingID != "" {
		if err := s.pjCheckProject(u, existingID); err != nil {
			return pjFail(err)
		}
	}
	serviceStart := f.Date("serviceStart", "วันเริ่มให้บริการ")
	if serviceStart == nil && f.OK() {
		f.Err("ต้องระบุวันเริ่มให้บริการ")
	}
	var existing *store.Project
	if existingID != "" {
		p, err := s.St.GetProject(existingID)
		if err != nil {
			f.Err("ไม่พบโครงการที่เลือก")
		} else {
			existing = p
		}
	}
	var info *store.ProjectEdit
	if existing == nil {
		i := pjParseProjectInfo(f)
		info = &i
		if u.Role != store.RoleAdmin {
			// ผู้ใช้ทั่วไป: โครงการใหม่เป็นของแผนกตัวเองเสมอ (ไม่งั้นสร้างแล้วแก้ไขเองไม่ได้)
			dept := strings.TrimSpace(u.Department)
			if dept == "" {
				f.Err("บัญชีนี้ยังไม่มีแผนก — ให้แอดมินกำหนดแผนกก่อนสร้างโครงการ")
			}
			info.Department = dept
		}
	}
	life, basis := 20, "fee"
	if existing != nil {
		life, basis = existing.YearCount(), existing.ForecastBasis
	} else if info != nil {
		life, basis = ContractYears(info.LifeYears, info.LifeMonths), info.ForecastBasis
		if life < 1 {
			life = 20
		}
	}
	var term *store.TermEdit
	if existing == nil {
		term = pjParseTerm(f)
	}
	wantRate := existing == nil || f.Str("siteRate") == "1"
	var rate *store.RateEdit
	if wantRate {
		rate = pjParseRate(f)
	}
	siteName := f.Str("siteName")
	if siteName == "" && info != nil && info.ProjectType == "single" {
		siteName = info.Name
	}
	var site *store.SiteEdit
	if serviceStart != nil {
		site = &store.SiteEdit{
			Code: f.Str("siteCode"), Name: siteName, PeaRegion: f.Str("peaRegion"),
			Kwp:        f.Dec("kwp", "ขนาดติดตั้งตามสัญญา kWp", DecOpts{Min: pjZeroMin}),
			KwpActual:  f.Dec("kwpActual", "ขนาดติดตั้งจริง kWp", DecOpts{Min: pjZeroMin}),
			TariffType: f.Str("tariffType"), ServiceStart: *serviceStart, FirstPeriod: calc.DefaultFirstPeriod(*serviceStart),
			ReadDay: serviceStart.Day(), DegradationPct: calc.Zero, SortOrder: 100, Active: true, Notes: f.Str("siteNotes"),
		}
	}
	if siteName == "" {
		f.Err("ต้องกรอกชื่อสถานที่")
	}
	meters := s.pjParseMeters(f)
	fc := pjParseForecast(f, life, true, basis)
	if !f.OK() || site == nil || (existing == nil && (term == nil || rate == nil)) || (wantRate && rate == nil) {
		if f.OK() {
			return pjErr("กรอกข้อมูลไม่ครบ")
		}
		return pjFormErr(f)
	}

	if existing != nil {
		sid, err := s.St.AddSite(existing.ID, *site, true, meters, fc, rate)
		if err != nil {
			return pjFail(err)
		}
		s.St.Audit(u, "site", sid, "create", fmt.Sprintf("เพิ่มสถานที่ %s ในโครงการ %s", site.Name, existing.Name), nil,
			map[string]any{"site": site, "meters": meters, "siteRate": rate, "forecastYears": len(fc)})
		return pjGo(fmt.Sprintf("/projects/%s/sites/%s", existing.ID, sid), "เพิ่มสถานที่แล้ว")
	}
	pid, _, err := s.St.CreateProject(pjNewProjectCode(), *info, *serviceStart, *term, *rate, *site, meters, fc)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "project", pid, "create", fmt.Sprintf("สร้างโครงการ %s (%s)", info.Name, info.ProjectType), nil,
		map[string]any{"info": info, "term": term, "rate": rate, "site": site, "meters": meters, "forecastYears": len(fc)})
	return pjGo("/projects/"+pid, "สร้างโครงการแล้ว")
}

// ---------------------------------------------------------------- แก้โครงการ

func (s *Server) projectSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	id := r.PathValue("id")
	if err := s.pjCheckProject(u, id); err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	info := pjParseProjectInfo(f)
	type siteRow struct {
		sid            string
		region         string
		kwp, kwpActual *calc.Dec
	}
	var sites []siteRow
	for _, sid := range f.R.Form["siteIds"] {
		sites = append(sites, siteRow{sid, f.Str("peaRegion_" + sid),
			f.Dec("kwp_"+sid, "ขนาดติดตั้งตามสัญญา kWp", DecOpts{Min: pjZeroMin}),
			f.Dec("kwpActual_"+sid, "ขนาดติดตั้งจริง kWp", DecOpts{Min: pjZeroMin})})
	}
	if !f.OK() {
		return pjFormErr(f)
	}
	old, err := s.St.GetProject(id)
	if err != nil {
		return pjFail(err)
	}
	// เปลี่ยนแผนกเจ้าของโครงการได้เฉพาะแอดมิน (กันผู้ใช้โอนโครงการออกจากแผนกตัวเอง)
	note, err := s.St.UpdateProject(id, info, u.Role != store.RoleAdmin)
	if err != nil {
		return pjFail(err)
	}
	for _, r := range sites {
		site, err := s.St.GetSite(r.sid)
		if err != nil || site.ProjectID != id {
			continue
		}
		if site.PeaRegion == r.region && pjSameDec(site.Kwp, r.kwp) && pjSameDec(site.KwpActual, r.kwpActual) {
			continue
		}
		if err := s.St.UpdateSiteBasics(site.ID, r.region, r.kwp, r.kwpActual); err != nil {
			return pjFail(err)
		}
		s.St.Audit(u, "site", site.ID, "update", "เขต กฟภ./kWp "+site.Name,
			map[string]any{"peaRegion": site.PeaRegion, "kwp": site.Kwp, "kwpActual": site.KwpActual},
			map[string]any{"peaRegion": r.region, "kwp": r.kwp, "kwpActual": r.kwpActual})
	}
	oldInfo := map[string]any{"name": old.Name, "fullName": old.FullName, "contractNo": old.ContractNo, "customerContractNo": old.CustomerContractNo,
		"company": old.Company, "customer": old.Customer, "inspector": old.Inspector, "department": old.Department, "projectType": old.ProjectType,
		"peaNexusPhase": old.PeaNexusPhase, "forecastBasis": old.ForecastBasis, "lifeYears": old.LifeYears, "lifeMonths": old.LifeMonths, "tariffType": old.TariffType, "active": old.Active, "notes": old.Notes,
		"hiddenReportPages": old.HiddenReportPages, "meterLayout": old.MeterLayout, "statsBaht": old.StatsBaht}
	s.St.Audit(u, "project", id, "update", "แก้ไขโครงการ "+info.Name+note, oldInfo, info)
	return pjOK("บันทึกโครงการแล้ว" + note)
}

func (s *Server) termSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid := r.PathValue("id")
	if err := s.pjCheckProject(u, pid); err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	term := pjParseTerm(f)
	if !f.OK() || term == nil {
		return pjFormErr(f)
	}
	if id := f.Str("id"); id != "" {
		old, err := s.St.LoadTermRow(id)
		if err != nil || old.ProjectID != pid {
			return pjErr("ไม่พบส่วนแบ่งนี้")
		}
		if err := s.St.UpdateTerm(id, *term); err != nil {
			return pjFail(err)
		}
		s.St.Audit(u, "project_term", id, "update", fmt.Sprintf("แก้ส่วนแบ่ง กฟภ. %s%% / บริษัท %s%%", term.Pea, term.Company), old, term)
		return pjOK("บันทึกส่วนแบ่งแล้ว")
	}
	if s.St.CountTerms(pid) > 0 {
		return pjErr("โครงการนี้มีส่วนแบ่งแล้ว — ให้แก้ไขชุดเดิม")
	}
	first, ok := s.St.FirstServiceStart(pid)
	if !ok {
		return pjErr("ยังไม่มีสถานที่ — ไม่รู้วันเริ่มให้บริการ")
	}
	id, err := s.St.InsertTerm(pid, first, *term)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "project_term", id, "create", fmt.Sprintf("ส่วนแบ่ง กฟภ. %s%% / บริษัท %s%%", term.Pea, term.Company), nil, term)
	return pjOK("บันทึกส่วนแบ่งแล้ว")
}

// rateAdd เพิ่มเรท (เรทฐาน + เรทจ่ายจริง) ตามวันที่มีผล — ทั้งโครงการ หรือเฉพาะสถานที่
func (s *Server) rateAdd(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid := r.PathValue("id")
	if err := s.pjCheckProject(u, pid); err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	var siteID *string
	if sid := f.Str("siteId"); sid != "" {
		site, err := s.St.GetSite(sid)
		if err != nil || site.ProjectID != pid {
			return pjErr("ไม่พบสถานที่ในโครงการนี้")
		}
		siteID = &sid
	}
	from := f.Date("effectiveFrom", "วันที่มีผล")
	if from == nil && f.OK() {
		f.Err("ต้องระบุวันที่มีผล")
	}
	rate := pjParseRate(f)
	if !f.OK() || rate == nil || from == nil {
		return pjFormErr(f)
	}
	id, err := s.St.AddRate(pid, siteID, *from, *rate)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "project_rate", id, "create", fmt.Sprintf("เรทฐาน %s/%s/%s จ่ายจริง %s/%s/%s มีผล %s", rate.Base.On, rate.Base.Off, rate.Base.Hol,
		rate.Paid.On, rate.Paid.Off, rate.Paid.Hol, calc.Ymd(*from)), nil, rate)
	return pjOK(fmt.Sprintf("บันทึกเรทแล้ว (จ่ายจริง On %s / Off %s / Hol %s)", rate.Paid.On, rate.Paid.Off, rate.Paid.Hol))
}

// rateUpdate แก้เรทที่มีอยู่
func (s *Server) rateUpdate(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, rid := r.PathValue("id"), r.PathValue("rid")
	if err := s.pjCheckProject(u, pid); err != nil {
		return pjFail(err)
	}
	old, err := s.St.LoadRateRow(rid)
	if err != nil || old.ProjectID != pid {
		return pjErr("ไม่พบเรทนี้")
	}
	f := NewForm(r)
	rate := pjParseRate(f)
	if !f.OK() || rate == nil {
		return pjFormErr(f)
	}
	if err := s.St.UpdateRate(rid, *rate); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "project_rate", rid, "update", fmt.Sprintf("แก้เรท ฐาน %s/%s/%s หักส่วนลด %s/%s/%s", rate.Base.On, rate.Base.Off, rate.Base.Hol,
		rate.Paid.On, rate.Paid.Off, rate.Paid.Hol), old, rate)
	return pjOK(fmt.Sprintf("บันทึกเรทแล้ว (หักส่วนลด On %s / Off %s / Hol %s)", rate.Paid.On, rate.Paid.Off, rate.Paid.Hol))
}

func (s *Server) rateDelete(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, rid := r.PathValue("id"), r.PathValue("rid")
	if err := s.pjCheckProject(u, pid); err != nil {
		return pjFail(err)
	}
	row, err := s.St.LoadRateRow(rid)
	if err != nil || row.ProjectID != pid {
		return pjErr("ไม่พบเรทนี้")
	}
	if row.SiteID == nil && s.St.CountProjectWideRates(pid, rid) == 0 {
		return pjErr("ต้องมีเรททั้งโครงการอย่างน้อย 1 รายการ — เพิ่มเรทใหม่ก่อนลบ")
	}
	if err := s.St.DeleteRate(rid); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "project_rate", rid, "delete", "ลบเรท "+pid, row, nil)
	return pjOK("ลบแล้ว")
}

// ---------------------------------------------------------------- สถานที่ / มิเตอร์

func (s *Server) siteSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, sid := r.PathValue("id"), r.PathValue("siteId")
	if err := s.pjCheckProject(u, pid); err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	if sid != "new" {
		old, err := s.pjSiteInProject(u, pid, sid)
		if err != nil {
			return pjFail(err)
		}
		data := pjParseSite(f, pid, old)
		if !f.OK() {
			return pjFormErr(f)
		}
		if err := s.St.UpdateSite(sid, data); err != nil {
			return pjFail(err)
		}
		s.St.Audit(u, "site", sid, "update", "แก้ไขสถานที่ "+data.Name, old, data)
		return pjOK("บันทึกสถานที่แล้ว")
	}
	// สถานที่ใหม่: ต้องมีมิเตอร์ และตารางประเมินค่าจัดการพลังงานครบอายุสัญญา
	project, err := s.St.GetProject(pid)
	if err != nil {
		return pjFail(err)
	}
	data := pjParseSite(f, pid, nil)
	meters := s.pjParseMeters(f)
	fc := pjParseForecast(f, project.YearCount(), true, project.ForecastBasis)
	if !f.OK() {
		return pjFormErr(f)
	}
	id, err := s.St.AddSite(pid, data, false, meters, fc, nil)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "site", id, "create", "เพิ่มสถานที่ "+data.Name, nil, map[string]any{"site": data, "meters": meters, "forecastYears": len(fc)})
	return pjGo(fmt.Sprintf("/projects/%s/sites/%s", pid, id), "เพิ่มสถานที่แล้ว")
}

func (s *Server) meterSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, sid := r.PathValue("id"), r.PathValue("siteId")
	if _, err := s.pjSiteInProject(u, pid, sid); err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	id := f.Str("id")
	installed := f.Date("installedAt", "วันติดตั้ง")
	if installed == nil && f.OK() {
		f.Err("ต้องระบุวันติดตั้ง")
	}
	removed := f.Date("removedAt", "วันเลิกใช้")
	init := [3]*calc.Dec{
		f.Dec("initOnPeak", "ค่าเริ่มต้น A", DecOpts{Min: pjZeroMin}),
		f.Dec("initOffPeak", "ค่าเริ่มต้น B", DecOpts{Min: pjZeroMin}),
		f.Dec("initHoliday", "ค่าเริ่มต้น C", DecOpts{Min: pjZeroMin}),
	}
	some, none := false, false
	for _, v := range init {
		if v != nil {
			some = true
		} else {
			none = true
		}
	}
	if some && none {
		f.Err("ค่าเริ่มต้นต้องกรอกครบ 3 อัตรา (มิเตอร์ใหม่ใส่ 0)")
	}
	m := store.MeterEdit{SiteID: sid, MeterNo: strings.ToUpper(f.Str("meterNo")), Name: f.Str("meterName"), RemovedAt: removed,
		Init: store.TouN{On: init[0], Off: init[1], Hol: init[2]}, SortOrder: f.Int("sortOrder", "ลำดับ", 100), Notes: f.Str("notes")}
	if installed != nil {
		m.InstalledAt = *installed
	}
	if m.MeterNo == "" {
		f.Err("ต้องกรอกเลขมิเตอร์")
	}
	if removed != nil && installed != nil && removed.Before(*installed) {
		f.Err("วันเลิกใช้ต้องไม่ก่อนวันติดตั้ง")
	}
	if !f.OK() {
		return pjFormErr(f)
	}
	if dup, _ := s.St.MetersExisting([]string{m.MeterNo}, id); len(dup) > 0 {
		return pjErr(fmt.Sprintf("เลขมิเตอร์ %s มีอยู่แล้ว", m.MeterNo))
	}
	if id != "" {
		old, err := s.St.LoadMeterRow(id)
		if err != nil || old.SiteID != sid {
			return pjErr("ไม่พบมิเตอร์นี้")
		}
		if err := s.St.UpdateMeterRow(id, m); err != nil {
			return pjFail(err)
		}
		s.St.Audit(u, "meter", id, "update", "แก้ไขมิเตอร์ "+m.MeterNo, old, m)
		return pjOK("บันทึกมิเตอร์แล้ว")
	}
	nid, err := s.St.InsertMeterRow(m)
	if err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "meter", nid, "create", "เพิ่มมิเตอร์ "+m.MeterNo, nil, m)
	return pjOK("เพิ่มมิเตอร์ " + m.MeterNo + " แล้ว")
}

// ---------------------------------------------------------------- ประมาณการ

func (s *Server) forecastSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, sid := r.PathValue("id"), r.PathValue("siteId")
	site, err := s.pjSiteInProject(u, pid, sid)
	if err != nil {
		return pjFail(err)
	}
	project, err := s.St.GetProject(site.ProjectID)
	if err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	rows := pjParseForecast(f, project.YearCount(), false, project.ForecastBasis)
	if !f.OK() {
		return pjFormErr(f)
	}
	old, _ := s.St.LoadForecastYears(sid)
	if err := s.St.ReplaceForecastYears(sid, rows); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "forecast_year", sid, "update", fmt.Sprintf("แก้ตารางประเมินค่าจัดการพลังงาน (%d/%d ปี)", len(rows), project.YearCount()), old, rows)
	if len(rows) < project.YearCount() {
		return pjOK(fmt.Sprintf("บันทึกแล้ว %d/%d ปี — ยังไม่ครบอายุสัญญา", len(rows), project.YearCount()))
	}
	return pjOK(fmt.Sprintf("บันทึกตารางครบ %d ปีแล้ว", project.YearCount()))
}

func (s *Server) overrideSave(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, sid := r.PathValue("id"), r.PathValue("siteId")
	site, err := s.pjSiteInProject(u, pid, sid)
	if err != nil {
		return pjFail(err)
	}
	project, err := s.St.GetProject(site.ProjectID)
	if err != nil {
		return pjFail(err)
	}
	f := NewForm(r)
	months, merr := calc.ParseMonthRange(f.Str("months"), project.TotalMonths())
	if merr != nil {
		f.Err("%s", merr.Error())
	}
	kwh := f.Dec("kwh", "หน่วย/เดือน", DecOpts{Required: true, Min: pjZeroMin})
	baht := f.Dec("baht", "บาท/เดือน", DecOpts{Min: pjZeroMin, DP: 2})
	if len(months) == 0 && merr == nil {
		f.Err("ระบุงวดที่ เช่น 1-3")
	}
	if !f.OK() || kwh == nil {
		return pjFormErr(f)
	}
	if err := s.St.UpsertOverrides(sid, months, *kwh, baht, f.Str("note")); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "forecast_override", sid, "upsert", fmt.Sprintf("override ประมาณการงวด %s = %s kWh", f.Str("months"), kwh.String()), nil, nil)
	return pjOK(fmt.Sprintf("บันทึก %d งวด", len(months)))
}

func (s *Server) overrideDelete(w http.ResponseWriter, r *http.Request, u *store.User) pjResult {
	pid, sid, oid := r.PathValue("id"), r.PathValue("siteId"), r.PathValue("oid")
	if _, err := s.pjSiteInProject(u, pid, sid); err != nil {
		return pjFail(err)
	}
	row, err := s.St.LoadOverrideRow(oid)
	if err != nil || row.SiteID != sid {
		return pjErr("ไม่พบรายการนี้")
	}
	if err := s.St.DeleteOverride(oid); err != nil {
		return pjFail(err)
	}
	s.St.Audit(u, "forecast_override", sid, "delete", fmt.Sprintf("ลบ override งวดที่ %d", row.MonthNo), row, nil)
	return pjOK("ลบแล้ว")
}

// forecastFill เติมตารางประเมินด้วยสูตรเสื่อมสภาพ: ปีที่ N = ปีแรก × (1 − อัตราเสื่อม)^(N − 1)
// รับค่าปีที่ 1 (kwh, savings, fee, agency) + deg (%) + life → คืน JSON {rows:[{year,kwh,savings,fee,agency}]}
func (s *Server) forecastFill(w http.ResponseWriter, r *http.Request, u *store.User) {
	f := NewForm(r)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	enc := json.NewEncoder(w)
	deg := f.Dec("deg", "อัตราเสื่อม", DecOpts{Min: pjZeroMin})
	life := f.Int("life", "อายุสัญญา", 20)
	k := f.Dec("kwh", "หน่วย/ปี ปีที่ 1", DecOpts{Min: pjZeroMin})
	sv := f.Dec("savings", "ค่าผลประหยัด ปีที่ 1", DecOpts{Min: pjZeroMin})
	fe := f.Dec("fee", "ค่าจัดการ ปีที่ 1", DecOpts{Min: pjZeroMin})
	ag := f.Dec("agency", "ผลประหยัดหน่วยงาน ปีที่ 1", DecOpts{Min: pjZeroMin})
	if deg == nil {
		deg = &calc.Dec{}
	}
	if deg.GreaterThanOrEqual(calc.DI(100)) {
		f.Err("อัตราเสื่อมต้องน้อยกว่า 100%%")
	}
	if life != 20 && life != 25 {
		f.Err("อายุสัญญาต้องเป็น 20 หรือ 25 ปี")
	}
	if k == nil && sv == nil && fe == nil && ag == nil && f.OK() {
		f.Err("กรอกค่าปีที่ 1 ก่อน")
	}
	if !f.OK() {
		_ = enc.Encode(map[string]any{"ok": false, "errors": f.Errs})
		return
	}
	str := func(d *calc.Dec, dp int32) string {
		if d == nil {
			return ""
		}
		return d.StringFixed(dp)
	}
	zero := calc.Zero
	pick := func(v *calc.Dec) calc.Dec {
		if v == nil {
			return zero
		}
		return *v
	}
	kwhRows := calc.FillByDegradation(calc.YearPt{Kwh: pick(k), Baht: pick(fe)}, *deg, life)
	svRows := calc.FillByDegradation(calc.YearPt{Kwh: zero, Baht: pick(sv)}, *deg, life)
	agRows := calc.FillByDegradation(calc.YearPt{Kwh: zero, Baht: pick(ag)}, *deg, life)
	var out []map[string]any
	for i := range kwhRows {
		m := map[string]any{"year": kwhRows[i].YearNo, "kwh": "", "savings": "", "fee": "", "agency": ""}
		if k != nil {
			m["kwh"] = kwhRows[i].Kwh.StringFixed(4)
			m["kwh"] = pjTrimZeros(m["kwh"].(string))
		}
		if sv != nil {
			m["savings"] = str(&svRows[i].Baht, 2)
		}
		if fe != nil {
			m["fee"] = str(&kwhRows[i].Baht, 2)
		}
		if ag != nil {
			m["agency"] = str(&agRows[i].Baht, 2)
		}
		out = append(out, m)
	}
	_ = enc.Encode(map[string]any{"ok": true, "rows": out})
}

// pjTrimZeros ตัด 0 ท้ายทศนิยม (400800.0000 → 400800)
func pjTrimZeros(s string) string {
	if !strings.Contains(s, ".") {
		return s
	}
	s = strings.TrimRight(s, "0")
	return strings.TrimSuffix(s, ".")
}
