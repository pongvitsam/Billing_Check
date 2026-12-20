// Package calc คือแกนคำนวณค่าจัดการพลังงาน (พอร์ตจาก src/lib/calc ของระบบเดิม)
// ใช้ decimal ทุกจุดที่เป็นเงินหรือหน่วย ห้ามใช้ float
package calc

import (
	"strings"

	"github.com/shopspring/decimal"
)

type Dec = decimal.Decimal

func init() {
	// ให้ใกล้เคียง decimal.js precision 40
	decimal.DivisionPrecision = 30
}

var Zero = decimal.Zero

// D แปลงข้อความเป็น Decimal (ว่าง/ผิดรูปแบบ = 0)
func D(s string) Dec {
	s = strings.TrimSpace(strings.ReplaceAll(s, ",", ""))
	if s == "" {
		return decimal.Zero
	}
	d, err := decimal.NewFromString(s)
	if err != nil {
		return decimal.Zero
	}
	return d
}

// DN แปลงเป็น *Dec (ว่าง = nil)
func DN(s string) *Dec {
	s = strings.TrimSpace(strings.ReplaceAll(s, ",", ""))
	if s == "" {
		return nil
	}
	d, err := decimal.NewFromString(s)
	if err != nil {
		return nil
	}
	return &d
}

func DI(n int64) Dec { return decimal.NewFromInt(n) }

// Round ปัดแบบ Excel ROUND (half away from zero)
func Round(v Dec, dp int32) Dec { return v.Round(dp) }

func Ptr(d Dec) *Dec { return &d }

// Str เก็บลงฐานข้อมูล/ส่งให้ฟอร์ม (nil = ว่าง)
func Str(d *Dec) string {
	if d == nil {
		return ""
	}
	return d.String()
}
