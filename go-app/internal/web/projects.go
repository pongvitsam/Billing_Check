package web

import (
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		m := s.mux
		m.HandleFunc("GET /projects", s.Auth(s.projectsList))
		m.HandleFunc("GET /projects/new", s.Writer(s.projectNewPage))
		m.HandleFunc("POST /projects/new", s.pjWriter(s.projectCreate))
		m.HandleFunc("GET /projects/{id}", s.Auth(s.projectPage))
		m.HandleFunc("POST /projects/{id}", s.pjWriter(s.projectSave))
		m.HandleFunc("POST /projects/{id}/term", s.pjWriter(s.termSave))
		m.HandleFunc("POST /projects/{id}/rates", s.pjWriter(s.rateAdd))
		m.HandleFunc("POST /projects/{id}/rates/{rid}", s.pjWriter(s.rateUpdate))
		m.HandleFunc("POST /projects/{id}/rates/{rid}/delete", s.pjWriter(s.rateDelete))
		m.HandleFunc("GET /projects/{id}/sites/{siteId}", s.Auth(s.sitePage))
		m.HandleFunc("POST /projects/{id}/sites/{siteId}", s.pjWriter(s.siteSave))
		m.HandleFunc("POST /projects/{id}/sites/{siteId}/meters", s.pjWriter(s.meterSave))
		m.HandleFunc("POST /projects/{id}/sites/{siteId}/forecast", s.pjWriter(s.forecastSave))
		m.HandleFunc("POST /projects/{id}/sites/{siteId}/overrides", s.pjWriter(s.overrideSave))
		m.HandleFunc("POST /projects/{id}/sites/{siteId}/overrides/{oid}/delete", s.pjWriter(s.overrideDelete))
		m.HandleFunc("POST /forecast/fill", s.Writer(s.forecastFill))
	})
}

// ---------------------------------------------------------------- รายการโครงการ

func (s *Server) projectsList(w http.ResponseWriter, r *http.Request, u *store.User) {
	rows, err := s.St.ListProjectListRows()
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	s.Render(w, r, u, "projects", "โครงการ / สถานที่ / มิเตอร์", "/projects", map[string]any{"Rows": rows})
}

// ---------------------------------------------------------------- ข้อมูลฟอร์มโครงการ (ใช้ทั้งสร้างใหม่/แก้ไข)

type pjPageOpt struct {
	N       int
	Label   string
	Checked bool
}

// pjInfo ค่าในช่องข้อมูลโครงการ
type pjInfo struct {
	Name, FullName, ContractNo, CustomerContractNo, Company, Customer, Inspector, Department string
	PeaNexusPhase, Notes, ProjectType, ForecastBasis, MeterLayout, StatsBaht                 string
	LifeYears, LifeMonths                                                                    int
	TariffType                                                                               string
	Active                                                                                   bool
	Pages                                                                                    []pjPageOpt
}

func pjInfoOf(p *store.Project) pjInfo {
	in := pjInfo{ProjectType: "nationwide", ForecastBasis: "fee", MeterLayout: "per_meter", StatsBaht: "rate", LifeYears: 20, TariffType: "3.2.2", Active: true}
	hidden := map[int]bool{}
	if p != nil {
		in = pjInfo{Name: p.Name, FullName: p.FullName, ContractNo: p.ContractNo, CustomerContractNo: p.CustomerContractNo, Company: p.Company,
			Customer: p.Customer, Inspector: p.Inspector, Department: p.Department, PeaNexusPhase: p.PeaNexusPhase, Notes: p.Notes,
			ProjectType: p.ProjectType, ForecastBasis: p.ForecastBasis, MeterLayout: p.MeterLayout, StatsBaht: p.StatsBaht, LifeYears: p.LifeYears, LifeMonths: p.LifeMonths, TariffType: pjOrS(p.TariffType, "3.2.2"), Active: p.Active}
		for _, h := range p.HiddenReportPages {
			hidden[h] = true
		}
	}
	if in.ForecastBasis != "savings" {
		in.ForecastBasis = "fee"
	}
	if in.MeterLayout != "combined" {
		in.MeterLayout = "per_meter"
	}
	if in.StatsBaht != "amount" {
		in.StatsBaht = "rate"
	}
	for _, pg := range calc.ReportPages {
		in.Pages = append(in.Pages, pjPageOpt{pg.N, pg.Label, !hidden[pg.N]})
	}
	return in
}

