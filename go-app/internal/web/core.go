package web

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func (s *Server) registerCore() {
	s.mux.HandleFunc("GET /{$}", s.Auth(s.dashboard))
	s.mux.HandleFunc("GET /account", s.Auth(s.accountPage))
	s.mux.HandleFunc("POST /account", s.Auth(s.accountPost))
	s.mux.HandleFunc("GET /system", s.Admin(s.systemPage))
	s.mux.HandleFunc("POST /system/check", s.Admin(s.systemCheck))
	s.mux.HandleFunc("POST /system/apply", s.Admin(s.systemApply))
	s.mux.HandleFunc("POST /system/settings", s.Admin(s.systemSettings))
	s.mux.HandleFunc("GET /system/status", s.Admin(s.systemStatus))
	s.mux.HandleFunc("POST /system/backup", s.Admin(s.systemBackup))
	s.mux.HandleFunc("GET /system/backup/{name}", s.Admin(s.systemBackupDownload))
	// ทุกเส้นทางที่ไม่รู้จัก
	s.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		u := s.CurrentUser(r)
		if u == nil {
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		s.NotFound(w, r, u)
	})
}

// ---------------------------------------------------------------- ภาพรวม

type dashProject struct {
	P       *store.Project
	Rows    []service.ProjectEvalRow
	Totals  service.Totals
	Running int
	Done    int
	Counts  map[string]int
	DonePct int
	DiffPct *calc.Dec
}

type dashProblem struct {
	Project *store.Project
	Row     service.ProjectEvalRow
	Issues  string
}

func (s *Server) dashboard(w http.ResponseWriter, r *http.Request, u *store.User) {
	sel := s.ResolveSelection(r, "latest")
	projects, err := s.St.ListProjects()
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	var data []dashProject
	var problems []dashProblem
	for _, p := range projects {
		if !p.Active {
			continue
		}
		rows, totals, err := service.EvaluateProject(s.St, p.ID, sel.Period)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		d := dashProject{P: p, Rows: rows, Totals: totals, Counts: map[string]int{}}
		for _, row := range rows {
			if row.Status.Key == "before" {
				continue
			}
			d.Running++
			d.Counts[row.Status.Key]++
			if row.Status.Key == "ok" || row.Status.Key == "verified" || row.Status.Key == "mismatch" {
				d.Done++
			}
			if row.Status.Key != "ok" && row.Status.Key != "verified" {
				var msgs []string
				for i, is := range row.Ev.Result.Issues {
					if i >= 3 {
						break
					}
					msgs = append(msgs, is.Message)
				}
				problems = append(problems, dashProblem{p, row, strings.Join(msgs, " · ")})
			}
		}
		if d.Running > 0 {
			d.DonePct = d.Done * 100 / d.Running
		}
		if totals.ForecastKwh.IsPositive() {
			x := totals.TotalKwh.Sub(totals.ForecastKwh).Div(totals.ForecastKwh).Mul(calc.DI(100))
			d.DiffPct = &x
		}
		data = append(data, d)
	}
	more := 0
	if len(problems) > 300 {
		more = len(problems) - 300
		problems = problems[:300]
	}
	s.Render(w, r, u, "dashboard", "ภาพรวม", "/", map[string]any{"Sel": sel, "Projects": data, "Problems": problems, "More": more})
}

// ---------------------------------------------------------------- บัญชีของฉัน

func (s *Server) accountPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	s.Render(w, r, u, "account", "เปลี่ยนรหัสผ่าน", "", nil)
}

func (s *Server) accountPost(w http.ResponseWriter, r *http.Request, u *store.User) {
	_ = r.ParseForm()
	cur, n1, n2 := r.PostFormValue("current"), r.PostFormValue("new"), r.PostFormValue("confirm")
	fail := func(m string) { s.Redirect(w, r, "/account", "err", m) }
	switch {
	case !CheckPassword(u.PasswordHash, cur):
		fail("รหัสผ่านปัจจุบันไม่ถูกต้อง")
	case len(n1) < 8:
		fail("รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร")
	case n1 != n2:
		fail("ยืนยันรหัสผ่านใหม่ไม่ตรงกัน")
	case n1 == cur:
		fail("รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม")
	default:
		h, err := HashPassword(n1)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		if _, err := s.St.DB.Exec(`UPDATE users SET password_hash=? WHERE id=?`, h, u.ID); err != nil {
			s.Fail(w, r, u, err)
			return
		}
		s.St.Audit(u, "user", u.ID, "change_password", "เปลี่ยนรหัสผ่านของตนเอง", nil, nil)
		s.Redirect(w, r, "/account", "ok", "เปลี่ยนรหัสผ่านแล้ว")
	}
}

