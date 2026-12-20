package web

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"golang.org/x/crypto/bcrypt"
)

const sessionCookie = "bc_session"
const sessionMaxAge = 12 * 60 * 60

func (s *Server) sign(msg string) string {
	m := hmac.New(sha256.New, s.secret)
	m.Write([]byte(msg))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (s *Server) issueSession(w http.ResponseWriter, r *http.Request, u *store.User) {
	exp := strconv.FormatInt(time.Now().Add(sessionMaxAge*time.Second).Unix(), 10)
	payload := base64.RawURLEncoding.EncodeToString([]byte(u.ID + "|" + exp))
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: payload + "." + s.sign(payload), Path: "/", HttpOnly: true,
		SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil, MaxAge: sessionMaxAge})
}

// CurrentUser อ่านผู้ใช้จาก cookie (ตรวจว่ายังใช้งานอยู่ และใช้สิทธิ์ล่าสุดจากฐานข้อมูล)
func (s *Server) CurrentUser(r *http.Request) *store.User {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil
	}
	payload, sig, ok := strings.Cut(c.Value, ".")
	if !ok || !hmac.Equal([]byte(sig), []byte(s.sign(payload))) {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return nil
	}
	id, expS, ok := strings.Cut(string(raw), "|")
	exp, _ := strconv.ParseInt(expS, 10, 64)
	if !ok || time.Now().Unix() > exp {
		return nil
	}
	u, err := s.St.UserByID(id)
	if err != nil || !u.Active {
		return nil
	}
	return u
}

type authedHandler func(w http.ResponseWriter, r *http.Request, u *store.User)

// Auth ต้องล็อกอิน (ไม่ล็อกอิน → หน้า login)
func (s *Server) Auth(h authedHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u := s.CurrentUser(r)
		if u == nil {
			next := r.URL.RequestURI()
			if r.Method != http.MethodGet {
				next = "/"
			}
			http.Redirect(w, r, "/login?next="+url.QueryEscape(next), http.StatusSeeOther)
			return
		}
		h(w, r, u)
	}
}

// Writer ต้องเป็นผู้ที่แก้ข้อมูลได้ (ไม่ใช่ Viewer)
func (s *Server) Writer(h authedHandler) http.HandlerFunc {
	return s.Auth(func(w http.ResponseWriter, r *http.Request, u *store.User) {
		if u.Role == store.RoleViewer {
			s.Forbidden(w, r, u, "บัญชี Viewer ดูข้อมูลได้อย่างเดียว ไม่สามารถแก้ไขได้")
			return
		}
		h(w, r, u)
	})
}

// Admin ต้องเป็นผู้ดูแลระบบ
func (s *Server) Admin(h authedHandler) http.HandlerFunc {
	return s.Auth(func(w http.ResponseWriter, r *http.Request, u *store.User) {
		if u.Role != store.RoleAdmin {
			s.Forbidden(w, r, u, "ต้องเป็นผู้ดูแลระบบ (ADMIN) เท่านั้น")
			return
		}
		h(w, r, u)
	})
}

// CanEditDepartment แอดมินแก้ได้ทุกโครงการ · ผู้ใช้แก้ได้เฉพาะโครงการที่แผนกตรงกัน (แผนกว่าง = ไม่ตรงกับใคร)
func CanEditDepartment(u *store.User, projectDept string) bool {
	if u == nil || u.Role == store.RoleViewer {
		return false
	}
	if u.Role == store.RoleAdmin {
		return true
	}
	d := strings.TrimSpace(u.Department)
	return d != "" && d == strings.TrimSpace(projectDept)
}

var errNoEdit = errors.New("ไม่มีสิทธิ์แก้ไขโครงการนี้ (ต้องเป็นแอดมินหรืออยู่แผนกเดียวกับโครงการ)")

// RequireProjectEditor ตรวจสิทธิ์แก้โครงการ (คืน error ให้แสดงข้อความ)
func (s *Server) RequireProjectEditor(u *store.User, projectID string) error {
	if u.Role == store.RoleViewer {
		return errors.New("บัญชี Viewer ดูข้อมูลได้อย่างเดียว ไม่สามารถแก้ไขได้")
	}
	p, err := s.St.GetProject(projectID)
	if err != nil {
		return err
	}
	if !CanEditDepartment(u, p.Department) {
		return errNoEdit
	}
	return nil
}

// RequireSiteEditor ตรวจสิทธิ์แก้สถานที่ (ผ่านโครงการของสถานที่)
func (s *Server) RequireSiteEditor(u *store.User, siteID string) error {
	site, err := s.St.GetSite(siteID)
	if err != nil {
		return err
	}
	return s.RequireProjectEditor(u, site.ProjectID)
}

func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), 10)
	return string(b), err
}

func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

func safeNext(n string) string {
	if n == "" || !strings.HasPrefix(n, "/") || strings.HasPrefix(n, "//") || strings.HasPrefix(n, "/\\") {
		return "/"
	}
	return n
}

func (s *Server) loginPage(w http.ResponseWriter, r *http.Request) {
	if s.CurrentUser(r) != nil {
		http.Redirect(w, r, safeNext(r.URL.Query().Get("next")), http.StatusSeeOther)
		return
	}
	s.renderBare(w, r, "login", map[string]any{"Next": safeNext(r.URL.Query().Get("next")), "Error": ""})
}

func (s *Server) loginPost(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	name := strings.TrimSpace(r.PostFormValue("username"))
	key := clientIP(r) + "|" + strings.ToLower(name)
	next := safeNext(r.PostFormValue("next"))
	fail := func(msg string) {
		w.WriteHeader(http.StatusUnauthorized)
		s.renderBare(w, r, "login", map[string]any{"Next": next, "Error": msg})
	}
	if s.limiter.blocked(key) {
		fail("ลองผิดหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่")
		return
	}
	u, err := s.St.UserByUsername(name)
	if err != nil || !u.Active || !CheckPassword(u.PasswordHash, r.PostFormValue("password")) {
		s.limiter.add(key)
		fail("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง")
		return
	}
	s.limiter.reset(key)
	s.issueSession(w, r, u)
	http.Redirect(w, r, next, http.StatusSeeOther)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	http.Redirect(w, r, "/login", http.StatusSeeOther)
}
