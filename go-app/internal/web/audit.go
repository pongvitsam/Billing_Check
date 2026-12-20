package web

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/store"
)

// หน้า "ประวัติการแก้ไข (audit log)" — แอดมินเท่านั้น (พอร์ตจาก src/app/(app)/audit/page.tsx)

const auditPerPage = 100

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /audit", s.Admin(s.auditPage))
	})
}

type auditRow struct {
	Time, User, Action, Detail string
	OldShort, OldFull          string
	NewShort, NewFull          string
}

type auditView struct {
	Entity, Q  string
	Total      int
	Rows       []auditRow
	Prev, Next string
	Entities   []struct{ V, L string }
}

var auditEntities = []struct{ V, L string }{
	{"", "ทั้งหมด"}, {"reading", "เลขอ่านมิเตอร์"}, {"bill", "ข้อมูลงวด"}, {"meter", "มิเตอร์"}, {"site", "สถานที่"},
	{"project", "โครงการ"}, {"project_rate", "เรทจ่ายจริง"}, {"project_term", "ส่วนแบ่ง"}, {"tariff", "เรทฐาน"},
	{"forecast_year", "ประมาณการ"}, {"import", "นำเข้า"}, {"user", "ผู้ใช้"},
}

// auditJSON แสดงค่า JSON แบบย่อ (60 ตัวอักษรแรก) และแบบเต็ม (เยื้อง 1 ช่อง)
func auditJSON(raw string) (short, full string) {
	if raw == "" {
		return "", ""
	}
	var v any
	if json.Unmarshal([]byte(raw), &v) != nil {
		return raw, raw
	}
	enc := func(indent bool) string {
		var b bytes.Buffer
		e := json.NewEncoder(&b)
		e.SetEscapeHTML(false)
		if indent {
			e.SetIndent("", " ")
		}
		_ = e.Encode(v)
		return strings.TrimRight(b.String(), "\n")
	}
	compact := enc(false)
	r := []rune(compact)
	if len(r) > 60 {
		short = string(r[:60]) + "…"
	} else {
		short = compact
	}
	return short, enc(true)
}

func (s *Server) auditPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	if page < 1 {
		page = 1
	}
	entity, text := q.Get("entity"), q.Get("q")
	rows, total, err := s.St.ListAudit(entity, text, page, auditPerPage)
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	link := func(p int) string {
		v := url.Values{}
		if entity != "" {
			v.Set("entity", entity)
		}
		if text != "" {
			v.Set("q", text)
		}
		v.Set("page", strconv.Itoa(p))
		return "/audit?" + v.Encode()
	}
	v := auditView{Entity: entity, Q: text, Total: total, Entities: auditEntities}
	for _, e := range rows {
		row := auditRow{Time: rdDateTimeBE(e.At), User: e.Username, Action: e.Entity + "/" + e.Action, Detail: e.Detail}
		row.OldShort, row.OldFull = auditJSON(e.OldValue)
		row.NewShort, row.NewFull = auditJSON(e.NewValue)
		v.Rows = append(v.Rows, row)
	}
	if page > 1 {
		v.Prev = link(page - 1)
	}
	if page*auditPerPage < total {
		v.Next = link(page + 1)
	}
	s.Render(w, r, u, "audit", "ประวัติการแก้ไข", "/audit", v)
}