// ---------------------------------------------------------------- ระบบ / อัพเดท

func (s *Server) updateSettings() map[string]any {
	return map[string]any{
		"Repo":       s.St.SettingOr("update_repo", ""),
		"HasToken":   s.St.SettingOr("update_token", "") != "",
		"Prerelease": s.St.SettingOr("update_prerelease", "") == "1",
		"AutoCheck":  s.St.SettingOr("update_auto_check", "1") == "1",
	}
}

func (s *Server) systemPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	var last any
	if s.Upd != nil {
		if l := s.Upd.Last(); l != nil {
			last = l
		}
	}
	data := map[string]any{"Last": last, "Settings": s.updateSettings(), "Repo": s.Upd.Repo, "Backups": s.listBackups(),
		"DataDir": s.Cfg.DataDir, "Progress": s.Upd.Progress()}
	s.Render(w, r, u, "system", "ระบบ / อัพเดท", "/system", data)
}

func (s *Server) systemCheck(w http.ResponseWriter, r *http.Request, u *store.User) {
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	res := s.Upd.Check(ctx)
	kind := "ok"
	if res.Status == "error" {
		kind = "err"
	}
	s.Redirect(w, r, "/system", kind, res.Message)
}

func (s *Server) systemApply(w http.ResponseWriter, r *http.Request, u *store.User) {
	if p := s.Upd.Progress(); p.Running {
		s.Redirect(w, r, "/system", "err", "กำลังอัพเดทอยู่แล้ว")
		return
	}
	s.St.Audit(u, "system", "update", "apply", "สั่งอัพเดทระบบ จาก "+s.Cfg.Version, nil, nil)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
		defer cancel()
		_ = s.Upd.Apply(ctx)
	}()
	s.Redirect(w, r, "/system", "ok", "เริ่มอัพเดทแล้ว — หน้านี้จะแสดงความคืบหน้า ห้ามปิดเซิร์ฟเวอร์")
}

func (s *Server) systemStatus(w http.ResponseWriter, r *http.Request, u *store.User) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"version": s.Cfg.Version, "progress": s.Upd.Progress(), "last": s.Upd.Last()})
}

func (s *Server) systemSettings(w http.ResponseWriter, r *http.Request, u *store.User) {
	_ = r.ParseForm()
	repo := strings.TrimSpace(r.PostFormValue("repo"))
	repo = strings.TrimPrefix(strings.TrimPrefix(repo, "https://github.com/"), "http://github.com/")
	repo = strings.Trim(repo, "/ ")
	repo = strings.TrimSuffix(repo, ".git")
	if repo != "" && strings.Count(repo, "/") != 1 {
		s.Redirect(w, r, "/system", "err", "ชื่อ repository ต้องเป็นรูปแบบ owner/repo เช่น pongvitsam/Billing_Check")
		return
	}
	_ = s.St.SetSetting("update_repo", repo)
	if r.PostFormValue("clear_token") == "1" {
		_ = s.St.DeleteSetting("update_token")
	} else if t := strings.TrimSpace(r.PostFormValue("token")); t != "" {
		_ = s.St.SetSetting("update_token", t)
	}
	pre, auto := "", ""
	if r.PostFormValue("prerelease") == "on" {
		pre = "1"
	}
	if r.PostFormValue("auto") == "on" {
		auto = "1"
	}
	_ = s.St.SetSetting("update_prerelease", pre)
	_ = s.St.SetSetting("update_auto_check", map[bool]string{true: "1", false: "0"}[auto == "1"])
	s.Upd.Repo = repoOrDefault(repo)
	s.St.Audit(u, "system", "update", "settings", "แก้ตั้งค่าการอัพเดท", nil, map[string]any{"repo": s.Upd.Repo, "prerelease": pre})
	s.Redirect(w, r, "/system", "ok", "บันทึกตั้งค่าแล้ว")
}
