package store_test

import (
	"encoding/json"
	"testing"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/xlsx/xlsxtest"
)

// ยกเลิกบิลงวดล่าสุด → กู้คืน → ข้อมูลกลับมาเท่าเดิม; ค้นหา audit ด้วย LIKE มีอักขระพิเศษ
func TestCancelRestoreAndAudit(t *testing.T) {
	st := xlsxtest.OpenTemp(t)
	xlsxtest.SeedMaerim(t, st, "2026-03")
	site, per := xlsxtest.SiteID, "2026-03"
	rs, err := st.ReadingsOfSitePeriod(site, per)
	if err != nil || len(rs) != 1 {
		t.Fatalf("readings %v %v", rs, err)
	}
	if later := st.HasLaterReading(site, per); later != "" {
		t.Fatalf("ไม่ควรมีงวดหลัง: %s", later)
	}
	if st.HasLaterReading(site, "2026-02") != per {
		t.Fatal("ต้องพบงวดหลัง 2026-03")
	}
	bill, _ := st.BillOf(site, per)
	if bill == nil {
		t.Fatal("ไม่มีบิล")
	}
	on := rs[0].Latest.On.String()
	if err := st.CancelBill(site, per, []string{rs[0].ID}); err != nil {
		t.Fatal(err)
	}
	if n := st.CountReadingsOfSitePeriod(site, per); n != 0 {
		t.Fatalf("ควรลบแล้ว: %d", n)
	}
	snap := store.BillSnapshot{SiteID: site, Period: per, Readings: []store.SnapReading{{"meterId": rs[0].MeterID, "meterNo": xlsxtest.MeterNo, "onPeak": on, "offPeak": rs[0].Latest.Off.String(), "holiday": rs[0].Latest.Hol.String(), "isReset": false, "isProblem": false, "note": "", "createdBy": "x"}}}
	b, _ := json.Marshal(snap)
	var back store.BillSnapshot
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	if err := st.RestoreBill(back, "tester"); err != nil {
		t.Fatal(err)
	}
	rs2, _ := st.ReadingsOfSitePeriod(site, per)
	if len(rs2) != 1 || rs2[0].Latest.On.String() != on {
		t.Fatalf("กู้คืนไม่ตรง: %v", rs2)
	}

	u, _ := st.CreateUser("aud", "ผู้ตรวจ", "x", store.RoleUser, "")
	st.Audit(u, "bill", site+":"+per, "cancel", "ยกเลิก 100% ของ_บิล", nil, nil)
	st.Audit(u, "bill", "x", "cancel", "ยกเลิก 100X ของ-บิล", nil, nil)
	got, total, err := st.ListAudit("bill", "100%", 1, 50)
	if err != nil || total != 1 || len(got) != 1 {
		t.Fatalf("ค้น 100%% ต้องเจอ 1 (อักขระ wildcard ถูก escape): total=%d err=%v", total, err)
	}
}
