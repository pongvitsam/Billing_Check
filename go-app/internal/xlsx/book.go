// Package xlsx สร้างไฟล์ Excel (ใบสรุปรายเดือน / สรุปโครงการ / ประมาณการ / แม่แบบนำเข้า) ด้วย excelize
// พอร์ตจาก src/lib/excel.ts
package xlsx

import (
	"strconv"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/xuri/excelize/v2"
)

const (
	N4 = "#,##0.0000"
	N2 = "#,##0.00"
)

type book struct {
	f      *excelize.File
	styles map[string]int
}

func newBook() *book {
	f := excelize.NewFile()
	_ = f.SetDocProps(&excelize.DocProperties{Creator: "Billing Check"})
	return &book{f: f, styles: map[string]int{}}
}

// Bytes เขียนเป็นไฟล์ .xlsx (ลบชีตตั้งต้นที่ excelize สร้างให้ก่อน)
func (b *book) bytes() ([]byte, error) {
	_ = b.f.DeleteSheet("Sheet1")
	b.f.SetActiveSheet(0)
	buf, err := b.f.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

type sheet struct {
	b    *book
	name string
	rows int
}

func (b *book) sheet(name string) *sheet {
	_, _ = b.f.NewSheet(name)
	return &sheet{b: b, name: name}
}

func (s *sheet) widths(w ...float64) {
	for i, x := range w {
		c, _ := excelize.ColumnNumberToName(i + 1)
		_ = s.b.f.SetColWidth(s.name, c, c, x)
	}
}

func repeatW(n int, w float64) []float64 {
	o := make([]float64, n)
	for i := range o {
		o[i] = w
	}
	return o
}

type ropt struct {
	Bold, Header, Border bool
	Size                 float64
	Fmt                  map[int]string // คอลัมน์ (เริ่ม 1) → รูปแบบตัวเลข
}

func (b *book) style(o ropt, numFmt string) int {
	key := strconv.FormatBool(o.Bold) + strconv.FormatBool(o.Header) + strconv.FormatBool(o.Border) + strconv.FormatFloat(o.Size, 'f', 1, 64) + "|" + numFmt
	if id, ok := b.styles[key]; ok {
		return id
	}
	st := &excelize.Style{}
	if o.Bold || o.Header || o.Size > 0 {
		st.Font = &excelize.Font{Bold: o.Bold || o.Header, Size: o.Size}
	}
	if o.Border || o.Header {
		for _, side := range []string{"left", "right", "top", "bottom"} {
			st.Border = append(st.Border, excelize.Border{Type: side, Color: "000000", Style: 1})
		}
	}
	if o.Header {
		st.Fill = excelize.Fill{Type: "pattern", Color: []string{"EDE9FE"}, Pattern: 1}
		st.Alignment = &excelize.Alignment{Horizontal: "center", Vertical: "center", WrapText: true}
	}
	if numFmt != "" {
		nf := numFmt
		st.CustomNumFmt = &nf
	}
	id, err := b.f.NewStyle(st)
	if err != nil {
		id = 0
	}
	b.styles[key] = id
	return id
}

// add เพิ่มแถวถัดไป (nil = เซลล์ว่าง) คืนเลขแถว
func (s *sheet) add(vals []any, o ropt) int {
	s.rows++
	r := s.rows
	for i, v := range vals {
		cell, _ := excelize.CoordinatesToCellName(i+1, r)
		if v != nil {
			_ = s.b.f.SetCellValue(s.name, cell, v)
		}
		nf := o.Fmt[i+1]
		if o.Bold || o.Header || o.Border || o.Size > 0 || nf != "" {
			_ = s.b.f.SetCellStyle(s.name, cell, cell, s.b.style(o, nf))
		}
	}
	return r
}

func (s *sheet) freeze(ySplit int) {
	cell, _ := excelize.CoordinatesToCellName(1, ySplit+1)
	_ = s.b.f.SetPanes(s.name, &excelize.Panes{Freeze: true, YSplit: ySplit, TopLeftCell: cell, ActivePane: "bottomLeft"})
}

// num แปลง Decimal เป็นตัวเลขของ Excel (nil → เซลล์ว่าง)
func num(d *calc.Dec) any {
	if d == nil {
		return nil
	}
	f, err := strconv.ParseFloat(d.String(), 64)
	if err != nil {
		return nil
	}
	return f
}

func numv(d calc.Dec) any { return num(&d) }

// frac Decimal ร้อยละ → เศษส่วน (สำหรับรูปแบบ 0.00%)
func frac(d *calc.Dec) any {
	if d == nil {
		return nil
	}
	x := d.Div(calc.DI(100))
	return num(&x)
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func trimNo(s string) string {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	return strings.TrimLeft(s[i:], " ")
}
