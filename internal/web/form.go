package web

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"net/http"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

// ตัวช่วยอ่านฟอร์ม (POST) — ข้อผิดพลาดสะสมใน errs เพื่อแสดงทีเดียว

type Form struct {
	R    *http.Request
	Errs []string
}

func NewForm(r *http.Request) *Form {
	_ = r.ParseMultipartForm(32 << 20)
	return &Form{R: r}
}

func (f *Form) Str(k string) string { return strings.TrimSpace(f.R.FormValue(k)) }
func (f *Form) Raw(k string) string { return f.R.FormValue(k) }
func (f *Form) Has(k string) bool   { _, ok := f.R.Form[k]; return ok }
func (f *Form) Bool(k string) bool {
	v := f.R.FormValue(k)
	return v == "on" || v == "true" || v == "1"
}
func (f *Form) Err(format string, a ...any) { f.Errs = append(f.Errs, fmt.Sprintf(format, a...)) }
func (f *Form) OK() bool                    { return len(f.Errs) == 0 }
func (f *Form) Message() string             { return strings.Join(f.Errs, " · ") }

func (f *Form) Int(k, label string, def int) int {
	v := f.Str(k)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		f.Err("%s: ต้องเป็นจำนวนเต็ม", label)
		return def
	}
	return n
}

var numRe = regexp.MustCompile(`^-?\d+(\.\d+)?$`)

type DecOpts struct {
	Required bool
	Min      *float64
	DP       int // 0 = ไม่จำกัด
	AllowNeg bool
}

// Dec อ่านเลขทศนิยม (ตัดเครื่องหมายจุลภาค) — ว่าง = nil
func (f *Form) Dec(k, label string, o DecOpts) *calc.Dec {
	v := strings.ReplaceAll(f.Str(k), ",", "")
	if v == "" {
		if o.Required {
			f.Err("%s: ต้องกรอก", label)
		}
		return nil
	}
	if !numRe.MatchString(v) {
		f.Err("%s: ต้องเป็นตัวเลข (%s)", label, v)
		return nil
	}
	if o.DP > 0 {
		if i := strings.IndexByte(v, '.'); i >= 0 && len(v)-i-1 > o.DP {
			f.Err("%s: ทศนิยมไม่เกิน %d ตำแหน่ง", label, o.DP)
			return nil
		}
	}
	d := calc.D(v)
	if d.IsNegative() && !o.AllowNeg {
		f.Err("%s: ห้ามติดลบ", label)
		return nil
	}
	if o.Min != nil && d.LessThan(calc.D(fmt.Sprint(*o.Min))) {
		f.Err("%s: ต้องไม่น้อยกว่า %v", label, *o.Min)
		return nil
	}
	return &d
}

// Date อ่านวันที่ YYYY-MM-DD — ว่าง = nil
func (f *Form) Date(k, label string) *time.Time {
	v := f.Str(k)
	if v == "" {
		return nil
	}
	t, ok := calc.ParseDate(v)
	if !ok {
		f.Err("%s: รูปแบบวันที่ไม่ถูกต้อง", label)
		return nil
	}
	return &t
}
