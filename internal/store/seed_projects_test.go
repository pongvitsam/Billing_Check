package store_test

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/store"
)

// seed รันซ้ำได้ ไม่สร้างซ้ำ และตัวเลขแม่ริมตรงเอกสาร (self-check อยู่ใน SeedPWA)
func TestSeedPWAIdempotent(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s1, err := store.SeedPWA(st)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(s1, "นำเข้าใหม่") {
		t.Fatalf("first run: %s", s1)
	}
	var n1 int
	st.DB.QueryRow(`SELECT COUNT(*) FROM sites`).Scan(&n1)
	s2, err := store.SeedPWA(st)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(s2, "ไม่มีรายการใหม่") {
		t.Fatalf("second run: %s", s2)
	}
	var n2 int
	st.DB.QueryRow(`SELECT COUNT(*) FROM sites`).Scan(&n2)
	if n1 != n2 || n1 != 85 {
		t.Fatalf("sites %d -> %d", n1, n2)
	}
}
