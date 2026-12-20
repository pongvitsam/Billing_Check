package calc

import "strings"

// Fmt จัดรูปแบบตัวเลขพร้อมคั่นหลักพัน (ปัด half-up)
func Fmt(v *Dec, dp int32, dash string) string {
	if v == nil {
		return dash
	}
	s := v.StringFixed(dp)
	neg := strings.HasPrefix(s, "-")
	if neg {
		s = s[1:]
	}
	i, f, _ := strings.Cut(s, ".")
	var b strings.Builder
	for n, c := range i {
		if n > 0 && (len(i)-n)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	out := b.String()
	if f != "" {
		out += "." + f
	}
	if neg {
		out = "-" + out
	}
	return out
}

func Kwh(v *Dec) string  { return Fmt(v, 4, "-") }
func Baht(v *Dec) string { return Fmt(v, 2, "-") }
func Pct(v *Dec, dp int32) string {
	if v == nil {
		return "-"
	}
	return Fmt(v, dp, "-") + "%"
}