type pjExisting struct {
	ID                 string `json:"id"`
	Name               string `json:"name"`
	FullName           string `json:"fullName"`
	Company            string `json:"company"`
	Customer           string `json:"customer"`
	ContractNo         string `json:"contractNo"`
	CustomerContractNo string `json:"customerContractNo"`
	Phase              string `json:"phase"`
	LifeYears          int    `json:"lifeYears"`
	LifeMonths         int    `json:"lifeMonths"`
	ForecastBasis      string `json:"forecastBasis"`
	Sites              int    `json:"sites"`
	Share              *struct {
		Pea     string `json:"pea"`
		Company string `json:"company"`
	} `json:"share"`
	Rate *struct {
		Base     [3]string `json:"base"`
		Paid     [3]string `json:"paid"`
		Discount string    `json:"discount"`
	} `json:"rate"`
}

func pjDiscText(base, paid calc.Tou) (on, display string) {
	d := calc.DiscountPct(base, paid)
	on = d.On.Round(2).String()
	display = calc.Pct(&d.On, 2)
	if d.Off.Sub(d.On).Abs().GreaterThan(calc.D("0.01")) {
		display += " / " + calc.Pct(&d.Off, 2)
	}
	return
}

// ---------------------------------------------------------------- สร้างโครงการใหม่ / เพิ่มสถานที่

func (s *Server) projectNewPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	isAdmin := u.Role == store.RoleAdmin
	dept := strings.TrimSpace(u.Department)
	pre := r.URL.Query().Get("project")
	if pre != "" {
		if err := s.RequireProjectEditor(u, pre); err != nil {
			s.Forbidden(w, r, u, err.Error())
			return
		}
	}
	rows, err := s.St.ListProjectListRows()
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	var ex []pjExisting
	for _, p := range rows {
		if p.ProjectType != "nationwide" || !p.Active {
			continue
		}
		if !isAdmin && (dept == "" || p.Department != dept) {
			continue
		}
		e := pjExisting{ID: p.ID, Name: p.Name, FullName: p.FullName, Company: p.Company, Customer: p.Customer, ContractNo: p.ContractNo,
			CustomerContractNo: p.CustomerContractNo, Phase: p.PeaNexusPhase, LifeYears: p.LifeYears, LifeMonths: p.LifeMonths, ForecastBasis: p.ForecastBasis, Sites: p.SiteCount}
		if e.ForecastBasis != "savings" {
			e.ForecastBasis = "fee"
		}
		if n := len(p.Terms); n > 0 {
			t := p.Terms[n-1]
			e.Share = &struct {
				Pea     string `json:"pea"`
				Company string `json:"company"`
			}{t.PeaSharePct.String(), t.CompanySharePct.String()}
		}
		var best *store.Rate
		for i := range p.Rates {
			if p.Rates[i].SiteID == nil && (best == nil || !p.Rates[i].EffectiveFrom.Before(best.EffectiveFrom)) {
				best = &p.Rates[i]
			}
		}
		if best != nil {
			on, _ := pjDiscText(best.Base, best.Paid)
			e.Rate = &struct {
				Base     [3]string `json:"base"`
				Paid     [3]string `json:"paid"`
				Discount string    `json:"discount"`
			}{
				Base:     [3]string{best.Base.On.String(), best.Base.Off.String(), best.Base.Hol.String()},
				Paid:     [3]string{best.Paid.On.StringFixed(4), best.Paid.Off.StringFixed(4), best.Paid.Hol.StringFixed(4)},
				Discount: on,
			}
		}
		ex = append(ex, e)
	}
	sort.Slice(ex, func(i, j int) bool { return ex[i].Name < ex[j].Name })
	depts, _ := s.St.Departments()
	info := pjInfoOf(nil)
	if !isAdmin {
		info.Department = dept
	}
	data := map[string]any{
		"IsNew": true, "Existing": ex, "Preselect": pre, "Departments": depts, "IsAdmin": isAdmin, "Dept": dept,
		"NoDept": !isAdmin && dept == "", "Info": info, "DefaultBase": [3]string{"4.1839", "2.6037", "2.6037"},
	}
	s.Render(w, r, u, "project", "สร้างโครงการใหม่ / เพิ่มสถานที่", "/projects", data)
}

