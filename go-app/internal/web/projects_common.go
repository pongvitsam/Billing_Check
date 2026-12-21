package web

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/store"
)

// ตัวช่วยร่วมของหน้า โครงการ / ประมาณการ / ตั้งค่า / ผู้ใช้
// ฟอร์มส่งแบบ fetch (JS) ได้ — ตอบเป็น JSON {ok, message, errors, redirect}; ถ้าไม่มี JS ก็ POST ปกติแล้ว redirect พร้อม flash

type pjResult struct {
	OK       bool     `json:"ok"`
	Message  string   `json:"message,omitempty"`
	Errors   []string `json:"errors,omitempty"`
	Redirect string   `json:"redirect,omitempty"`
}

func pjOK(msg string) pjResult      { return pjResult{OK: true, Message: msg} }
func pjErr(errs ...string) pjResult { return pjResult{Errors: errs} }
func pjFail(err error) pjResult     { return pjResult{Errors: []string{err.Error()}} }
func pjGo(to, msg string) pjResult  { return pjResult{OK: true, Message: msg, Redirect: to} }
func pjFormErr(f *Form) pjResult    { return pjResult{Errors: f.Errs} }
func pjF64(v float64) *float64      { return &v }
func pjWantsJSON(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept"), "application/json")
}

func (s *Server) pjReply(w http.ResponseWriter, r *http.Request, res pjResult) {
	if pjWantsJSON(r) {
		if res.OK && res.Message != "" {
			s.SetFlash(w, "ok", res.Message)
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(res)
		return
	}
	if res.OK {
		if res.Redirect != "" {
			s.Redirect(w, r, res.Redirect, "ok", res.Message)
			return
		}
		s.Back(w, r, "/projects", "ok", res.Message)
		return
	}
	msg := strings.Join(res.Errors, " · ")
	if res.Redirect != "" {
		s.Redirect(w, r, res.Redirect, "err", msg)
		return
	}
	s.Back(w, r, "/projects", "err", msg)
}

type pjAction func(w http.ResponseWriter, r *http.Request, u *store.User) pjResult

// pjWriter: POST ที่ต้องเป็นผู้แก้ข้อมูลได้ (ไม่ใช่ Viewer)
func (s *Server) pjWriter(fn pjAction) http.HandlerFunc {
	return s.Writer(func(w http.ResponseWriter, r *http.Request, u *store.User) {
		s.pjReply(w, r, fn(w, r, u))
	})
}

// pjAdmin: POST ที่ต้องเป็นแอดมิน
func (s *Server) pjAdmin(fn pjAction) http.HandlerFunc {
	return s.Admin(func(w http.ResponseWriter, r *http.Request, u *store.User) {
		s.pjReply(w, r, fn(w, r, u))
	})
}

// pjActive อ่านช่อง active: ไม่มีช่อง = true; มี = true เมื่อมีค่า "1" (ใช้คู่กับ hidden active=0 + checkbox active=1)
func pjOrS(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

// pjChecked ช่องติ๊ก (hidden 0 + checkbox 1): ติ๊กเมื่อมีค่า "1" ในชุดค่า; ไม่มีช่องนี้ในฟอร์ม = false
func pjChecked(f *Form, name string) bool {
	for _, v := range f.R.Form[name] {
		if v == "1" {
			return true
		}
	}
	return false
}

func pjActive(f *Form) bool {
	vals, ok := f.R.Form["active"]
	if !ok {
		return true
	}
	for _, v := range vals {
		if v == "1" {
			return true
		}
	}
	return false
}
