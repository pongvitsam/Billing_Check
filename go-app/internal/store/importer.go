package store

// นำเข้าเลขอ่านจาก Excel — พอร์ตจาก src/lib/importer.ts + src/app/(app)/import/actions.ts
// ValidateRows ตรวจทุกแถวแบบจำลอง (ไม่เขียนฐานข้อมูล) · CommitImport บันทึกเฉพาะแถวที่ผ่าน

import (
	"database/sql"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

// ImportRow แถวดิบจากไฟล์ (ค่าเป็นข้อความตามที่อ่านได้)
type ImportRow struct {
	Line          int    `json:"line"`
	MeterNo       string `json:"meterNo"`
	Period        string `json:"period"`
	ReadDate      string `json:"readDate"` // "" = ไม่ระบุ
	On            string `json:"on"`
	Off           string `json:"off"`
	Hol           string `json:"hol"`
	DocNo         string `json:"docNo"`
	CompanyKwh    string `json:"companyKwh"`    // "" = ไม่ระบุ
	CompanyAmount string `json:"companyAmount"` // "" = ไม่ระบุ
}

// PreviewRow ผลตรวจของแต่ละแถว
type PreviewRow struct {
	ImportRow
	Site      string   `json:"site"`
	Status    string   `json:"status"` // ok | warn | error
	Messages  []string `json:"messages"`
	Kwh       string   `json:"kwh"`      // "" = คำนวณไม่ได้
	Previous  string   `json:"previous"` // ผลรวมเลขครั้งก่อน
	Overwrite bool     `json:"overwrite"`
}

// ImportReading เลขอ่านที่มีอยู่แล้วในระบบ (ใช้จำลองลำดับ)
type ImportReading struct {
	On, Off, Hol calc.Dec
	IsReset      bool
}

// ImportMeter ข้อมูลมิเตอร์ที่ต้องใช้ตรวจ
type ImportMeter struct {
	ID, MeterNo, SiteID, SiteName, FirstPeriod, Department string
	Init                                                   *calc.Tou
	Readings                                               map[string]ImportReading
	Verified                                               map[string]bool // งวดของสถานที่ที่ตรวจแล้ว (ล็อก)
}

var (
	numRe    = regexp.MustCompile(`^\d+(\.\d{1,4})?$`)
	amountRe = regexp.MustCompile(`^\d+(\.\d{1,2})?$`)
)

func isNum(s string) bool { return numRe.MatchString(s) }

// ValidateRows ตรวจแถวเทียบกับมิเตอร์ที่โหลดมา (จำลองการบันทึก ไม่เขียนจริง)
// canOverride(dept) = ผู้ใช้นำเข้าทับงวดที่ล็อกของโครงการแผนกนั้นได้หรือไม่
func ValidateRows(meters map[string]*ImportMeter, rows []ImportRow, canOverride func(dept string) bool) []PreviewRow {
	out := make([]PreviewRow, len(rows))
	for i, r := range rows {
		out[i] = PreviewRow{ImportRow: r, Status: "ok"}
	}
	seen := map[string]bool{}
	for i := range out {
		p := &out[i]
		m := meters[p.MeterNo]
		if m == nil {
			p.Messages = append(p.Messages, "ไม่พบเลขมิเตอร์ในระบบ")
		} else {
			p.Site = m.SiteName
		}
		if !calc.IsValidPeriod(p.Period) {
			p.Messages = append(p.Messages, "งวดไม่ถูกต้อง (ใช้ YYYY-MM)")
		}
		for _, kv := range [][2]string{{"A", p.On}, {"B", p.Off}, {"C", p.Hol}} {
			if !isNum(kv[1]) {
				p.Messages = append(p.Messages, fmt.Sprintf("Rate %s ต้องเป็นตัวเลข ≥ 0 ทศนิยมไม่เกิน 4 ตำแหน่ง", kv[0]))
			}
		}
		if p.CompanyKwh != "" && !isNum(p.CompanyKwh) {
			p.Messages = append(p.Messages, "หน่วยรวมตามบริษัทไม่ใช่ตัวเลข")
		}
		if p.CompanyAmount != "" && !amountRe.MatchString(p.CompanyAmount) {
			p.Messages = append(p.Messages, "ค่าจัดการตามบริษัทไม่ใช่ตัวเลข")
		}
		key := p.MeterNo + "|" + p.Period
		if seen[key] {
			p.Messages = append(p.Messages, "ซ้ำกับแถวอื่นในไฟล์ (มิเตอร์ + งวดเดียวกัน)")
		}
		seen[key] = true
		if m != nil && calc.IsValidPeriod(p.Period) {
			if _, ok := m.Readings[p.Period]; ok {
				p.Overwrite = true
			}
			if m.Verified[p.Period] && !canOverride(m.Department) {
				p.Messages = append(p.Messages, "งวดนี้ตรวจแล้ว (ล็อก) — แอดมินหรือผู้ใช้แผนกเดียวกับโครงการเท่านั้นที่นำเข้าทับได้")
			}
		}
		if len(p.Messages) > 0 {
			p.Status = "error"
		}
	}

	// จำลองลำดับเลขอ่านต่อมิเตอร์: รวมของเดิม + ที่นำเข้า แล้วตรวจว่าไม่ลดลง
	type pt struct {
		period       string
		on, off, hol calc.Dec
		isReset      bool
		row          *PreviewRow
	}
	nos := make([]string, 0, len(meters))
	for no := range meters {
		nos = append(nos, no)
	}
	sort.Strings(nos)
	for _, no := range nos {
		m := meters[no]
		var imported []*PreviewRow
		for i := range out {
			if out[i].MeterNo == m.MeterNo && out[i].Status != "error" {
				imported = append(imported, &out[i])
			}
		}
		if len(imported) == 0 {
			continue
		}
		mp := map[string]*pt{}
		for per, r := range m.Readings {
			mp[per] = &pt{period: per, on: r.On, off: r.Off, hol: r.Hol, isReset: r.IsReset}
		}
		for _, r := range imported {
			mp[r.Period] = &pt{period: r.Period, on: calc.D(r.On), off: calc.D(r.Off), hol: calc.D(r.Hol), row: r}
		}
		seq := make([]*pt, 0, len(mp))
		for _, v := range mp {
			seq = append(seq, v)
		}
		sort.Slice(seq, func(a, b int) bool { return seq[a].period < seq[b].period })
		var prev *calc.Tou
		if m.Init != nil {
			t := *m.Init
			prev = &t
		}
		for idx, p := range seq {
			if p.row != nil {
				if p.period < m.FirstPeriod {
					p.row.Messages = append(p.row.Messages, fmt.Sprintf("ก่อนงวดที่ 1 ของสถานที่ (%s)", m.FirstPeriod))
				}
				if prev == nil {
					p.row.Messages = append(p.row.Messages, "มิเตอร์ยังไม่มีค่าเริ่มต้น")
				} else {
					var neg []string
					if p.on.LessThan(prev.On) {
						neg = append(neg, "ON")
					}
					if p.off.LessThan(prev.Off) {
						neg = append(neg, "OFF")
					}
					if p.hol.LessThan(prev.Hol) {
						neg = append(neg, "HOL")
					}
					if len(neg) > 0 {
						p.row.Messages = append(p.row.Messages, fmt.Sprintf("เลขล่าสุดน้อยกว่าครั้งก่อน (%s) — ถ้าเปลี่ยนมิเตอร์ให้กรอกผ่านหน้าจอ", strings.Join(neg, ",")))
					} else {
						p.row.Kwh = p.on.Add(p.off).Add(p.hol).Sub(prev.On).Sub(prev.Off).Sub(prev.Hol).StringFixed(4)
					}
					p.row.Previous = prev.Sum().StringFixed(4)
				}
				if len(p.row.Messages) > 0 {
					p.row.Status = "error"
				} else if p.row.Overwrite {
					p.row.Status = "warn"
					p.row.Messages = append(p.row.Messages, "มีค่าเดิมในระบบ จะถูกเขียนทับ")
				}
			} else if prev != nil && !p.isReset {
				// ค่าเดิมในระบบที่อยู่ถัดจากแถวนำเข้า
				neg := p.on.LessThan(prev.On) || p.off.LessThan(prev.Off) || p.hol.LessThan(prev.Hol)
				var last *pt
				for _, x := range seq[:idx] {
					if x.row != nil && x.period < p.period {
						last = x
					}
				}
				if neg && last != nil {
					last.row.Messages = append(last.row.Messages, fmt.Sprintf("ทำให้เลขของงวด %s ที่มีอยู่แล้วติดลบ", p.period))
					last.row.Status = "error"
				}
			}
			prev = &calc.Tou{On: p.on, Off: p.off, Hol: p.hol}
		}
	}
	return out
}

// LoadImportMeters โหลดมิเตอร์ตามเลขที่ระบุ พร้อมเลขอ่านเดิมและงวดที่ล็อก
func (s *Store) LoadImportMeters(meterNos []string) (map[string]*ImportMeter, error) {
	out := map[string]*ImportMeter{}
	if len(meterNos) == 0 {
		return out, nil
	}
	args := make([]any, len(meterNos))
	for i, n := range meterNos {
		args[i] = n
	}
	rows, err := s.DB.Query(`SELECT m.id, m.meter_no, m.site_id, s.name, s.first_period, p.department, m.init_on_peak, m.init_off_peak, m.init_holiday
		FROM meters m JOIN sites s ON s.id = m.site_id JOIN projects p ON p.id = s.project_id
		WHERE m.meter_no IN (`+placeholders(len(args))+`)`, args...)
	if err != nil {
		return nil, err
	}
	byID := map[string]*ImportMeter{}
	siteIDs := map[string]bool{}
	for rows.Next() {
		var m ImportMeter
		var a, b, c sql.NullString
		if err := rows.Scan(&m.ID, &m.MeterNo, &m.SiteID, &m.SiteName, &m.FirstPeriod, &m.Department, &a, &b, &c); err != nil {
			rows.Close()
			return nil, err
		}
		m.Init = TouN{decN(a), decN(b), decN(c)}.T()
		m.Readings = map[string]ImportReading{}
		m.Verified = map[string]bool{}
		out[m.MeterNo] = &m
		byID[m.ID] = &m
		siteIDs[m.SiteID] = true
	}
	rows.Close()
	if len(byID) == 0 {
		return out, nil
	}
	ids := make([]any, 0, len(byID))
	for id := range byID {
		ids = append(ids, id)
	}
	rr, err := s.DB.Query(`SELECT meter_id, period, on_peak, off_peak, holiday, is_reset FROM readings WHERE meter_id IN (`+placeholders(len(ids))+`)`, ids...)
	if err != nil {
		return nil, err
	}
	for rr.Next() {
		var id, per, on, off, hol string
		var reset int
		if err := rr.Scan(&id, &per, &on, &off, &hol, &reset); err != nil {
			rr.Close()
			return nil, err
		}
		byID[id].Readings[per] = ImportReading{calc.D(on), calc.D(off), calc.D(hol), reset == 1}
	}
	rr.Close()
	sids := make([]any, 0, len(siteIDs))
	for id := range siteIDs {
		sids = append(sids, id)
	}
	br, err := s.DB.Query(`SELECT site_id, period FROM bills WHERE verified = 1 AND site_id IN (`+placeholders(len(sids))+`)`, sids...)
	if err != nil {
		return nil, err
	}
	locked := map[string][]string{}
	for br.Next() {
		var sid, per string
		if err := br.Scan(&sid, &per); err != nil {
			br.Close()
			return nil, err
		}
		locked[sid] = append(locked[sid], per)
	}
	br.Close()
	for _, m := range out {
		for _, per := range locked[m.SiteID] {
			m.Verified[per] = true
		}
	}
	return out, nil
}

// ValidateImport โหลดข้อมูลจากฐานข้อมูลแล้วตรวจ
func (s *Store) ValidateImport(rows []ImportRow, canOverride func(dept string) bool) ([]PreviewRow, error) {
	seen := map[string]bool{}
	var nos []string
	for _, r := range rows {
		if !seen[r.MeterNo] {
			seen[r.MeterNo] = true
			nos = append(nos, r.MeterNo)
		}
	}
	meters, err := s.LoadImportMeters(nos)
	if err != nil {
		return nil, err
	}
	return ValidateRows(meters, rows, canOverride), nil
}

// ImportResult ผลการบันทึก
type ImportResult struct {
	Saved   int
	Skipped int
	Checked []PreviewRow // ผลตรวจก่อนบันทึก
	Saveds  []PreviewRow
}

// CommitImport ตรวจซ้ำฝั่งเซิร์ฟเวอร์แล้วบันทึกเฉพาะแถวที่ผ่าน (ok หรือ warn เมื่ออนุญาตเขียนทับ)
func (s *Store) CommitImport(u *User, rows []ImportRow, allowOverwrite bool, fileName string, canOverride func(dept string) bool) (*ImportResult, error) {
	checked, err := s.ValidateImport(rows, canOverride)
	if err != nil {
		return nil, err
	}
	var good []PreviewRow
	for _, r := range checked {
		if r.Status == "ok" || (r.Status == "warn" && allowOverwrite) {
			good = append(good, r)
		}
	}
	res := &ImportResult{Checked: checked, Saved: len(good), Skipped: len(checked) - len(good)}
	if len(good) == 0 {
		return res, nil
	}
	var nos []string
	nseen := map[string]bool{}
	for _, r := range good {
		if !nseen[r.MeterNo] {
			nseen[r.MeterNo] = true
			nos = append(nos, r.MeterNo)
		}
	}
	meters, err := s.LoadImportMeters(nos)
	if err != nil {
		return nil, err
	}
	username := "system"
	if u != nil {
		username = u.Username
	}
	note := "นำเข้าจาก " + fileName
	err = s.Tx(func(tx *sql.Tx) error {
		billDone := map[string]bool{}
		now := Now()
		for _, r := range good {
			m := meters[r.MeterNo]
			if m == nil {
				return fmt.Errorf("ไม่พบมิเตอร์ %s", r.MeterNo)
			}
			if _, err := tx.Exec(`INSERT INTO readings(id, meter_id, period, on_peak, off_peak, holiday, note, created_by, updated_by, created_at, updated_at)
				VALUES (?,?,?,?,?,?,?,?,?,?,?)
				ON CONFLICT(meter_id, period) DO UPDATE SET on_peak=excluded.on_peak, off_peak=excluded.off_peak, holiday=excluded.holiday,
				 updated_by=excluded.updated_by, note=excluded.note, updated_at=excluded.updated_at`,
				NewID(), m.ID, r.Period, r.On, r.Off, r.Hol, note, username, username, now, now); err != nil {
				return err
			}
			key := m.SiteID + "|" + r.Period
			if billDone[key] {
				continue
			}
			billDone[key] = true
			cols := []string{"id", "site_id", "period", "updated_by", "created_at", "updated_at"}
			vals := []any{NewID(), m.SiteID, r.Period, username, now, now}
			sets := []string{"updated_by=excluded.updated_by", "updated_at=excluded.updated_at"}
			add := func(col string, v any) {
				cols = append(cols, col)
				vals = append(vals, v)
				sets = append(sets, col+"=excluded."+col)
			}
			if r.ReadDate != "" {
				add("read_date", r.ReadDate)
			}
			if r.DocNo != "" {
				add("company_doc_no", r.DocNo)
			}
			if r.CompanyKwh != "" {
				add("company_kwh", r.CompanyKwh)
			}
			if r.CompanyAmount != "" {
				add("company_amount", r.CompanyAmount)
			}
			if _, err := tx.Exec(`INSERT INTO bills(`+strings.Join(cols, ",")+`) VALUES (`+placeholders(len(cols))+`)
				ON CONFLICT(site_id, period) DO UPDATE SET `+strings.Join(sets, ","), vals...); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	type auditRow struct {
		MeterNo   string `json:"meterNo"`
		Period    string `json:"period"`
		On        string `json:"on"`
		Off       string `json:"off"`
		Hol       string `json:"hol"`
		Overwrite bool   `json:"overwrite"`
	}
	var ar []auditRow
	for _, r := range good {
		ar = append(ar, auditRow{r.MeterNo, r.Period, r.On, r.Off, r.Hol, r.Overwrite})
	}
	s.Audit(u, "import", fileName, "commit", fmt.Sprintf("นำเข้าเลขอ่าน %d แถว จาก %s", len(good), fileName), nil, ar)
	if res.Saveds, err = s.ValidateImport(rows, canOverride); err != nil {
		return nil, err
	}
	return res, nil
}
