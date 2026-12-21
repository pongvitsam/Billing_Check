package web

import (
	"fmt"
	"html/template"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
	"github.com/pongvitsam/Billing_Check/internal/service"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

func init() {
	extraRoutes = append(extraRoutes, func(s *Server) {
		s.mux.HandleFunc("GET /forecast", s.Auth(s.forecastPage))
	})
}

type fcYear struct {
	YearNo   int
	From, To string
	FKwh     *calc.Dec
	FBaht    *calc.Dec
	Months   int
	Kwh      calc.Dec
	Amount   calc.Dec
	DiffPct  *calc.Dec
}

type fcRow struct {
	MonthNo, ContractYear             int
	Period, Source                    string
	FKwh, FBaht                       *calc.Dec
	HasActual                         bool
	Kwh, BaseAmount, DiffKwh, DiffPct *calc.Dec
}

func (s *Server) forecastPage(w http.ResponseWriter, r *http.Request, u *store.User) {
	sel := s.ResolveSelection(r, "latest")
	data := map[string]any{"Sel": sel}
	if sel.SiteID != "" {
		year := 0
		if v, err := strconv.Atoi(r.URL.Query().Get("year")); err == nil {
			year = v
		}
		ctx, err := service.LoadSiteCtx(s.St, sel.SiteID)
		if err != nil {
			s.Fail(w, r, u, err)
			return
		}
		s.fillForecastData(data, ctx, sel, year)
	}
	s.Render(w, r, u, "forecast", "ตารางประมาณการตลอดอายุโครงการ เทียบผลจริง", "/forecast", data)
}

func (s *Server) fillForecastData(data map[string]any, ctx *service.Ctx, sel Selection, year int) {
	table := ctx.Forecast.Table()
	rows := make([]fcRow, len(table))
	results := make([]*calc.SitePeriodResult, len(table))
	for i, f := range table {
		ev := service.EvaluateSite(ctx, f.Period, service.EvalOpts{SkipAverage: true})
		row := fcRow{MonthNo: f.MonthNo, ContractYear: f.ContractYear, Period: f.Period, FKwh: f.Kwh, FBaht: f.Baht}
		switch f.Source {
		case "override":
			row.Source = "override"
		case "year":
			row.Source = "รายปี÷12"
		default:
			row.Source = "ไม่มี"
		}
		if ev.Result.Complete {
			res := ev.Result
			results[i] = &res
			row.HasActual = true
			tk := res.TotalKwh
			row.Kwh, row.BaseAmount, row.DiffKwh, row.DiffPct = &tk, res.BaseAmount, res.DiffKwh, res.DiffPct
		}
		rows[i] = row
	}
	life := ctx.Project.YearCount()
	years := make([]fcYear, life)
	for i := 0; i < life; i++ {
		y := fcYear{YearNo: i + 1}
		var fElapsed calc.Dec
		for m := i * 12; m < (i+1)*12 && m < len(table); m++ {
			if m == i*12 {
				y.From = table[m].Period
			}
			y.To = table[m].Period
			if results[m] != nil {
				y.Months++
				y.Kwh = y.Kwh.Add(results[m].TotalKwh)
				if results[m].Amount != nil {
					y.Amount = y.Amount.Add(*results[m].Amount)
				}
				if table[m].Kwh != nil {
					fElapsed = fElapsed.Add(*table[m].Kwh)
				}
			}
		}
		if fy, ok := ctx.Forecast.Years[i+1]; ok {
			k, b := fy.Kwh, fy.Baht
			y.FKwh, y.FBaht = &k, &b
		}
		if fElapsed.IsPositive() {
			d := y.Kwh.Sub(fElapsed).Div(fElapsed).Mul(calc.DI(100))
			y.DiffPct = &d
		}
		years[i] = y
	}
	current := 1
	for i := len(rows) - 1; i >= 0; i-- {
		if rows[i].HasActual {
			current = rows[i].ContractYear
			break
		}
	}
	selYear := current
	if year >= 1 && year <= life {
		selYear = year
	}
	var yLabels, mLabels []string
	var yAct, yFc, mAct, mFc []*float64
	for _, y := range years {
		yLabels = append(yLabels, fmt.Sprintf("ปี %d", y.YearNo))
		var a, f *float64
		if y.Months > 0 {
			v, _ := y.Kwh.Round(0).Float64()
			a = &v
		}
		if y.FKwh != nil && y.FKwh.IsPositive() {
			v, _ := y.FKwh.Float64()
			f = &v
		}
		yAct, yFc = append(yAct, a), append(yFc, f)
	}
	for _, rw := range rows {
		if rw.ContractYear != selYear {
			continue
		}
		mLabels = append(mLabels, fcShortPeriod(rw.Period))
		var a, f *float64
		if rw.Kwh != nil {
			v, _ := rw.Kwh.Float64()
			a = &v
		}
		if rw.FKwh != nil && rw.FKwh.IsPositive() {
			v, _ := rw.FKwh.Float64()
			f = &v
		}
		mAct, mFc = append(mAct, a), append(mFc, f)
	}
	data["Site"] = ctx.Site
	data["Project"] = ctx.Project
	data["Life"] = life
	data["LifeText"] = pjLifeText(ctx.Project.LifeYears, ctx.Project.LifeMonths)
	data["NMonths"] = len(table)
	data["FirstPeriodTH"] = calc.PeriodLabelTH(ctx.Site.FirstPeriod, false)
	data["Years"] = years
	data["Rows"] = rows
	data["SelYear"] = selYear
	data["YearChart"] = fcChartSVG("", yLabels, yAct, yFc, 4)
	data["MonthChart"] = fcChartSVG("", mLabels, mAct, mFc, 12)
}

// fcShortPeriod "2026-01" → "ม.ค. 69"
func fcShortPeriod(p string) string {
	f := strings.Fields(calc.PeriodLabelTH(p, false))
	if len(f) == 2 && len(f[1]) == 4 {
		return f[0] + " " + f[1][2:]
	}
	return calc.PeriodLabelTH(p, false)
}

const (
	fcActualColor   = "#2a78d6"
	fcForecastColor = "#eb6834"
)

func fcNice(max float64) (step float64, top float64) {
	if max <= 0 {
		return 1, 5
	}
	raw := max / 5
	mag := math.Pow(10, math.Floor(math.Log10(raw)))
	n := raw / mag
	var m float64
	switch {
	case n <= 1:
		m = 1
	case n <= 2:
		m = 2
	case n <= 2.5:
		m = 2.5
	case n <= 5:
		m = 5
	default:
		m = 10
	}
	step = m * mag
	top = math.Ceil(max/step) * step
	return
}

func fcInt(v float64) string {
	s := strconv.FormatFloat(math.Round(v), 'f', 0, 64)
	neg := strings.HasPrefix(s, "-")
	s = strings.TrimPrefix(s, "-")
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	if neg {
		return "-" + b.String()
	}
	return b.String()
}

func fcDec2(v float64) string {
	return calc.Fmt(calc.Ptr(calc.D(strconv.FormatFloat(v, 'f', 4, 64))), 4, "-")
}

// fcChartSVG กราฟแท่ง (ผลิตได้จริง) + เส้น (ประมาณการ) เป็น SVG ล้วน
func fcChartSVG(title string, labels []string, actual, forecast []*float64, _ int) template.HTML {
	const W, H = 640.0, 300.0
	const ml, mr, mt, mb = 74.0, 12.0, 26.0, 46.0
	n := len(labels)
	max := 0.0
	hasAny := false
	for i := 0; i < n; i++ {
		for _, p := range []*float64{actual[i], forecast[i]} {
			if p != nil {
				hasAny = true
				if *p > max {
					max = *p
				}
			}
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, `<svg viewBox="0 0 %.0f %.0f" class="fc-chart" role="img" aria-label="%s" xmlns="http://www.w3.org/2000/svg">`, W, H, template.HTMLEscapeString(title))
	if !hasAny || n == 0 {
		fmt.Fprintf(&b, `<text x="%.0f" y="%.0f" text-anchor="middle" fill="#6b7280" font-size="13">ยังไม่มีข้อมูล</text></svg>`, W/2, H/2)
		return template.HTML(b.String())
	}
	step, top := fcNice(max)
	pw, ph := W-ml-mr, H-mt-mb
	y := func(v float64) float64 { return mt + ph - v/top*ph }
	// เส้นกริด + แกน Y
	for t := 0.0; t <= top+step/2; t += step {
		yy := y(t)
		fmt.Fprintf(&b, `<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="#e5e7eb"/>`, ml, yy, W-mr, yy)
		fmt.Fprintf(&b, `<text x="%.1f" y="%.1f" text-anchor="end" font-size="11" fill="#6b7280">%s</text>`, ml-6, yy+4, fcInt(t))
	}
	fmt.Fprintf(&b, `<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="#d1d5db"/>`, ml, mt+ph, W-mr, mt+ph)
	gw := pw / float64(n)
	bw := gw * 0.62
	if bw > 34 {
		bw = 34
	}
	every := 1
	if n > 14 {
		every = 2
	}
	var line []string
	for i := 0; i < n; i++ {
		cx := ml + gw*(float64(i)+0.5)
		if actual[i] != nil && *actual[i] > 0 {
			v := *actual[i]
			fmt.Fprintf(&b, `<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="3" fill="%s" stroke="#fff" stroke-width="1"><title>%s — ผลิตได้จริง %s kWh</title></rect>`,
				cx-bw/2, y(v), bw, mt+ph-y(v), fcActualColor, template.HTMLEscapeString(labels[i]), fcDec2(v))
		}
		if i%every == 0 {
			fmt.Fprintf(&b, `<text x="%.1f" y="%.1f" text-anchor="middle" font-size="10" fill="#6b7280">%s</text>`, cx, mt+ph+16, template.HTMLEscapeString(labels[i]))
		}
		if forecast[i] != nil {
			line = append(line, fmt.Sprintf("%.1f,%.1f", cx, y(*forecast[i])))
		}
	}
	if len(line) > 1 {
		fmt.Fprintf(&b, `<polyline points="%s" fill="none" stroke="%s" stroke-width="2"/>`, strings.Join(line, " "), fcForecastColor)
	}
	for i := 0; i < n; i++ {
		if forecast[i] != nil {
			cx := ml + gw*(float64(i)+0.5)
			fmt.Fprintf(&b, `<circle cx="%.1f" cy="%.1f" r="3.5" fill="%s" stroke="#fff" stroke-width="1.5"><title>%s — ประมาณการ %s kWh</title></circle>`,
				cx, y(*forecast[i]), fcForecastColor, template.HTMLEscapeString(labels[i]), fcDec2(*forecast[i]))
		}
	}
	// คำอธิบายสี
	fmt.Fprintf(&b, `<rect x="%.1f" y="6" width="10" height="10" rx="2" fill="%s"/><text x="%.1f" y="15" font-size="11" fill="#374151">ผลิตได้จริง</text>`, ml, fcActualColor, ml+14)
	fmt.Fprintf(&b, `<line x1="%.1f" y1="11" x2="%.1f" y2="11" stroke="%s" stroke-width="2"/><circle cx="%.1f" cy="11" r="3.5" fill="%s"/><text x="%.1f" y="15" font-size="11" fill="#374151">ประมาณการ</text>`,
		ml+96, ml+116, fcForecastColor, ml+106, fcForecastColor, ml+122)
	b.WriteString(`</svg>`)
	return template.HTML(b.String())
}
