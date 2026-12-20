package store

import (
	"bytes"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/xuri/excelize/v2"
)

// ImportColumns หัวคอลัมน์ของแม่แบบนำเข้า (ลำดับตายตัว: คอลัมน์ 1–9)
var ImportColumns = []string{
	"เลขมิเตอร์",
	"งวด (YYYY-MM)",
	"วันที่อ่าน (YYYY-MM-DD)",
	"Rate A ล่าสุด",
	"Rate B ล่าสุด",
	"Rate C ล่าสุด",
	"เลขเอกสารบริษัท",
	"หน่วยรวมตามบริษัท",
	"ค่าจัดการตามบริษัท",
}

var (
	reYMD     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	reYMDPre  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)
	reMonthBE = regexp.MustCompile(`^(\d{1,2})/(\d{4})$`)
)

func normPeriod(s string) string {
	t := strings.TrimSpace(s)
	if calc.IsValidPeriod(t) {
		return t
	}
	if reYMDPre.MatchString(t) {
		return t[:7]
	}
	if g := reMonthBE.FindStringSubmatch(t); g != nil { // 10/2569 หรือ 10/2026
		y, _ := strconv.Atoi(g[2])
		if y > 2400 {
			y -= 543
		}
		return fmt.Sprintf("%04d-%s", y, padLeft(g[1], 2))
	}
	return t
}

func padLeft(s string, n int) string {
	for len(s) < n {
		s = "0" + s
	}
	return s
}

// cellText ค่าในเซลล์เป็นข้อความ — ตัวเลขแสดงแบบ JS String(double) (สั้นที่สุดที่อ่านกลับได้เท่าเดิม)
func cellNumText(raw string) string {
	t := strings.TrimSpace(raw)
	if t == "" {
		return ""
	}
	if f, err := strconv.ParseFloat(t, 64); err == nil && !strings.ContainsAny(t, "eE") {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return t
}

// ParseImportWorkbook อ่านชีตแรกของไฟล์ .xlsx (แถว 1 = หัวตาราง) — แถวที่ไม่มีเลขมิเตอร์ข้าม
func ParseImportWorkbook(data []byte) ([]ImportRow, error) {
	f, err := excelize.OpenReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return nil, errors.New("ไม่พบชีตในไฟล์")
	}
	all, err := f.GetRows(sheets[0], excelize.Options{RawCellValue: true})
	if err != nil {
		return nil, err
	}
	var rows []ImportRow
	for i, cells := range all {
		if i == 0 {
			continue
		}
		c := func(n int) string {
			if n-1 < len(cells) {
				return strings.TrimSpace(cells[n-1])
			}
			return ""
		}
		meterNo := strings.ToUpper(c(1))
		if meterNo == "" {
			continue
		}
		readDate := c(3)
		// วันที่แบบ serial ของ Excel (เซลล์ชนิดวันที่)
		if readDate != "" && !reYMD.MatchString(readDate) {
			if serial, err := strconv.ParseFloat(readDate, 64); err == nil && serial >= 1 {
				if t, err := excelize.ExcelDateToTime(serial, false); err == nil {
					readDate = t.Format("2006-01-02")
				}
			}
		}
		if readDate != "" && !reYMD.MatchString(readDate) {
			readDate = ""
		}
		per := c(2)
		if per != "" {
			if serial, err := strconv.ParseFloat(per, 64); err == nil && serial > 30000 {
				if t, err := excelize.ExcelDateToTime(serial, false); err == nil {
					per = t.Format("2006-01-02")
				}
			}
		}
		if per == "" && readDate != "" {
			if d, ok := calc.ParseDate(readDate); ok {
				per = calc.PeriodOfReadDate(d)
			}
		}
		num := func(n int) string { return strings.ReplaceAll(cellNumText(strings.ReplaceAll(c(n), ",", "")), ",", "") }
		rows = append(rows, ImportRow{
			Line:          i + 1,
			MeterNo:       meterNo,
			Period:        normPeriod(per),
			ReadDate:      readDate,
			On:            num(4),
			Off:           num(5),
			Hol:           num(6),
			DocNo:         c(7),
			CompanyKwh:    num(8),
			CompanyAmount: num(9),
		})
	}
	return rows, nil
}
