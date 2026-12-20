package calc

import (
	"fmt"
	"regexp"
	"strconv"
	"time"
)

// งวดการเรียกเก็บ (ปรับตามเอกสารจริง ดู docs/MAERIM_REFERENCE.md)
//  - ชื่องวด = เดือนของ (วันที่อ่านหน่วย − 1 วัน) (YYYY-MM ค.ศ.)
//  - งวดที่ n นับต่อเนื่องจาก firstPeriod ของสถานที่
//  - ปีสัญญาที่ = ceil(n / 12)
// ใช้วันที่แบบ UTC ล้วน (ไม่มีเวลา)

type Period = string

var periodRe = regexp.MustCompile(`^(\d{4})-(\d{2})$`)

func DateOnly(t time.Time) time.Time {
	t = t.UTC()
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

func Ymd(t time.Time) string { return t.UTC().Format("2006-01-02") }

func ParseDate(s string) (time.Time, bool) {
	if len(s) >= 10 {
		s = s[:10]
	}
	t, err := time.ParseInLocation("2006-01-02", s, time.UTC)
	return t, err == nil
}

func AddDays(t time.Time, n int) time.Time { return DateOnly(t).AddDate(0, 0, n) }

func daysInMonth(y, m0 int) int { return time.Date(y, time.Month(m0+2), 0, 0, 0, 0, 0, time.UTC).Day() }

func PeriodOf(t time.Time) Period {
	return fmt.Sprintf("%04d-%02d", t.UTC().Year(), int(t.UTC().Month()))
}

func ParsePeriod(p Period) (y, m int, err error) {
	g := periodRe.FindStringSubmatch(p)
	if g == nil {
		return 0, 0, fmt.Errorf("รูปแบบงวดไม่ถูกต้อง: %s", p)
	}
	y, _ = strconv.Atoi(g[1])
	m, _ = strconv.Atoi(g[2])
	return
}

func mustPeriod(p Period) (int, int) {
	y, m, _ := ParsePeriod(p)
	return y, m
}

func IsValidPeriod(p string) bool {
	g := periodRe.FindStringSubmatch(p)
	if g == nil {
		return false
	}
	m, _ := strconv.Atoi(g[2])
	return m >= 1 && m <= 12
}

func ShiftPeriod(p Period, months int) Period {
	y, m := mustPeriod(p)
	return PeriodOf(time.Date(y, time.Month(m+months), 1, 0, 0, 0, 0, time.UTC))
}

func MonthsBetween(a, b Period) int {
	ay, am := mustPeriod(a)
	by, bm := mustPeriod(b)
	return (by-ay)*12 + (bm - am)
}

// PeriodIndex งวดที่ n (1-based; ≤ 0 = ก่อนเริ่มให้บริการ)
func PeriodIndex(first, period Period) int { return MonthsBetween(first, period) + 1 }

func PeriodByIndex(first Period, index int) Period { return ShiftPeriod(first, index-1) }

func floorDiv(a, b int) int {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

func ContractYearOf(index int) int { return floorDiv(index-1, 12) + 1 }
func MonthInYearOf(index int) int {
	r := (index - 1) % 12
	if r < 0 {
		r += 12
	}
	return r + 1
}

// PeriodOfReadDate เดือนของวันสุดท้ายของช่วงอ่าน (= วันที่อ่านหน่วย − 1 วัน)
func PeriodOfReadDate(readDate time.Time) Period { return PeriodOf(AddDays(readDate, -1)) }

// DefaultReadDate วันที่อ่านตามปกติของงวด — อ่านวันที่ 1 = วันที่ 1 ของเดือนถัดไป
func DefaultReadDate(period Period, readDay int) time.Time {
	y, m := mustPeriod(period)
	if readDay <= 1 {
		return time.Date(y, time.Month(m+1), 1, 0, 0, 0, 0, time.UTC)
	}
	d := readDay
	if dm := daysInMonth(y, m-1); d > dm {
		d = dm
	}
	return time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
}

// DefaultFirstPeriod งวดที่ 1 ค่าตั้งต้น
func DefaultFirstPeriod(serviceStart time.Time) Period {
	s := DateOnly(serviceStart)
	day := s.Day()
	y := s.Year()
	m0 := int(s.Month()) // = เดือน 0-based ของเดือนถัดไป
	dim := daysInMonth(y+m0/12, m0%12)
	if day > dim {
		day = dim
	}
	firstRead := time.Date(y, time.Month(m0+1), day, 0, 0, 0, 0, time.UTC)
	return PeriodOfReadDate(firstRead)
}

type ReadRange struct{ Start, End time.Time }

// ReadRangeOf ช่วงเวลาที่อ่านหน่วย = (วันอ่านครั้งก่อน หรือวันเริ่มให้บริการ) → วันอ่านครั้งนี้ − 1
func ReadRangeOf(index int, serviceStart time.Time, prevRead *time.Time, readDate time.Time) ReadRange {
	start := DateOnly(serviceStart)
	if index > 1 && prevRead != nil {
		start = DateOnly(*prevRead)
	}
	return ReadRange{Start: start, End: AddDays(readDate, -1)}
}

var thMonths = []string{"ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."}
var ThMonthsFull = []string{"มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"}

func PeriodLabelTH(p Period, full bool) string {
	y, m := mustPeriod(p)
	names := thMonths
	if full {
		names = ThMonthsFull
	}
	return fmt.Sprintf("%s %d", names[m-1], y+543)
}

func DateTH(t *time.Time, full bool) string {
	if t == nil || t.IsZero() {
		return "-"
	}
	x := DateOnly(*t)
	names := thMonths
	if full {
		names = ThMonthsFull
	}
	return fmt.Sprintf("%d %s %d", x.Day(), names[x.Month()-1], x.Year()+543)
}

// DateTHShort เช่น "21 ต.ค. 69"
func DateTHShort(t *time.Time) string {
	if t == nil || t.IsZero() {
		return "-"
	}
	x := DateOnly(*t)
	return fmt.Sprintf("%d %s %02d", x.Day(), thMonths[x.Month()-1], (x.Year()+543)%100)
}

// DateSlashTH dd/mm/yyyy (พ.ศ.)
func DateSlashTH(t time.Time) string {
	x := DateOnly(t)
	return fmt.Sprintf("%02d/%02d/%d", x.Day(), int(x.Month()), x.Year()+543)
}

// DateSlashShortTH d/m/yy (พ.ศ. 2 หลัก)
func DateSlashShortTH(t time.Time) string {
	x := DateOnly(t)
	return fmt.Sprintf("%d/%d/%02d", x.Day(), int(x.Month()), (x.Year()+543)%100)
}

func YearBE(p Period) int { y, _ := mustPeriod(p); return y + 543 }

// MeterActiveIn มิเตอร์ใช้งานในงวดนี้หรือไม่
func MeterActiveIn(r ReadRange, installedAt time.Time, removedAt *time.Time) bool {
	if DateOnly(installedAt).After(r.End) {
		return false
	}
	if removedAt != nil && DateOnly(*removedAt).Before(r.Start) {
		return false
	}
	return true
}

func PeriodParts(p Period) (int, int) { return mustPeriod(p) }