// ---------------------------------------------------------------- หน้าโครงการ

type pjRateView struct {
	ID, SiteName, Note string
	From               time.Time
	Base, Paid         [3]string
	Disc, DiscEdit     string
}

func (s *Server) projectPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	id := r.PathValue("id")
	p, err := s.St.GetProject(id)
	if err != nil {
		if err == store.ErrNotFound {
			s.NotFound(w, r, u)
			return
		}
		s.Fail(w, r, u, err)
		return
	}
	sites, err := s.St.ProjectSiteOverviews(id)
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	siteName := map[string]string{}
	for _, st := range sites {
		siteName[st.ID] = st.Name
	}
	// เรียงวันที่มีผลใหม่ → เก่า
	terms := append([]store.Term(nil), p.Terms...)
	sort.SliceStable(terms, func(i, j int) bool { return terms[i].EffectiveFrom.After(terms[j].EffectiveFrom) })
	rates := append([]store.Rate(nil), p.Rates...)
	sort.SliceStable(rates, func(i, j int) bool { return rates[i].EffectiveFrom.After(rates[j].EffectiveFrom) })
	var views []pjRateView
	projDisc := ""
	var projRate *store.Rate
	for i := range rates {
		if rates[i].SiteID == nil {
			projRate = &rates[i]
			break
		}
	}
	if projRate == nil && len(rates) > 0 {
		projRate = &rates[0]
	}
	if projRate != nil {
		d := calc.DiscountPct(projRate.Base, projRate.Paid)
		projDisc = calc.Pct(&d.On, 2)
		if strings.HasSuffix(projDisc, ".00%") {
			projDisc = strings.TrimSuffix(projDisc, ".00%") + "%"
		}
	}
	for _, rt := range rates {
		on, disp := pjDiscText(rt.Base, rt.Paid)
		v := pjRateView{ID: rt.ID, Note: rt.Note, From: rt.EffectiveFrom, Disc: disp, DiscEdit: on,
			Base: [3]string{rt.Base.On.StringFixed(4), rt.Base.Off.StringFixed(4), rt.Base.Hol.StringFixed(4)},
			Paid: [3]string{rt.Paid.On.StringFixed(4), rt.Paid.Off.StringFixed(4), rt.Paid.Hol.StringFixed(4)}}
		if rt.SiteID != nil {
			v.SiteName = siteName[*rt.SiteID]
		}
		views = append(views, v)
	}
	depts, _ := s.St.Departments()
	canEdit := CanEditDepartment(u, p.Department)
	data := map[string]any{
		"IsNew": false, "P": p, "Info": pjInfoOf(p), "Sites": sites, "Terms": terms, "Rates": views, "ProjDisc": projDisc,
		"CanEdit": canEdit, "IsAdmin": u.Role == store.RoleAdmin, "Departments": depts, "DefaultBase": [3]string{"4.1839", "2.6037", "2.6037"},
		"SingleNoSite": p.ProjectType == "single" && len(sites) > 0,
		"AddSiteURL":   pjAddSiteURL(p, len(sites)),
	}
	s.Render(w, r, u, "project", p.Name, "/projects", data)
}

