package web

// สรุปค่าจัดการพลังงานรายโครงการ/งวด — พอร์ตจาก src/app/(app)/summary/page.tsx

import (
	"net/http"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /summary", s.Auth(s.summaryPage))
	})
}

type summaryData struct {
	Sel       Selection
	Project   *store.Project
	Rows      []service.ProjectEvalRow
	Totals    service.Totals
	Incl      calc.Dec // ค่าจัดการรวม VAT
	DiffPct   *calc.Dec
	PeriodStr string
}

func (s *Server) summaryPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	sel := s.ResolveSelection(r, "latest")
	d := &summaryData{Sel: sel}
	if sel.ProjectID != "" {
		p, err := s.St.GetProject(sel.ProjectID)
		if err == nil {
			d.Project = p
			rows, totals, err := service.EvaluateProject(s.St, p.ID, sel.Period)
			if err != nil {
				s.Fail(w, r, u, err)
				return
			}
			d.Rows, d.Totals = rows, totals
			d.Incl = totals.Amount.Add(totals.Vat)
			if totals.ForecastKwh.IsPositive() {
				x := totals.TotalKwh.Sub(totals.ForecastKwh).Div(totals.ForecastKwh).Mul(calc.DI(100))
				d.DiffPct = &x
			}
		}
	}
	s.Render(w, r, u, "summary", "สรุปรายโครงการ", "/summary", d)
}
