// Billing Check — ระบบตรวจค่าจัดการพลังงาน Solar Rooftop (Go, ไฟล์เดียว, SQLite ฝังในตัว)
//
// คำสั่ง:
//
//	billing-check [run]            รันเซิร์ฟเวอร์ (ค่าเริ่มต้น พอร์ต 3000)
//	billing-check install          ติดตั้งเป็น Windows Service (ต้องรันด้วยสิทธิ์ Administrator)
//	billing-check uninstall|start|stop|restart
//	billing-check resetpw <user> <รหัสผ่านใหม่>
//	billing-check version
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"math/big"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/updater"
	"github.com/pongvitsam/Billing_Check/internal/web"
)

// version ถูกกำหนดตอน build: -ldflags "-X main.version=1.0.0"
var version = "dev"

const serviceName = "BillingCheck"

type config struct {
	Addr     string `json:"addr"`
	DataDir  string `json:"dataDir"`
	Repo     string `json:"repo"`
	Token    string `json:"githubToken"` // ไม่แนะนำ — ตั้งในหน้าระบบจะปลอดภัยกว่า
	AdminPwd string `json:"-"`
}

func exeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	return filepath.Dir(exe)
}

// loadConfig ลำดับความสำคัญ: flag > ตัวแปรสภาพแวดล้อม > config.json (ข้างไฟล์ .exe) > ค่าเริ่มต้น
func loadConfig(args []string) (config, error) {
	cfg := config{Addr: ":3000", DataDir: filepath.Join(exeDir(), "data")}
	if b, err := os.ReadFile(filepath.Join(exeDir(), "config.json")); err == nil {
		var f config
		if json.Unmarshal(b, &f) == nil {
			if f.Addr != "" {
				cfg.Addr = f.Addr
			}
			if f.DataDir != "" {
				cfg.DataDir = f.DataDir
			}
			cfg.Repo, cfg.Token = f.Repo, f.Token
		}
	}
	if v := os.Getenv("BILLING_CHECK_ADDR"); v != "" {
		cfg.Addr = v
	}
	if v := os.Getenv("BILLING_CHECK_DATA"); v != "" {
		cfg.DataDir = v
	}
	cfg.AdminPwd = os.Getenv("BILLING_CHECK_ADMIN_PASSWORD")
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	fs.StringVar(&cfg.Addr, "addr", cfg.Addr, "ที่อยู่/พอร์ตที่ฟัง เช่น :3000")
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "โฟลเดอร์เก็บข้อมูล")
	fs.StringVar(&cfg.AdminPwd, "admin-password", cfg.AdminPwd, "รหัสผ่านเริ่มต้นของ admin (ใช้ครั้งแรกเท่านั้น)")
	if err := fs.Parse(args); err != nil {
		return cfg, err
	}
	if !filepath.IsAbs(cfg.DataDir) {
		cfg.DataDir, _ = filepath.Abs(cfg.DataDir)
	}
	return cfg, nil
}

func main() {
	if isWindowsService() {
		runAsService()
		return
	}
	args := os.Args[1:]
	cmd := "run"
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	switch cmd {
	case "run":
		runConsole(args)
	case "version", "-v", "--version":
		fmt.Println("Billing Check", version)
	case "install", "uninstall", "start", "stop", "restart":
		if err := serviceControl(cmd, args); err != nil {
			fmt.Fprintln(os.Stderr, "ผิดพลาด:", err)
			os.Exit(1)
		}
	case "resetpw":
		if err := resetPassword(args); err != nil {
			fmt.Fprintln(os.Stderr, "ผิดพลาด:", err)
			os.Exit(1)
		}
	case "help", "-h", "--help":
		fmt.Println(strings.TrimSpace(usage))
	default:
		fmt.Fprintln(os.Stderr, "ไม่รู้จักคำสั่ง:", cmd)
		fmt.Println(strings.TrimSpace(usage))
		os.Exit(2)
	}
}

