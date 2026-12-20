package web

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"log"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

type templateSet struct{ t *template.Template }

// Flash ข้อความแจ้งผลหลังบันทึก (เก็บใน cookie 1 ครั้ง)
type Flash struct {
	Kind string `json:"k"` // ok | err
	Msg  string `json:"m"`
}

// Page = ข้อมูลที่ layout ใช้ + Data ของแต่ละหน้า
type Page struct {
	Title   string
	Active  string // path หลักสำหรับไฮไลต์เมนู เช่น "/readings"
	User    *store.User
	IsAdmin bool
	CanEdit bool // ไม่ใช่ Viewer
	Flash   *Flash
	Version string
	Update  *UpdateBadge
	Data    any
	Print   bool // หน้าพิมพ์: ซ่อนเมนู
}

type UpdateBadge struct{ Version string }

func (s *Server) loadTemplates() error {
	s.tpl = map[string]*templateSet{}
	funcs := template.FuncMap{
		"kwh":          func(v any) string { return calc.Kwh(toDec(v)) },
		"baht":         func(v any) string { return calc.Baht(toDec(v)) },
		"pct":          func(v any) string { return calc.Pct(toDec(v), 2) },
		"fmt":          func(v any, dp int) string { return calc.Fmt(toDec(v), int32(dp), "-") },
		"fmtd":         func(v any, dp int, dash string) string { return calc.Fmt(toDec(v), int32(dp), dash) },
		"str":          func(v any) string { return calc.Str(toDec(v)) },
		"isNeg":        func(v any) bool { d := toDec(v); return d != nil && d.IsNegative() },
		"isPos":        func(v any) bool { d := toDec(v); return d != nil && d.IsPositive() },
		"has":          func(v any) bool { return toDec(v) != nil },
		"periodTH":     func(p string) string { return calc.PeriodLabelTH(p, false) },
		"periodTHFull": func(p string) string { return calc.PeriodLabelTH(p, true) },
		"dateTH":       func(v any) string { return calc.DateTH(toTime(v), false) },
		"dateTHFull":   func(v any) string { return calc.DateTH(toTime(v), true) },
		"dateTHShort":  func(v any) string { return calc.DateTHShort(toTime(v)) },
		"dateSlashTH": func(v any) string {
			t := toTime(v)
			if t == nil {
				return "-"
			}
			return calc.DateSlashTH(*t)
		},
		"dateSlashShortTH": func(v any) string {
			t := toTime(v)
			if t == nil {
				return "-"
			}
			return calc.DateSlashShortTH(*t)
		},
		"ymd": func(v any) string {
			t := toTime(v)
			if t == nil {
				return ""
			}
			return calc.Ymd(*t)
		},
		"datetime": func(v any) string {
			t := toTime(v)
			if t == nil {
				return "-"
			}
			return t.In(bangkok).Format("02/01/2006 15:04")
		},
		"yearBE":   calc.YearBE,
		"touLabel": func(k string) string { return calc.TouLabel[k] },
		"touShort": func(k string) string { return calc.TouShort[k] },
		"touGet": func(t *calc.Tou, k string) *calc.Dec {
			if t == nil {
				return nil
			}
			d := t.Get(k)
			return &d
		},
		"touKeys": func() []string { return calc.TouKeys },
		"add":     func(a, b int) int { return a + b },
		"sub":     func(a, b int) int { return a - b },
		"mul":     func(a, b int) int { return a * b },
		"seq": func(a, b int) []int {
			var o []int
			for i := a; i <= b; i++ {
				o = append(o, i)
			}
			return o
		},
		"dict":      dict,
		"list":      func(v ...any) []any { return v },
		"join":      strings.Join,
		"contains":  strings.Contains,
		"hasPrefix": strings.HasPrefix,
		"lower":     strings.ToLower,
		"json":      func(v any) template.JS { b, _ := json.Marshal(v); return template.JS(b) },
		"safeHTML":  func(s string) template.HTML { return template.HTML(s) },
		"safeURL":   func(s string) template.URL { return template.URL(s) },
		"qs":        func(kv ...string) string { return query(kv...) },
		"deref": func(s *string) string {
			if s == nil {
				return ""
			}
			return *s
		},
		"inInts": func(n int, l []int) bool {
			for _, x := range l {
				if x == n {
					return true
				}
			}
			return false
		},
		"statusClass": statusClass,
		"roleLabel":   roleLabel,
		"nl2br": func(s string) template.HTML {
			return template.HTML(strings.ReplaceAll(template.HTMLEscapeString(s), "\n", "<br>"))
		},
		"default": func(d, v string) string {
			if v == "" {
				return d
			}
			return v
		},
	}
	root, _ := fs.Sub(assets, "assets/templates")
	partials, _ := fs.Glob(root, "partials/*.html")
	pages, _ := fs.Glob(root, "pages/*.html")
	layout, err := fs.ReadFile(root, "layout.html")
	if err != nil {
		return err
	}
	bare, _ := fs.ReadFile(root, "bare.html")
	for _, pg := range pages {
		name := strings.TrimSuffix(path.Base(pg), ".html")
		for _, mode := range []struct{ suffix, base string }{{"", string(layout)}, {"#bare", string(bare)}} {
			t := template.New("base").Funcs(funcs)
			if _, err := t.Parse(mode.base); err != nil {
				return fmt.Errorf("layout: %w", err)
			}
			for _, p := range partials {
				b, _ := fs.ReadFile(root, p)
				if _, err := t.New(p).Parse(string(b)); err != nil {
					return fmt.Errorf("%s: %w", p, err)
				}
			}
			b, _ := fs.ReadFile(root, pg)
			if _, err := t.New("page").Parse(string(b)); err != nil {
				return fmt.Errorf("%s: %w", pg, err)
			}
			s.tpl[name+mode.suffix] = &templateSet{t}
		}
	}
	return nil
}