func pjAddSiteURL(p *store.Project, nSites int) string {
	if p.ProjectType == "single" {
		if nSites == 0 {
			return "/projects/" + p.ID + "/sites/new"
		}
		return ""
	}
	return "/projects/new?project=" + url.QueryEscape(p.ID)
}

// ---------------------------------------------------------------- หน้าสถานที่

type pjMeterRow struct {
	M        *store.Meter
	Readings int
	Init     string
	F        pjMeterForm
}

// pjMeterForm ค่าในฟอร์มมิเตอร์ (ข้อความล้วน)
type pjMeterForm struct {
	ID, MeterNo, Name, Installed, Removed, InitOn, InitOff, InitHol, Notes string
	Sort                                                                   int
}

func pjMeterFormOf(m *store.Meter, defStart time.Time) pjMeterForm {
	if m == nil {
		return pjMeterForm{Installed: calc.Ymd(defStart), InitOn: "0", InitOff: "0", InitHol: "0", Sort: 100}
	}
	z := func(d *calc.Dec) string {
		if d == nil {
			return "0"
		}
		return d.String()
	}
	f := pjMeterForm{ID: m.ID, MeterNo: m.MeterNo, Name: m.Name, Installed: calc.Ymd(m.InstalledAt), InitOn: z(m.Init.On), InitOff: z(m.Init.Off),
		InitHol: z(m.Init.Hol), Notes: m.Notes, Sort: m.SortOrder}
	if m.RemovedAt != nil {
		f.Removed = calc.Ymd(*m.RemovedAt)
	}
	return f
}

// pjSiteForm ค่าในฟอร์มสถานที่
type pjSiteForm struct {
	Name, Code, ServiceStart, FirstPeriod, ReadDay, TariffType, PeaRegion, Kwp, KwpActual, Degradation, Notes string
	Sort                                                                                                      int
	Active, Edit, DocAggregate                                                                                bool
}

// pjNewSiteForm ฟอร์มสถานที่ใหม่: ประเภทอัตราเริ่มต้นตามโครงการ
func pjNewSiteForm(p *store.Project) pjSiteForm {
	f := pjSiteFormOf(nil)
	if p != nil && p.TariffType != "" {
		f.TariffType = p.TariffType
	}
	return f
}

func pjSiteFormOf(st *store.Site) pjSiteForm {
	if st == nil {
		return pjSiteForm{TariffType: "3.2.2", Sort: 100, Degradation: "0", Active: true}
	}
	return pjSiteForm{Name: st.Name, Code: st.Code, ServiceStart: calc.Ymd(st.ServiceStart), FirstPeriod: st.FirstPeriod, ReadDay: strconv.Itoa(st.ReadDay),
		TariffType: st.TariffType, PeaRegion: st.PeaRegion, Kwp: calc.Str(st.Kwp), KwpActual: calc.Str(st.KwpActual), Degradation: st.DegradationPct.String(),
		Notes: st.Notes, Sort: st.SortOrder, Active: st.Active, Edit: true, DocAggregate: st.DocAggregate}
}

type pjOverrideRow struct {
	O            store.ForecastOverride
	Period       string
	ContractYear int
}

