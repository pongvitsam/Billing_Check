package calc

import (
	"testing"
	"time"
)

type exp struct{ kwh, base, amount, pea, co, dk, db, dp, rng string }

// เอกสารจริง สถานีผลิตน้ำแม่ริม งวด 1–10 (docs/MAERIM_REFERENCE.md)
func TestMaerim(t *testing.T) {
	base := Tou{D("4.1839"), D("2.6037"), D("2.6037")}
	paid := Tou{D("3.1379"), D("1.9528"), D("1.9528")}
	share := &Share{D("13.55"), D("86.45")}
	readings := []struct{ period, date, on, off, hol string }{
		{"2026-01", "2026-01-21", "20758.9095", "1130.9573", "12901.9809"},
		{"2026-02", "2026-02-18", "42993.4975", "2286.3478", "22464.6327"},
		{"2026-03", "2026-03-21", "65503.5286", "3855.2900", "32907.8882"},
		{"2026-04", "2026-04-20", "83207.1190", "5548.9139", "49770.9105"},
		{"2026-05", "2026-05-21", "104671.9225", "8342.5425", "61614.5986"},
		{"2026-06", "2026-06-20", "122294.7048", "11147.9946", "70296.4469"},
		{"2026-07", "2026-07-21", "138326.3025", "13121.6733", "78840.3257"},
		{"2026-08", "2026-08-21", "153214.8796", "14998.8027", "91059.0608"},
		{"2026-09", "2026-09-20", "171451.9433", "16966.4441", "98999.5160"},
		{"2026-10", "2026-10-21", "193345.0057", "19371.3931", "110326.6108"},
	}
	want := []exp{
		{"34791.8477", "123390.76", "92542.90", "12539.56", "80003.34", "1391.8477", "31923.34", "4.17", "21/12/2568-20/01/2569"},
		{"32952.6303", "120933.86", "90700.11", "", "", "-447.3697", "29466.44", "-1.34", "21/01/2569-17/02/2569"},
		{"34522.2288", "125455.87", "94091.65", "", "", "1122.2288", "33988.45", "3.36", "18/02/2569-20/03/2569"},
		{"36260.2366", "122385.99", "91789.52", "", "", "2860.2366", "30918.57", "8.56", "21/03/2569-19/04/2569"},
		{"36102.1202", "127917.77", "95938.16", "", "", "2702.1202", "36450.35", "8.09", "20/04/2569-20/05/2569"},
		{"29110.0827", "103641.45", "77730.93", "", "", "-4289.9173", "12174.03", "-12.84", "21/05/2569-19/06/2569"},
		{"26549.1552", "94459.17", "70844.24", "", "", "-6850.8448", "2991.75", "-20.51", "20/06/2569-20/07/2569"},
		{"28984.4416", "98993.72", "74245.28", "", "", "-4415.5584", "7526.30", "-13.22", "21/07/2569-20/08/2569"},
		{"28145.1603", "102099.76", "76574.61", "", "", "-5254.8397", "10632.34", "-15.73", "21/08/2569-19/09/2569"},
		{"35625.1062", "127352.51", "95514.17", "12942.17", "82572.00", "2225.1062", "35885.09", "6.66", "20/09/2569-20/10/2569"},
	}
	fc := ForecastInput{FirstPeriod: "2026-01", LifeYears: 20,
		Years: map[int]YearPt{1: {D("400800"), D("1097609.00")}}, Overrides: map[int]OvPt{}}
	start, _ := ParseDate("2025-12-21")
	prev := TouZero()
	var prevDate *time.Time
	var sumKwh, sumAmount Dec
	for i, r := range readings {
		e := want[i]
		n := PeriodIndex("2026-01", r.period)
		latest := Tou{D(r.on), D(r.off), D(r.hol)}
		usage := ComputeMeterUsage(MeterUsageInput{Active: true, Latest: &latest, Previous: &prev})
		f := fc.Month(n)
		res := ComputeSitePeriod(SitePeriodInput{
			Meters:   []MeterIn{{"m", "WP079291", usage}},
			BaseRate: &base, PaidRate: &paid, Share: share, VatPct: Zero,
			Forecast: &ForecastPt{f.Kwh, f.Baht}, LowPct: D("50"), HighPct: D("150"),
		})
		rd, _ := ParseDate(r.date)
		rng := ReadRangeOf(n, start, prevDate, rd)
		if got := DateSlashTH(rng.Start) + "-" + DateSlashTH(rng.End); got != e.rng {
			t.Errorf("งวด %d ช่วง %s != %s", i+1, got, e.rng)
		}
		chk := func(name, got, w string) {
			if got != w {
				t.Errorf("งวด %d %s = %s, ต้องเป็น %s", i+1, name, got, w)
			}
		}
		if !res.Complete {
			t.Fatalf("งวด %d ไม่ complete: %v", i+1, res.Issues)
		}
		chk("kwh", res.TotalKwh.StringFixed(4), e.kwh)
		chk("base", res.BaseAmount.StringFixed(2), e.base)
		chk("amount", res.Amount.StringFixed(2), e.amount)
		if e.pea != "" {
			chk("pea", res.PeaShare.StringFixed(2), e.pea)
			chk("co", res.CompanyShare.StringFixed(2), e.co)
		}
		chk("fKwh", f.Kwh.StringFixed(4), "33400.0000")
		chk("fBaht", f.Baht.StringFixed(2), "91467.42")
		chk("dk", res.DiffKwh.StringFixed(4), D(e.dk).StringFixed(4))
		chk("db", res.DiffBaht.StringFixed(2), e.db)
		chk("dp", res.DiffPct.StringFixed(2), e.dp)
		sumKwh = sumKwh.Add(res.TotalKwh)
		sumAmount = sumAmount.Add(*res.Amount)
		prev = latest
		prevDate = &rd
	}
	if sumKwh.StringFixed(4) != "323043.0096" || sumAmount.StringFixed(2) != "859971.57" {
		t.Errorf("ยอดรวม %s / %s", sumKwh, sumAmount)
	}
}

