package store

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

// ข้อมูลตั้งต้น (พอร์ตจาก prisma/seed.ts): โครงการ กปภ. ระยะ 1–2 จาก PEA NEXUS + ตัวอย่างจริงสถานีผลิตน้ำแม่ริม งวด 1–10
// รันซ้ำได้ — ของที่มีอยู่แล้วไม่ถูกเขียนทับ

//go:embed seed-data/pea-nexus-pwa.json
var seedPWAJSON []byte

type seedRow struct {
	Phase     string `json:"phase"`
	Site      string `json:"site"`
	StartDate string `json:"start_date"`
	Kwp       string `json:"kwp"`
	Duration  string `json:"duration_years"`
	MeterNo   string `json:"meter_no"`
	PeaRegion string `json:"pea_region"`
	Company   string `json:"company"`
}

type seedProject struct{ Code, Name, ContractNo, CustomerContractNo string }

var seedProjects = map[string]seedProject{
	"กปภ.เฟส 1": {"PWA-P1", "กปภ. ระยะที่ 1", "", ""},
	"กปภ. เฟส2": {"PWA-P2", "กปภ. ระยะที่ 2", "PEA(EMD)-03/2024", "ธพ.(บล) 20/2566"},
}

// ค่าจากเอกสารจริงสถานีผลิตน้ำแม่ริม (เหมือน src/lib/calc/fixtures/maerim.ts)
const (
	maerimMeterNo = "WP079291"
	seedBaseOn    = "4.1839"
	seedBaseOff   = "2.6037"
	seedBaseHol   = "2.6037"
	seedPaidOn    = "3.1379"
	seedPaidOff   = "1.9528"
	seedPaidHol   = "1.9528"
	seedSharePea  = "13.55"
	seedShareCo   = "86.45"
	seedYear1Kwh  = "400800"
	seedYear1Baht = "1097609.00"
)

type maerimReading struct{ Period, ReadDate, On, Off, Hol string }

var maerimReadings = []maerimReading{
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

type maerimExpect struct{ Kwh, Amount string }

var maerimExpected = []maerimExpect{
	{"34791.8477", "92542.90"}, {"32952.6303", "90700.11"}, {"34522.2288", "94091.65"}, {"36260.2366", "91789.52"}, {"36102.1202", "95938.16"},
	{"29110.0827", "77730.93"}, {"26549.1552", "70844.24"}, {"28984.4416", "74245.28"}, {"28145.1603", "76574.61"}, {"35625.1062", "95514.17"},
}

// seedThaiDate วันที่ใน PEA NEXUS เก็บเป็น UTC (17:00Z = เที่ยงคืนเวลาไทย) → วันที่ไทย
func seedThaiDate(iso string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339, iso)
	if err != nil {
		return time.Time{}, err
	}
	t = t.Add(7 * time.Hour)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC), nil
}