func (s *Server) sitePage(w http.ResponseWriter, r *http.Request, u *store.User) {
	pid, sid := r.PathValue("id"), r.PathValue("siteId")
	project, err := s.St.GetProject(pid)
	if err != nil {
		if err == store.ErrNotFound {
			s.NotFound(w, r, u)
			return
		}
		s.Fail(w, r, u, err)
		return
	}
	canEdit := CanEditDepartment(u, project.Department)
	basis := project.ForecastBasis
	if basis != "savings" {
		basis = "fee"
	}
	if sid == "new" {
		// เพิ่มสถานที่ในโครงการ Nationwide ใช้ฟอร์มเดียวกับสร้างโครงการ (ดึงข้อมูลโครงการเดิมให้อัตโนมัติ)
		if project.ProjectType != "single" {
			http.Redirect(w, r, "/projects/new?project="+url.QueryEscape(pid), http.StatusSeeOther)
			return
		}
		data := map[string]any{"IsNew": true, "Project": project, "CanEdit": canEdit, "Basis": basis, "LifeYears": project.YearCount(), "LifeText": pjLifeText(project.LifeYears, project.LifeMonths),
			"FcJSON": pjForecastJSON(project.YearCount(), nil, nil, "0"), "SF": pjNewSiteForm(project)}
		s.Render(w, r, u, "site", "เพิ่มสถานที่ใหม่", "/projects", data)
		return
	}
	site, err := s.St.LoadSite(sid)
	if err != nil || site.ProjectID != pid {
		s.NotFound(w, r, u)
		return
	}
	var meters []pjMeterRow
	for _, m := range site.Meters {
		row := pjMeterRow{M: m, Readings: len(m.Readings), F: pjMeterFormOf(m, site.ServiceStart)}
		if m.Init.On != nil && m.Init.Off != nil && m.Init.Hol != nil {
			row.Init = calc.Kwh(m.Init.On) + " / " + calc.Kwh(m.Init.Off) + " / " + calc.Kwh(m.Init.Hol)
		}
		meters = append(meters, row)
	}
	labels := make([]string, project.YearCount())
	for i := range labels {
		labels[i] = calc.PeriodLabelTH(calc.PeriodByIndex(site.FirstPeriod, i*12+1), false) + "–" + calc.PeriodLabelTH(calc.PeriodByIndex(site.FirstPeriod, min((i+1)*12, project.TotalMonths())), false)
	}
	var ovs []pjOverrideRow
	for _, o := range site.ForecastOverrides {
		ovs = append(ovs, pjOverrideRow{o, calc.PeriodLabelTH(calc.PeriodByIndex(site.FirstPeriod, o.MonthNo), false), calc.ContractYearOf(o.MonthNo)})
	}
	data := map[string]any{
		"IsNew": false, "Project": project, "Site": site, "CanEdit": canEdit, "Meters": meters, "Basis": basis, "LifeYears": project.YearCount(), "LifeText": pjLifeText(project.LifeYears, project.LifeMonths),
		"FcJSON":  pjForecastJSON(project.YearCount(), site.ForecastYears, labels, site.DegradationPct.String()),
		"FcCount": len(site.ForecastYears), "Complete": len(site.ForecastYears) >= project.YearCount(), "Overrides": ovs,
		"FirstPeriodTH": calc.PeriodLabelTH(site.FirstPeriod, false), "SF": pjSiteFormOf(site), "NewMeter": pjMeterFormOf(nil, site.ServiceStart),
	}
	s.Render(w, r, u, "site", site.Name, "/projects", data)
}

func pjForecastJSON(life int, years []store.ForecastYear, labels []string, deg string) map[string]any {
	type row struct {
		Kwh     string `json:"kwh"`
		Savings string `json:"savings"`
		Fee     string `json:"fee"`
		Agency  string `json:"agency"`
	}
	rows := make([]row, life)
	for _, y := range years {
		if y.YearNo < 1 || y.YearNo > life {
			continue
		}
		rows[y.YearNo-1] = row{y.Kwh.String(), calc.Str(y.SavingsBaht), calc.Str(y.FeeBaht), calc.Str(y.AgencyBaht)}
	}
	if labels == nil {
		labels = []string{}
	}
	return map[string]any{"rows": rows, "labels": labels, "degradation": deg}
}

// pjLifeText อายุสัญญาเป็นข้อความ เช่น "20 ปี" / "20 ปี 6 เดือน"
func pjLifeText(years, months int) string {
	switch {
	case months <= 0:
		return fmt.Sprintf("%d ปี", years)
	case years <= 0:
		return fmt.Sprintf("%d เดือน", months)
	}
	return fmt.Sprintf("%d ปี %d เดือน", years, months)
}

// ContractYears จำนวนปีสัญญาในตารางประมาณการ (ปีสุดท้ายอาจไม่เต็มปี)
func ContractYears(years, months int) int { return calc.ContractYearCount(years, months) }