const usage = `
Billing Check ` + "(Go)" + `
  billing-check [run] [-addr :3000] [-data <โฟลเดอร์>]   รันเซิร์ฟเวอร์
  billing-check install [-addr :3000] [-data <โฟลเดอร์>]  ติดตั้งเป็น Windows Service (ต้องเป็น Administrator)
  billing-check uninstall | start | stop | restart       จัดการ Windows Service
  billing-check resetpw <ผู้ใช้> <รหัสผ่านใหม่>            รีเซ็ตรหัสผ่าน
  billing-check version
`

func setupLog(dataDir string, console bool) {
	_ = os.MkdirAll(filepath.Join(dataDir, "logs"), 0o755)
	lp := filepath.Join(dataDir, "logs", "billing-check.log")
	if fi, err := os.Stat(lp); err == nil && fi.Size() > 5<<20 { // หมุนไฟล์เมื่อเกิน 5 MB
		_ = os.Remove(lp + ".1")
		_ = os.Rename(lp, lp+".1")
	}
	f, err := os.OpenFile(lp, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	var w io.Writer = f
	if console {
		w = io.MultiWriter(os.Stderr, f)
	}
	log.SetOutput(w)
	log.SetFlags(log.LstdFlags)
}

func runConsole(args []string) {
	cfg, err := loadConfig(args)
	if err != nil {
		os.Exit(2)
	}
	setupLog(cfg.DataDir, true)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	restart := make(chan struct{}, 1)
	done := make(chan error, 1)
	rctx, rcancel := context.WithCancel(ctx)
	defer rcancel()
	go func() { done <- runApp(rctx, cfg, restart) }()
	select {
	case <-restart:
		rcancel()
		<-done
		log.Println("รีสตาร์ตเพื่อใช้เวอร์ชันใหม่…")
		if os.Getenv("INVOCATION_ID") != "" { // รันภายใต้ systemd: ออกแล้วให้ Restart=always เปิดใหม่ให้
			return
		}
		cmd := exec.Command(os.Args[0], os.Args[1:]...)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		detach(cmd)
		if err := cmd.Start(); err != nil {
			log.Println("เปิดโปรแกรมใหม่ไม่ได้ — กรุณาเปิดเอง:", err)
			os.Exit(1)
		}
		return
	case err := <-done:
		if err != nil && err != context.Canceled {
			log.Println("หยุดทำงาน:", err)
			os.Exit(1)
		}
	}
}

// runApp เปิดฐานข้อมูล สร้างเซิร์ฟเวอร์ และให้บริการจน ctx ถูกยกเลิก
func runApp(ctx context.Context, cfg config, restart chan<- struct{}) error {
	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		return err
	}
	st, err := store.Open(filepath.Join(cfg.DataDir, "billing-check.db"))
	if err != nil {
		return fmt.Errorf("เปิดฐานข้อมูลไม่ได้: %w", err)
	}
	defer st.Close()
	if err := ensureAdmin(st, cfg); err != nil {
		return err
	}

	repo := cfg.Repo
	if r := st.SettingOr("update_repo", ""); r != "" {
		repo = r
	}
	upd := updater.New(repo, version, cfg.DataDir)
	upd.Token = func() string {
		if t := st.SettingOr("update_token", ""); t != "" {
			return t
		}
		if cfg.Token != "" {
			return cfg.Token
		}
		return os.Getenv("BILLING_CHECK_GITHUB_TOKEN")
	}
	upd.IncludePre = func() bool { return st.SettingOr("update_prerelease", "") == "1" }

	srv, err := web.New(st, web.Config{Addr: cfg.Addr, DataDir: cfg.DataDir, Version: version}, upd)
	if err != nil {
		return err
	}
	upd.BeforeApply = func() error { _, err := srv.MakeBackup("before-" + upd.Current + "-update"); return err }
	upd.Restart = func() {
		select {
		case restart <- struct{}{}:
		default:
		}
	}
	if upd.OnStartup() { // เวอร์ชันใหม่เริ่มไม่ขึ้นหลายครั้ง → ย้อนกลับเวอร์ชันเดิมแล้วรีสตาร์ต
		log.Println("เวอร์ชันใหม่เริ่มทำงานไม่สำเร็จ — ย้อนกลับเวอร์ชันเดิมแล้ว")
		upd.Restart()
		<-ctx.Done()
		return nil
	}

	// ตรวจอัพเดทเบื้องหลัง + ยืนยันว่าเวอร์ชันนี้ทำงานได้ปกติ
	go func() {
		select {
		case <-time.After(30 * time.Second):
			upd.MarkHealthy()
		case <-ctx.Done():
			return
		}
		for {
			if st.SettingOr("update_auto_check", "1") == "1" && version != "dev" {
				cctx, cancel := context.WithTimeout(ctx, time.Minute)
				res := upd.Check(cctx)
				cancel()
				log.Printf("ตรวจอัพเดท: %s", res.Message)
			}
			select {
			case <-time.After(6 * time.Hour):
			case <-ctx.Done():
				return
			}
		}
	}()
	return srv.Run(ctx)
}