func TestPeriodHelpers(t *testing.T) {
	s, _ := ParseDate("2025-12-21")
	if p := DefaultFirstPeriod(s); p != "2026-01" {
		t.Errorf("first period %s", p)
	}
	s, _ = ParseDate("2026-01-01")
	if p := DefaultFirstPeriod(s); p != "2026-01" {
		t.Errorf("first period 1 Jan %s", p)
	}
	if ContractYearOf(13) != 2 || ContractYearOf(12) != 1 || MonthInYearOf(13) != 1 {
		t.Error("contract year")
	}
	if got := ShiftPeriod("2026-01", -1); got != "2025-12" {
		t.Error(got)
	}
	d, _ := ParseDate("2026-02-01")
	if PeriodOfReadDate(d) != "2026-01" {
		t.Error("read date period")
	}
}

func TestNegativeAndReset(t *testing.T) {
	prev := Tou{D("100"), D("100"), D("100")}
	latest := Tou{D("50"), D("200"), D("200")}
	u := ComputeMeterUsage(MeterUsageInput{Active: true, Latest: &latest, Previous: &prev})
	if u.Status != MeterNegative || len(u.NegativeKeys) != 1 {
		t.Fatalf("%+v", u)
	}
	old := Tou{D("150"), D("150"), D("150")}
	ns := Tou{D("0"), D("0"), D("0")}
	u = ComputeMeterUsage(MeterUsageInput{Active: true, Latest: &latest, Previous: &prev, Reset: &ResetInput{&old, &ns}})
	if u.Status != MeterOK || u.Kwh.Sum().StringFixed(0) != "(150-100)*3+(50+200+200)" && u.Kwh.Sum().StringFixed(0) != "600" {
		t.Fatalf("%+v %v", u, u.Kwh)
	}
}