// SeedPWA นำเข้าข้อมูลตั้งต้นทั้งหมดใน transaction เดียว — คืนข้อความสรุป
func SeedPWA(st *Store) (summary string, err error) {
	var rows []seedRow
	if err := json.Unmarshal(seedPWAJSON, &rows); err != nil {
		return "", fmt.Errorf("อ่านไฟล์ข้อมูลตั้งต้นไม่ได้: %w", err)
	}
	var newProjects, newSites, newMeters, newReadings, newBills int
	var lines []string
	err = st.Tx(func(tx *sql.Tx) error {
		now := Now()
		for _, kv := range [][2]string{{"anomaly_low_pct", "50"}, {"anomaly_high_pct", "150"}} {
			if _, e := tx.Exec(`INSERT OR IGNORE INTO settings(key, value) VALUES (?,?)`, kv[0], kv[1]); e != nil {
				return e
			}
		}
		// จัดกลุ่มตามระยะ (คงลำดับที่พบ)
		var phases []string
		byPhase := map[string][]seedRow{}
		for _, r := range rows {
			if _, ok := byPhase[r.Phase]; !ok {
				phases = append(phases, r.Phase)
			}
			byPhase[r.Phase] = append(byPhase[r.Phase], r)
		}
		for _, phase := range phases {
			meta, ok := seedProjects[phase]
			if !ok {
				continue
			}
			list := byPhase[phase]
			var start time.Time
			for _, r := range list {
				d, e := seedThaiDate(r.StartDate)
				if e != nil {
					return e
				}
				if start.IsZero() || d.Before(start) {
					start = d
				}
			}
			life := 20
			if n := calc.D(list[0].Duration); n.IsPositive() {
				life = int(n.IntPart())
			}
			var pid string
			e := tx.QueryRow(`SELECT id FROM projects WHERE code=?`, meta.Code).Scan(&pid)
			if errors.Is(e, sql.ErrNoRows) {
				pid = NewID()
				if _, e := tx.Exec(`INSERT INTO projects(id, code, name, full_name, contract_no, customer_contract_no, company, customer, pea_nexus_phase, project_type, forecast_basis, company_share_method, life_years, created_at, updated_at)
					VALUES (?,?,?,?,?,?,?,?,?,'nationwide','fee','remainder',?,?,?)`,
					pid, meta.Code, meta.Name, "โครงการจัดการพลังงานไฟฟ้าจากระบบผลิตไฟฟ้าพลังงานแสงอาทิตย์ที่ติดตั้งบนหลังคา (Solar Rooftop) การประปาส่วนภูมิภาค",
					meta.ContractNo, meta.CustomerContractNo, list[0].Company, "การประปาส่วนภูมิภาค", phase, life, now, now); e != nil {
					return e
				}
				newProjects++
			} else if e != nil {
				return e
			}
			var n int
			_ = tx.QueryRow(`SELECT COUNT(*) FROM project_terms WHERE project_id=?`, pid).Scan(&n)
			if n == 0 {
				if _, e := tx.Exec(`INSERT INTO project_terms(id, project_id, effective_from, pea_share_pct, company_share_pct, note, created_at) VALUES (?,?,?,?,?,'',?)`,
					NewID(), pid, calc.Ymd(start), seedSharePea, seedShareCo, now); e != nil {
					return e
				}
			}
			_ = tx.QueryRow(`SELECT COUNT(*) FROM project_rates WHERE project_id=?`, pid).Scan(&n)
			if n == 0 {
				if _, e := tx.Exec(`INSERT INTO project_rates(id, project_id, effective_from, base_on_peak, base_off_peak, base_holiday, paid_on_peak, paid_off_peak, paid_holiday, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
					NewID(), pid, calc.Ymd(start), seedBaseOn, seedBaseOff, seedBaseHol, seedPaidOn, seedPaidOff, seedPaidHol, "ส่วนลด 25% (ค่าตัวอย่างจากเอกสาร)", now); e != nil {
					return e
				}
			}
			// สถานที่ → มิเตอร์
			var siteOrder []string
			bySite := map[string][]seedRow{}
			for _, r := range list {
				if _, ok := bySite[r.Site]; !ok {
					siteOrder = append(siteOrder, r.Site)
				}
				bySite[r.Site] = append(bySite[r.Site], r)
			}
			order := 0
			for _, name := range siteOrder {
				ms := bySite[name]
				order += 10
				serviceStart, e := seedThaiDate(ms[0].StartDate)
				if e != nil {
					return e
				}
				var sid string
				e = tx.QueryRow(`SELECT id FROM sites WHERE project_id=? AND name=?`, pid, name).Scan(&sid)
				if errors.Is(e, sql.ErrNoRows) {
					sid = NewID()
					var kwp any
					if ms[0].Kwp != "" {
						kwp = calc.D(ms[0].Kwp).String()
					}
					if _, e := tx.Exec(`INSERT INTO sites(id, project_id, code, name, pea_region, kwp, tariff_type, service_start, first_period, read_day, sort_order, created_at, updated_at)
						VALUES (?,?,'',?,?,?,'3.2.2',?,?,?,?,?,?)`, sid, pid, name, ms[0].PeaRegion, kwp, calc.Ymd(serviceStart), calc.DefaultFirstPeriod(serviceStart), serviceStart.Day(), order, now, now); e != nil {
						return e
					}
					newSites++
				} else if e != nil {
					return e
				}
				for _, m := range ms {
					no := strings.TrimSpace(m.MeterNo)
					var x string
					if tx.QueryRow(`SELECT id FROM meters WHERE meter_no=?`, no).Scan(&x) == nil {
						continue
					}
					if _, e := tx.Exec(`INSERT INTO meters(id, site_id, meter_no, name, installed_at, init_on_peak, init_off_peak, init_holiday, sort_order, notes, created_at, updated_at) VALUES (?,?,?,'',?,'0','0','0',100,'',?,?)`,
						NewID(), sid, no, calc.Ymd(serviceStart), now, now); e != nil {
						return e
					}
					newMeters++
				}
			}
			lines = append(lines, fmt.Sprintf("%s: %d สถานที่, %d มิเตอร์", meta.Name, len(siteOrder), len(list)))
		}

		// ข้อมูลจริง แม่ริม
		var meterID, siteID string
		if e := tx.QueryRow(`SELECT id, site_id FROM meters WHERE meter_no=?`, maerimMeterNo).Scan(&meterID, &siteID); e == nil {
			if r, e := tx.Exec(`INSERT OR IGNORE INTO forecast_years(id, site_id, year_no, kwh, baht, fee_baht) VALUES (?,?,1,?,?,?)`, NewID(), siteID, seedYear1Kwh, seedYear1Baht, seedYear1Baht); e != nil {
				return e
			} else if n, _ := r.RowsAffected(); n > 0 {
				lines = append(lines, "แม่ริม: ตั้งตารางประมาณการปีที่ 1")
			}
			prev := calc.TouZero()
			base := calc.Tou{On: calc.D(seedBaseOn), Off: calc.D(seedBaseOff), Hol: calc.D(seedBaseHol)}
			paid := calc.Tou{On: calc.D(seedPaidOn), Off: calc.D(seedPaidOff), Hol: calc.D(seedPaidHol)}
			for i, r := range maerimReadings {
				if res, e := tx.Exec(`INSERT OR IGNORE INTO readings(id, meter_id, period, on_peak, off_peak, holiday, created_by, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,'seed','seed',?,?)`,
					NewID(), meterID, r.Period, r.On, r.Off, r.Hol, now, now); e != nil {
					return e
				} else if n, _ := res.RowsAffected(); n > 0 {
					newReadings++
				}
				exp := maerimExpected[i]
				if res, e := tx.Exec(`INSERT OR IGNORE INTO bills(id, site_id, period, read_date, company_doc_no, company_kwh, company_amount, updated_by, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'seed','นำเข้าจากเอกสารบริษัท',?,?)`,
					NewID(), siteID, r.Period, r.ReadDate, fmt.Sprintf("TCEMS007/%03d-2026", i+1), exp.Kwh, exp.Amount, now, now); e != nil {
					return e
				} else if n, _ := res.RowsAffected(); n > 0 {
					newBills++
				}
				// ตรวจทานในตัว: ค่าที่ระบบคำนวณต้องเท่ากับเอกสาร
				latest := calc.Tou{On: calc.D(r.On), Off: calc.D(r.Off), Hol: calc.D(r.Hol)}
				pv := prev
				use := calc.ComputeMeterUsage(calc.MeterUsageInput{Active: true, Latest: &latest, Previous: &pv})
				res := calc.ComputeSitePeriod(calc.SitePeriodInput{
					Meters:   []calc.MeterIn{{MeterID: meterID, MeterNo: maerimMeterNo, Usage: use}},
					BaseRate: &base, PaidRate: &paid,
					Share:  &calc.Share{Pea: calc.D(seedSharePea), Company: calc.D(seedShareCo)},
					LowPct: calc.D("50"), HighPct: calc.D("150"),
				})
				if res.Amount == nil || res.Amount.StringFixed(2) != exp.Amount {
					return fmt.Errorf("แม่ริม งวด %d ไม่ตรงกับเอกสาร: %s ≠ %s", i+1, calc.Baht(res.Amount), exp.Amount)
				}
				prev = latest
			}
			if newReadings > 0 {
				lines = append(lines, fmt.Sprintf("แม่ริม: นำเข้างวด 1–10 (%d เลขอ่าน, %d บิล) และตรวจตรงกับเอกสารครบ", newReadings, newBills))
			}
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if newProjects+newSites+newMeters+newReadings+newBills == 0 {
		return "มีข้อมูลตั้งต้นครบอยู่แล้ว — ไม่มีรายการใหม่ (ไม่เขียนทับของเดิม)", nil
	}
	summary = fmt.Sprintf("นำเข้าใหม่: %d โครงการ, %d สถานที่, %d มิเตอร์, %d เลขอ่าน, %d บิล", newProjects, newSites, newMeters, newReadings, newBills)
	for _, l := range lines {
		summary += " · " + l
	}
	return summary, nil
}