const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func randomPassword(n int) string {
	var b strings.Builder
	for i := 0; i < n; i++ {
		x, _ := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		b.WriteByte(alphabet[x.Int64()])
	}
	return b.String()
}

// ensureAdmin สร้างผู้ดูแลระบบ "admin" ครั้งแรกที่เปิดโปรแกรม
func ensureAdmin(st *store.Store, cfg config) error {
	if st.CountUsers() > 0 {
		return nil
	}
	pw := cfg.AdminPwd
	generated := false
	if pw == "" {
		pw, generated = randomPassword(12), true
	}
	h, err := web.HashPassword(pw)
	if err != nil {
		return err
	}
	if _, err := st.CreateUser("admin", "ผู้ดูแลระบบ", h, store.RoleAdmin, ""); err != nil {
		return err
	}
	for _, kv := range [][2]string{{"anomaly_low_pct", "50"}, {"anomaly_high_pct", "150"}} {
		if _, ok := st.Setting(kv[0]); !ok {
			_ = st.SetSetting(kv[0], kv[1])
		}
	}
	if generated {
		p := filepath.Join(cfg.DataDir, "INITIAL_ADMIN_PASSWORD.txt")
		_ = os.WriteFile(p, []byte("ผู้ใช้: admin\r\nรหัสผ่านเริ่มต้น: "+pw+"\r\n(เข้าสู่ระบบแล้วให้เปลี่ยนรหัสผ่าน และลบไฟล์นี้)\r\n"), 0o600)
		log.Printf("สร้างผู้ดูแลระบบ 'admin' ครั้งแรก — รหัสผ่านเริ่มต้นอยู่ในไฟล์ %s", p)
	} else {
		log.Println("สร้างผู้ดูแลระบบ 'admin' ด้วยรหัสผ่านที่กำหนด")
	}
	return nil
}

func resetPassword(args []string) error {
	cfg, err := loadConfig(nil)
	if err != nil {
		return err
	}
	if len(args) < 2 {
		return fmt.Errorf("วิธีใช้: billing-check resetpw <ผู้ใช้> <รหัสผ่านใหม่>")
	}
	if len(args[1]) < 8 {
		return fmt.Errorf("รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร")
	}
	st, err := store.Open(filepath.Join(cfg.DataDir, "billing-check.db"))
	if err != nil {
		return err
	}
	defer st.Close()
	u, err := st.UserByUsername(args[0])
	if err != nil {
		return fmt.Errorf("ไม่พบผู้ใช้ %q", args[0])
	}
	h, err := web.HashPassword(args[1])
	if err != nil {
		return err
	}
	if _, err := st.DB.Exec(`UPDATE users SET password_hash=?, active=1 WHERE id=?`, h, u.ID); err != nil {
		return err
	}
	st.Audit(nil, "user", u.ID, "reset_password", "รีเซ็ตรหัสผ่านผ่านบรรทัดคำสั่ง", nil, nil)
	fmt.Println("รีเซ็ตรหัสผ่านของ", u.Username, "แล้ว")
	return nil
}