var bangkok = time.FixedZone("ICT", 7*3600)

func dict(kv ...any) map[string]any {
	m := map[string]any{}
	for i := 0; i+1 < len(kv); i += 2 {
		if k, ok := kv[i].(string); ok {
			m[k] = kv[i+1]
		}
	}
	return m
}

func query(kv ...string) string {
	v := url.Values{}
	for i := 0; i+1 < len(kv); i += 2 {
		if kv[i+1] != "" {
			v.Set(kv[i], kv[i+1])
		}
	}
	return v.Encode()
}

func toDec(v any) *calc.Dec {
	switch x := v.(type) {
	case nil:
		return nil
	case calc.Dec:
		return &x
	case *calc.Dec:
		return x
	case string:
		return calc.DN(x)
	case int:
		d := calc.DI(int64(x))
		return &d
	case float64:
		d := calc.D(fmt.Sprint(x))
		return &d
	}
	return nil
}

func toTime(v any) *time.Time {
	switch x := v.(type) {
	case time.Time:
		if x.IsZero() {
			return nil
		}
		return &x
	case *time.Time:
		if x == nil || x.IsZero() {
			return nil
		}
		return x
	case string:
		if t, ok := calc.ParseDate(x); ok {
			return &t
		}
	}
	return nil
}

func statusClass(key string) string {
	switch key {
	case "ok":
		return "bg-green"
	case "verified":
		return "bg-violet"
	case "partial":
		return "bg-amber"
	case "anomaly":
		return "bg-orange"
	case "error", "mismatch":
		return "bg-red"
	}
	return "bg-gray"
}

func roleLabel(r store.Role) string {
	switch r {
	case store.RoleAdmin:
		return "ผู้ดูแลระบบ"
	case store.RoleViewer:
		return "Viewer (ดูอย่างเดียว)"
	}
	return "ผู้ใช้งาน"
}

// ---------------------------------------------------------------- เรนเดอร์ / flash

const flashCookie = "bc_flash"

func (s *Server) SetFlash(w http.ResponseWriter, kind, msg string) {
	b, _ := json.Marshal(Flash{kind, msg})
	http.SetCookie(w, &http.Cookie{Name: flashCookie, Value: url.QueryEscape(string(b)), Path: "/", MaxAge: 60, HttpOnly: true, SameSite: http.SameSiteLaxMode})
}

func takeFlash(w http.ResponseWriter, r *http.Request) *Flash {
	c, err := r.Cookie(flashCookie)
	if err != nil {
		return nil
	}
	http.SetCookie(w, &http.Cookie{Name: flashCookie, Value: "", Path: "/", MaxAge: -1})
	raw, err := url.QueryUnescape(c.Value)
	if err != nil {
		return nil
	}
	var f Flash
	if json.Unmarshal([]byte(raw), &f) != nil {
		return nil
	}
	return &f
}

