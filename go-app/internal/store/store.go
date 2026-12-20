// Package store เก็บข้อมูลใน SQLite (ไฟล์เดียว ฝังในตัวโปรแกรม ไม่ต้องติดตั้งฐานข้อมูล)
package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

type Store struct {
	DB   *sql.DB
	Path string
}

// Open เปิด/สร้างไฟล์ฐานข้อมูล แล้วรัน migration ที่ยังไม่เคยรัน
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	dsn := "file:" + filepath.ToSlash(path) + "?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite: ผู้เขียนทีละคน — ง่ายและปลอดภัยสำหรับงานขนาดนี้
	s := &Store{DB: db, Path: path}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.DB.Close() }

func (s *Store) migrate() error {
	if _, err := s.DB.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		return err
	}
	entries, err := migrationsFS.ReadDir("migrations")
	if err != nil {
		return err
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)
	for _, n := range names {
		var x string
		if err := s.DB.QueryRow(`SELECT name FROM schema_migrations WHERE name=?`, n).Scan(&x); err == nil {
			continue
		}
		b, _ := migrationsFS.ReadFile("migrations/" + n)
		tx, err := s.DB.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(string(b)); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %s: %w", n, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations(name, applied_at) VALUES (?,?)`, n, Now()); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

// Backup คัดลอกฐานข้อมูลสดไปไว้ก่อนอัพเดท (VACUUM INTO — ปลอดภัยแม้กำลังใช้งาน)
func (s *Store) Backup(dest string) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	_ = os.Remove(dest)
	_, err := s.DB.Exec(`VACUUM INTO ?`, filepath.ToSlash(dest))
	return err
}

// ---------------------------------------------------------------- ตัวช่วย

func NewID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return "c" + hex.EncodeToString(b)
}

func Now() string { return time.Now().UTC().Format(time.RFC3339) }

type Querier interface {
	QueryContext(ctx context.Context, q string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, q string, args ...any) *sql.Row
	ExecContext(ctx context.Context, q string, args ...any) (sql.Result, error)
}

// Tx รันงานใน transaction เดียว (SQLite ผู้เขียนทีละคน)
func (s *Store) Tx(fn func(tx *sql.Tx) error) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// nullable helpers ------------------------------------------------------

// DecArg แปลง *Dec เป็นค่าที่ใส่ SQL ได้ (nil → NULL)
func DecArg(d *calc.Dec) any {
	if d == nil {
		return nil
	}
	return d.String()
}

func DateArg(t *time.Time) any {
	if t == nil || t.IsZero() {
		return nil
	}
	return calc.Ymd(*t)
}

func StrNull(s string) any {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

func decN(n sql.NullString) *calc.Dec {
	if !n.Valid || n.String == "" {
		return nil
	}
	return calc.DN(n.String)
}

func decReq(s string) calc.Dec { return calc.D(s) }

func dateN(n sql.NullString) *time.Time {
	if !n.Valid || n.String == "" {
		return nil
	}
	t, ok := calc.ParseDate(n.String)
	if !ok {
		return nil
	}
	return &t
}

func dateReq(s string) time.Time {
	t, _ := calc.ParseDate(s)
	return t
}

func timeReq(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}
	}
	return t
}

func timeN(n sql.NullString) *time.Time {
	if !n.Valid || n.String == "" {
		return nil
	}
	t := timeReq(n.String)
	return &t
}

func strN(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	return &n.String
}

func sortStrings(a []string) { sort.Strings(a) }
