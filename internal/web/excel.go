package web

// ดาวน์โหลด Excel — พอร์ตจาก src/app/api/export/[kind]/route.ts
//   GET /export/report?site=&period=      ใบสรุปรายเดือนของสถานที่
//   GET /export/summary?project=&period=  สรุปรายโครงการ
//   GET /export/forecast?site=            ตารางประมาณการครบอายุ
//   GET /export/template?project=&period= แม่แบบนำเข้าเลขอ่าน
// (มีเส้นทางเดิม /api/export/{kind} ให้ด้วย)

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/xlsx"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /export/{kind}", s.Auth(s.exportExcel))
		s.mux.HandleFunc("GET /api/export/{kind}", s.Auth(s.exportExcel))
	})
}

func xlsxResponse(w http.ResponseWriter, data []byte, filename string) {
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", "attachment; filename=\"export.xlsx\"; filename*=UTF-8''"+strings.ReplaceAll(url.QueryEscape(filename), "+", "%20"))
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

func (s *Server) exportExcel(w http.ResponseWriter, r *http.Request, u *store.User) {
	q := r.URL.Query()
	period, site, project := q.Get("period"), q.Get("site"), q.Get("project")
	bad := func() { http.Error(w, "bad request", http.StatusBadRequest) }
	switch r.PathValue("kind") {
	case "report":
		if site == "" || !calc.IsValidPeriod(period) {
			bad()
			return
		}
		ctx, err := service.LoadSiteCtx(s.St, site)
		if err != nil {
			s.NotFound(w, r, u)
			return
		}
		data, err := xlsx.ReportWorkbook(ctx, period)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		xlsxResponse(w, data, "ใบสรุป_"+ctx.Site.Name+"_"+period+".xlsx")
	case "summary":
		if project == "" || !calc.IsValidPeriod(period) {
			bad()
			return
		}
		p, err := s.St.GetProject(project)
		if err != nil {
			s.NotFound(w, r, u)
			return
		}
		data, err := xlsx.ProjectSummaryWorkbook(s.St, p.ID, p.Name, period)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		xlsxResponse(w, data, "สรุปโครงการ_"+p.Code+"_"+period+".xlsx")
	case "forecast":
		if site == "" {
			bad()
			return
		}
		ctx, err := service.LoadSiteCtx(s.St, site)
		if err != nil {
			s.NotFound(w, r, u)
			return
		}
		data, err := xlsx.ForecastWorkbook(ctx)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		xlsxResponse(w, data, "ประมาณการ_"+ctx.Site.Name+".xlsx")
	case "template":
		var rows []xlsx.ImportTemplateRow
		if project != "" {
			rs, err := s.St.DB.Query(`SELECT m.meter_no, s.name FROM meters m JOIN sites s ON s.id = m.site_id
				WHERE s.project_id = ? AND s.active = 1 AND m.removed_at IS NULL ORDER BY s.sort_order, m.meter_no`, project)
			if err != nil {
				s.Fail(w, r, u, err)
				return
			}
			for rs.Next() {
				var x xlsx.ImportTemplateRow
				if rs.Scan(&x.MeterNo, &x.Site) == nil {
					rows = append(rows, x)
				}
			}
			rs.Close()
		}
		per := ""
		if calc.IsValidPeriod(period) {
			per = period
		}
		data, err := xlsx.ImportTemplateWorkbook(rows, per)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		fn := "แม่แบบนำเข้าเลขอ่าน"
		if period != "" {
			fn += "_" + period
		}
		xlsxResponse(w, data, fn+".xlsx")
	default:
		bad()
	}
}