// Render วาดหน้าในกรอบมาตรฐาน (เมนูข้าง) — tplName คือชื่อไฟล์ใน assets/templates/pages (ไม่รวม .html)
func (s *Server) Render(w http.ResponseWriter, r *http.Request, u *store.User, tplName, title, active string, data any) {
	pg := &Page{Title: title, Active: active, User: u, Version: s.Cfg.Version, Data: data, Flash: takeFlash(w, r)}
	if u != nil {
		pg.IsAdmin = u.Role == store.RoleAdmin
		pg.CanEdit = u.Role != store.RoleViewer
		if pg.IsAdmin && s.Upd != nil {
			if l := s.Upd.Last(); l != nil && l.Available && l.Latest != nil {
				pg.Update = &UpdateBadge{Version: l.Latest.Version}
			}
		}
	}
	s.exec(w, tplName, pg)
}

// RenderPrint หน้าพิมพ์ (ไม่มีเมนู)
func (s *Server) RenderPrint(w http.ResponseWriter, r *http.Request, u *store.User, tplName, title string, data any) {
	pg := &Page{Title: title, User: u, Version: s.Cfg.Version, Data: data, Print: true, Flash: takeFlash(w, r)}
	if u != nil {
		pg.IsAdmin = u.Role == store.RoleAdmin
		pg.CanEdit = u.Role != store.RoleViewer
	}
	s.exec(w, tplName, pg)
}

func (s *Server) renderBare(w http.ResponseWriter, r *http.Request, tplName string, data any) {
	pg := &Page{Title: "เข้าสู่ระบบ", Version: s.Cfg.Version, Data: data, Flash: takeFlash(w, r)}
	s.execSet(w, tplName+"#bare", pg)
}

func (s *Server) exec(w http.ResponseWriter, name string, pg *Page) { s.execSet(w, name, pg) }

func (s *Server) execSet(w http.ResponseWriter, key string, pg *Page) {
	ts := s.tpl[key]
	if ts == nil {
		log.Printf("ไม่พบ template %q", key)
		http.Error(w, "ไม่พบหน้า", http.StatusInternalServerError)
		return
	}
	var buf bytes.Buffer
	if err := ts.t.ExecuteTemplate(&buf, "base", pg); err != nil {
		log.Printf("template %s: %v", key, err)
		http.Error(w, "เกิดข้อผิดพลาดในการแสดงหน้า", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(buf.Bytes())
}

// Forbidden / NotFound / Fail หน้าข้อผิดพลาด
func (s *Server) Forbidden(w http.ResponseWriter, r *http.Request, u *store.User, msg string) {
	w.WriteHeader(http.StatusForbidden)
	s.Render(w, r, u, "error", "ไม่มีสิทธิ์", "", map[string]any{"Message": msg})
}

func (s *Server) NotFound(w http.ResponseWriter, r *http.Request, u *store.User) {
	w.WriteHeader(http.StatusNotFound)
	s.Render(w, r, u, "error", "ไม่พบหน้า", "", map[string]any{"Message": "ไม่พบข้อมูลที่ต้องการ"})
}

func (s *Server) Fail(w http.ResponseWriter, r *http.Request, u *store.User, err error) {
	log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	w.WriteHeader(http.StatusInternalServerError)
	s.Render(w, r, u, "error", "เกิดข้อผิดพลาด", "", map[string]any{"Message": err.Error()})
}

// Redirect กลับหน้าเดิมพร้อมข้อความ
func (s *Server) Redirect(w http.ResponseWriter, r *http.Request, to, kind, msg string) {
	if msg != "" {
		s.SetFlash(w, kind, msg)
	}
	http.Redirect(w, r, to, http.StatusSeeOther)
}

// Back กลับหน้าก่อนหน้า (Referer ในโดเมนเดียวกัน) หรือ fallback
func (s *Server) Back(w http.ResponseWriter, r *http.Request, fallback, kind, msg string) {
	to := fallback
	if ref := r.Header.Get("Referer"); ref != "" {
		if u, err := url.Parse(ref); err == nil && strings.EqualFold(u.Host, r.Host) {
			to = u.RequestURI()
		}
	}
	s.Redirect(w, r, to, kind, msg)
}
