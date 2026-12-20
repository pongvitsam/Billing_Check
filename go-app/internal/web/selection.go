package web

import (
	"net/http"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
)

type PickerSite struct {
	ID, Name string
}
type PickerProject struct {
	ID, Name string
	Sites    []PickerSite
}

// Selection = โครงการ/สถานที่/งวดที่เลือกจาก query string (?project=&site=&period=)
type Selection struct {
	Projects  []PickerProject
	ProjectID string
	SiteID    string
	Period    string
}

func (s *Server) pickerProjects() []PickerProject {
	rows, err := s.St.DB.Query(`SELECT p.id, p.name, s.id, s.name, s.active FROM projects p LEFT JOIN sites s ON s.project_id = p.id ORDER BY p.code, s.sort_order, s.name`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []PickerProject
	idx := map[string]int{}
	for rows.Next() {
		var pid, pname string
		var sid, sname *string
		var active *int
		if rows.Scan(&pid, &pname, &sid, &sname, &active) != nil {
			continue
		}
		i, ok := idx[pid]
		if !ok {
			out = append(out, PickerProject{ID: pid, Name: pname})
			i = len(out) - 1
			idx[pid] = i
		}
		if sid != nil {
			n := *sname
			if active != nil && *active == 0 {
				n += " (ปิดใช้งาน)"
			}
			out[i].Sites = append(out[i].Sites, PickerSite{*sid, n})
		}
	}
	return out
}

func (s *Server) latestDataPeriod(siteID, projectID string) string {
	var cond string
	var arg string
	if siteID != "" {
		cond, arg = "s.id = ?", siteID
	} else {
		cond, arg = "s.project_id = ?", projectID
	}
	var b, r string
	_ = s.St.DB.QueryRow(`SELECT COALESCE(MAX(b.period),'') FROM bills b JOIN sites s ON s.id=b.site_id WHERE `+cond+` AND (b.read_date IS NOT NULL OR b.company_amount IS NOT NULL)`, arg).Scan(&b)
	_ = s.St.DB.QueryRow(`SELECT COALESCE(MAX(r.period),'') FROM readings r JOIN meters m ON m.id=r.meter_id JOIN sites s ON s.id=m.site_id WHERE `+cond, arg).Scan(&r)
	if r > b {
		return r
	}
	return b
}

// defaultPeriod mode "next" (หน้ากรอกเลข): งวดถัดจากงวดล่าสุดที่มีข้อมูล · "latest": งวดล่าสุดที่มีข้อมูล
func (s *Server) defaultPeriod(mode, projectID, siteID string) string {
	if projectID == "" && siteID == "" {
		return service.CurrentPeriod()
	}
	last := s.latestDataPeriod(siteID, projectID)
	var first string
	if siteID != "" {
		_ = s.St.DB.QueryRow(`SELECT first_period FROM sites WHERE id=?`, siteID).Scan(&first)
	} else {
		_ = s.St.DB.QueryRow(`SELECT COALESCE(MIN(first_period),'') FROM sites WHERE project_id=?`, projectID).Scan(&first)
	}
	p := first
	if p == "" {
		p = service.CurrentPeriod()
	}
	if last != "" {
		p = last
		if mode == "next" {
			p = calc.ShiftPeriod(last, 1)
		}
	}
	if first != "" && p < first {
		p = first
	}
	return p
}

// ResolveSelection อ่าน project/site/period จาก query string พร้อมค่าเริ่มต้น (mode: "next" | "latest")
func (s *Server) ResolveSelection(r *http.Request, mode string) Selection {
	projects := s.pickerProjects()
	q := r.URL.Query()
	siteID, projectID := q.Get("site"), q.Get("project")
	if siteID != "" && projectID == "" {
		for _, p := range projects {
			for _, st := range p.Sites {
				if st.ID == siteID {
					projectID = p.ID
				}
			}
		}
	}
	if projectID == "" && len(projects) > 0 {
		projectID = projects[0].ID
	}
	var proj *PickerProject
	for i := range projects {
		if projects[i].ID == projectID {
			proj = &projects[i]
		}
	}
	if siteID != "" {
		found := false
		if proj != nil {
			for _, st := range proj.Sites {
				if st.ID == siteID {
					found = true
				}
			}
		}
		if !found {
			siteID = ""
		}
	}
	// โครงการสถานที่เดียว → เลือกให้เลย
	if siteID == "" && proj != nil && len(proj.Sites) == 1 {
		siteID = proj.Sites[0].ID
	}
	period := q.Get("period")
	if !calc.IsValidPeriod(period) {
		period = s.defaultPeriod(mode, projectID, siteID)
	}
	return Selection{projects, projectID, siteID, period}
}
