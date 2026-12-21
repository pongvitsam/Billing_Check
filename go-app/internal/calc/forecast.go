package calc

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// ประมาณการตามข้อเสนอโครงการ — กรอกเป็น "รายปีสัญญา"; รายเดือน = รายปี ÷ 12 (หน่วยปัด 4, บาทปัด 2) เว้นแต่มี override

type YearPt struct{ Kwh, Baht Dec }
type OvPt struct {
	Kwh  Dec
	Baht *Dec
}

type ForecastInput struct {
	FirstPeriod Period
	LifeYears   int // จำนวนปีเต็ม
	LifeMonths  int // เดือนส่วนเกิน (0-11) เช่น 20 ปี 6 เดือน
	Years       map[int]YearPt
	Overrides   map[int]OvPt
}

type ForecastMonth struct {
	MonthNo, ContractYear, MonthInYear int
	Period                             Period
	Kwh, Baht                          *Dec
	Source                             string // year | override | none
}

func (f *ForecastInput) Month(n int) *ForecastMonth {
	if n < 1 || n > f.TotalMonths() {
		return nil
	}
	cy := ContractYearOf(n)
	m := &ForecastMonth{MonthNo: n, Period: PeriodByIndex(f.FirstPeriod, n), ContractYear: cy, MonthInYear: MonthInYearOf(n), Source: "none"}
	y, hasY := f.Years[cy]
	ov, hasOv := f.Overrides[n]
	var yk, yb *Dec
	if hasY {
		k := Round(y.Kwh.Div(DI(12)), 4)
		b := Round(y.Baht.Div(DI(12)), 2)
		yk, yb = &k, &b
	}
	switch {
	case hasOv:
		k := ov.Kwh
		m.Kwh = &k
		m.Baht = ov.Baht
		if m.Baht == nil {
			m.Baht = yb
		}
		m.Source = "override"
	case hasY:
		m.Kwh, m.Baht, m.Source = yk, yb, "year"
	}
	return m
}

func (f *ForecastInput) Table() []*ForecastMonth {
	var rows []*ForecastMonth
	for n := 1; n <= f.TotalMonths(); n++ {
		rows = append(rows, f.Month(n))
	}
	return rows
}

type FilledYear struct {
	YearNo    int
	Kwh, Baht Dec
}

// FillByDegradation ปีที่ N = ปีแรก × (1 − อัตราเสื่อม)^(N − 1)
func FillByDegradation(y1 YearPt, degPct Dec, life int) []FilledYear {
	var out []FilledYear
	for n := 1; n <= life; n++ {
		factor := DI(1).Sub(degPct.Div(DI(100))).Pow(DI(int64(n - 1)))
		out = append(out, FilledYear{n, Round(y1.Kwh.Mul(factor), 4), Round(y1.Baht.Mul(factor), 2)})
	}
	return out
}

var monthRangeRe = regexp.MustCompile(`^(\d+)\s*(?:-\s*(\d+))?$`)

// ParseMonthRange "1-3" หรือ "4-12, 15" → รายการ monthNo
func ParseMonthRange(text string, max int) ([]int, error) {
	set := map[int]bool{}
	for _, part := range strings.Split(text, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		g := monthRangeRe.FindStringSubmatch(part)
		if g == nil {
			return nil, fmt.Errorf("ช่วงเดือนไม่ถูกต้อง: %s", part)
		}
		a, _ := strconv.Atoi(g[1])
		b := a
		if g[2] != "" {
			b, _ = strconv.Atoi(g[2])
		}
		if a < 1 || b > max || a > b {
			return nil, fmt.Errorf("ช่วงเดือนต้องอยู่ระหว่าง 1-%d: %s", max, part)
		}
		for i := a; i <= b; i++ {
			set[i] = true
		}
	}
	var out []int
	for k := range set {
		out = append(out, k)
	}
	sort.Ints(out)
	return out, nil
}

// TotalMonths จำนวนงวดทั้งสัญญา = ปี×12 + เดือนส่วนเกิน
func (f *ForecastInput) TotalMonths() int { return f.LifeYears*12 + f.LifeMonths }

// ContractYearCount จำนวน "ปีสัญญา" ในตารางประมาณการ (ปีสุดท้ายอาจไม่เต็มปี)
func ContractYearCount(years, months int) int {
	if months > 0 {
		return years + 1
	}
	return years
}
