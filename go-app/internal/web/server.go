// Package web คือเว็บเซิร์ฟเวอร์ (html/template + net/http) ของ Billing Check
package web

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/updater"
)

//go:embed assets
var assets embed.FS

// Config ตั้งค่าของเซิร์ฟเวอร์
type Config struct {
	Addr    string // เช่น ":3000"
	DataDir string
	Version string
}

type Server struct {
	St      *store.Store
	Cfg     Config
	Upd     *updater.Updater
	tpl     map[string]*templateSet
	secret  []byte
	mux     *http.ServeMux
	limiter *loginLimiter
}

func New(st *store.Store, cfg Config, upd *updater.Updater) (*Server, error) {
	s := &Server{St: st, Cfg: cfg, Upd: upd, limiter: newLimiter()}
	if err := s.loadSecret(); err != nil {
		return nil, err
	}
	if err := s.loadTemplates(); err != nil {
		return nil, err
	}
	s.mux = http.NewServeMux()
	s.routes()
	return s, nil
}

func (s *Server) loadSecret() error {
	v, ok := s.St.Setting("auth_secret")
	if !ok || len(v) < 32 {
		b := make([]byte, 32)
		if _, err := rand.Read(b); err != nil {
			return err
		}
		v = hex.EncodeToString(b)
		if err := s.St.SetSetting("auth_secret", v); err != nil {
			return err
		}
	}
	s.secret = []byte(v)
	return nil
}

func (s *Server) Handler() http.Handler {
	return s.recoverer(s.csrf(s.mux))
}

// Run เปิดพอร์ตและให้บริการจนกว่า ctx จะถูกยกเลิก (แล้วปิดอย่างนุ่มนวล)
// ถ้าพอร์ตยังไม่ว่าง (เช่นเพิ่งรีสตาร์ตหลังอัพเดท) จะลองซ้ำสูงสุด 60 วินาที
func (s *Server) Run(ctx context.Context) error {
	var ln net.Listener
	var err error
	for i := 0; i < 60; i++ {
		ln, err = net.Listen("tcp", s.Cfg.Addr)
		if err == nil {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Second):
		}
	}
	if err != nil {
		return fmt.Errorf("เปิดพอร์ต %s ไม่ได้ (มีโปรแกรมอื่นใช้อยู่?): %w", s.Cfg.Addr, err)
	}
	srv := &http.Server{Handler: s.Handler(), ReadHeaderTimeout: 15 * time.Second,
		ReadTimeout: 5 * time.Minute, WriteTimeout: 5 * time.Minute, IdleTimeout: 2 * time.Minute}
	log.Printf("Billing Check %s พร้อมให้บริการที่ %s", s.Cfg.Version, s.Cfg.Addr)
	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case <-ctx.Done():
		sd, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(sd)
	case err := <-errc:
		if err == http.ErrServerClosed {
			return nil
		}
		return err
	}
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				log.Printf("panic %s %s: %v", r.Method, r.URL.Path, v)
				http.Error(w, "เกิดข้อผิดพลาดภายในระบบ", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// csrf: คำขอที่เปลี่ยนข้อมูลต้องมาจากโดเมนเดียวกัน (Origin/Referer)
func (s *Server) csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodDelete {
			src := r.Header.Get("Origin")
			if src == "" {
				src = r.Header.Get("Referer")
			}
			if src != "" {
				host := src
				if i := strings.Index(host, "://"); i >= 0 {
					host = host[i+3:]
				}
				if i := strings.IndexAny(host, "/?#"); i >= 0 {
					host = host[:i]
				}
				if !strings.EqualFold(host, r.Host) {
					http.Error(w, "คำขอไม่ถูกต้อง (cross-site)", http.StatusForbidden)
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	static, _ := fs.Sub(assets, "assets/static")
	s.mux.Handle("GET /static/", http.StripPrefix("/static/", cacheStatic(http.FileServerFS(static))))
	s.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "ok "+s.Cfg.Version) })

	s.mux.HandleFunc("GET /login", s.loginPage)
	s.mux.HandleFunc("POST /login", s.loginPost)
	s.mux.HandleFunc("POST /logout", s.logout)

	s.registerCore()
	for _, reg := range extraRoutes {
		reg(s)
	}
}

// extraRoutes ให้แต่ละไฟล์หน้า (readings.go, projects.go ...) ลงทะเบียนเส้นทางของตัวเองผ่าน init()
var extraRoutes []func(*Server)

func cacheStatic(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=3600")
		h.ServeHTTP(w, r)
	})
}

// ---------------------------------------------------------------- ตัวจำกัดการลองรหัสผ่าน

type loginLimiter struct {
	mu   sync.Mutex
	fail map[string][]time.Time
}

func newLimiter() *loginLimiter { return &loginLimiter{fail: map[string][]time.Time{}} }

func (l *loginLimiter) blocked(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	cut := time.Now().Add(-5 * time.Minute)
	var keep []time.Time
	for _, t := range l.fail[key] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	l.fail[key] = keep
	return len(keep) >= 8
}

func (l *loginLimiter) add(key string) {
	l.mu.Lock()
	l.fail[key] = append(l.fail[key], time.Now())
	l.mu.Unlock()
}

func (l *loginLimiter) reset(key string) {
	l.mu.Lock()
	delete(l.fail, key)
	l.mu.Unlock()
}
