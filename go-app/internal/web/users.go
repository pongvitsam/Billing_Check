package web

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /users", s.Admin(s.usersPage))
		s.mux.HandleFunc("POST /users", s.pjAdmin(s.userSave))
	})
}

func (s *Server) usersPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	users, err := s.St.ListUsers()
	if err != nil {
		s.Fail(w, r, u, err)
		return
	}
	depts, _ := s.St.Departments()
	s.Render(w, r, u, "users", "ผู้ใช้งาน", "/users", map[string]any{"Users": users, "Departments": depts, "SelfID": u.ID})
}

var pjUsernameRe = regexp.MustCompile(`^[a-z0-9._-]{3,32}$`)

func (s *Server) userSave(w http.ResponseWriter, r *http.Request, admin *store.User) pjResult {
	f := NewForm(r)
	id := f.Str("id")
	username := strings.ToLower(f.Str("username"))
	password := f.Raw("password")
	department := f.Str("department")
	role := store.RoleUser
	switch f.Str("role") {
	case "ADMIN":
		role = store.RoleAdmin
	case "VIEWER":
		role = store.RoleViewer
	}
	active := f.Raw("active") == "1"
	if !pjUsernameRe.MatchString(username) {
		return pjErr("ชื่อผู้ใช้ 3-32 ตัว (a-z 0-9 . _ -)")
	}
	if id == "" && password == "" {
		return pjErr("กรุณากรอกรหัสผ่าน")
	}
	if id != "" && id == admin.ID && (role != store.RoleAdmin || !active) {
		return pjErr("ไม่สามารถลดสิทธิ์/ปิดบัญชีของตัวเองได้")
	}
	var old *store.User
	if id != "" {
		var err error
		if old, err = s.St.UserByID(id); err != nil {
			return pjErr("ไม่พบผู้ใช้นี้")
		}
		// ต้องเหลือแอดมินที่ใช้งานอยู่อย่างน้อย 1 คนเสมอ
		if old.Role == store.RoleAdmin && old.Active && (role != store.RoleAdmin || !active) && s.St.CountActiveAdmins(id) == 0 {
			return pjErr("ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน — ไม่สามารถปิด/ลดสิทธิ์แอดมินคนสุดท้ายได้")
		}
	}
	if s.St.UsernameTaken(username, id) {
		return pjErr("ชื่อผู้ใช้ซ้ำ")
	}
	display := f.Str("displayName")
	if display == "" {
		display = username
	}
	hash := ""
	if password != "" {
		h, err := HashPassword(password)
		if err != nil {
			return pjFail(err)
		}
		hash = h
	}
	action, verb := "create", "เพิ่ม"
	if id == "" {
		u, err := s.St.CreateUser(username, display, hash, role, department)
		if err != nil {
			return pjFail(err)
		}
		if !active {
			_ = s.St.UpdateUser(u.ID, username, display, role, department, false, "")
		}
		id = u.ID
	} else {
		action, verb = "update", "แก้ไข"
		if err := s.St.UpdateUser(id, username, display, role, department, active, hash); err != nil {
			return pjFail(err)
		}
	}
	extra := ""
	if password != "" {
		extra = " + ตั้งรหัสผ่าน"
	}
	s.St.Audit(admin, "user", id, action, fmt.Sprintf("%sผู้ใช้ %s (%s)%s", verb, username, role, extra), nil, nil)
	return pjOK("บันทึกผู้ใช้แล้ว")
}
