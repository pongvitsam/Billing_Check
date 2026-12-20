package web

import (
	"strings"
	"testing"
	"time"
)

func TestAuditJSONShort(t *testing.T) {
	long := `{"a":"` + strings.Repeat("ก", 200) + `"}`
	s, f := auditJSON(long)
	if n := len([]rune(s)); n > 70 {
		t.Errorf("short ยาวเกิน: %d", n)
	}
	if !strings.Contains(f, "\n") {
		t.Error("full ต้อง indent")
	}
	if s, f := auditJSON(""); s != "" || f != "" {
		t.Error("ว่างต้องว่าง")
	}
	if s, _ := auditJSON("not json"); s != "not json" {
		t.Error("ไม่ใช่ JSON คืนตามเดิม")
	}
}

func TestRdHelpers(t *testing.T) {
	if got := rdTruncRunes("กขคงจ", 3); got != "กขค" {
		t.Errorf("trunc %q", got)
	}
	d := time.Date(2026, 3, 5, 0, 0, 0, 0, time.UTC)
	if got := rdISODate(&d); got != "2026-03-05T00:00:00.000Z" {
		t.Errorf("iso %v", got)
	}
	if rdISODate(nil) != nil {
		t.Error("nil date")
	}
}
