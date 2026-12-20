package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

// การเขียนข้อมูลของหน้า "กรอกเลขมิเตอร์" และการอ่านประวัติการแก้ไข (audit log)

// ReadingData ข้อมูลเลขอ่านที่จะบันทึก (ตรงกับฟิลด์ที่ actions.ts เดิมเขียน)
type ReadingData struct {
	Latest             calc.Tou
	IsReset, IsProblem bool
	OldFinal, NewStart *calc.Tou
	// SetPrevOverride = true เมื่อผู้ใช้มีสิทธิ์แก้ "ครั้งก่อน" (ค่า PrevOverride nil = ล้างค่าที่แก้ไว้)
	SetPrevOverride bool
	PrevOverride    *calc.Tou
	Note            string
}

// ReadingWrite หนึ่งมิเตอร์ในการบันทึกงวด
type ReadingWrite struct {
	MeterID    string
	ExistingID string // "" = ยังไม่มีเลขอ่านของงวดนี้
	Remove     bool
	Data       *ReadingData // nil = ไม่เปลี่ยน
	// InitNew งวดแรกของมิเตอร์: ค่าเริ่มต้นมิเตอร์ใหม่ (= เลขครั้งก่อนตามเอกสารงวดแรก)
	InitNew *calc.Tou
}

// BillWrite ข้อมูลงวดของสถานที่ (วันที่อ่าน/เลขเอกสาร/ยอดบริษัท/ยืนยันค่าผิดปกติ/หมายเหตุ)
type BillWrite struct {
	ReadDate, IssueDate       *time.Time
	CompanyDocNo              string
	CompanyKwh, CompanyAmount *calc.Dec
	AnomalyConfirmed          bool
	AnomalyNote, Note         string
	UpdatedBy                 string
}

func rdTouArgs(t *calc.Tou) (any, any, any) {
	if t == nil {
		return nil, nil, nil
	}
	return t.On.String(), t.Off.String(), t.Hol.String()
}

func rdUpsertBill(tx *sql.Tx, siteID, period string, b BillWrite) error {
	now := Now()
	_, err := tx.Exec(`INSERT INTO bills(id, site_id, period, read_date, issue_date, company_doc_no, company_kwh, company_amount,
		anomaly_confirmed, anomaly_note, note, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(site_id, period) DO UPDATE SET read_date=excluded.read_date, issue_date=excluded.issue_date,
		company_doc_no=excluded.company_doc_no, company_kwh=excluded.company_kwh, company_amount=excluded.company_amount,
		anomaly_confirmed=excluded.anomaly_confirmed, anomaly_note=excluded.anomaly_note, note=excluded.note,
		updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
		NewID(), siteID, period, DateArg(b.ReadDate), DateArg(b.IssueDate), b.CompanyDocNo, DecArg(b.CompanyKwh), DecArg(b.CompanyAmount),
		b2i(b.AnomalyConfirmed), b.AnomalyNote, b.Note, b.UpdatedBy, now, now)
	return err
}

// SaveReadings บันทึกเลขอ่านทุกมิเตอร์ของงวด + ข้อมูลงวด ใน transaction เดียว
func (s *Store) SaveReadings(siteID, period, username string, ws []ReadingWrite, bill BillWrite) error {
	return s.Tx(func(tx *sql.Tx) error {
		now := Now()
		for _, w := range ws {
			if w.Remove && w.ExistingID != "" {
				if _, err := tx.Exec(`DELETE FROM readings WHERE id=?`, w.ExistingID); err != nil {
					return err
				}
				continue
			}
			if w.Data == nil {
				continue
			}
			if w.InitNew != nil {
				a, b, c := rdTouArgs(w.InitNew)
				if _, err := tx.Exec(`UPDATE meters SET init_on_peak=?, init_off_peak=?, init_holiday=?, updated_at=? WHERE id=?`, a, b, c, now, w.MeterID); err != nil {
					return err
				}
			}
			d := w.Data
			of1, of2, of3 := rdTouArgs(d.OldFinal)
			ns1, ns2, ns3 := rdTouArgs(d.NewStart)
			if w.ExistingID != "" {
				q := `UPDATE readings SET on_peak=?, off_peak=?, holiday=?, is_reset=?, is_problem=?,
					old_final_on_peak=?, old_final_off_peak=?, old_final_holiday=?, new_start_on_peak=?, new_start_off_peak=?, new_start_holiday=?,
					note=?, updated_by=?, updated_at=?`
				args := []any{d.Latest.On.String(), d.Latest.Off.String(), d.Latest.Hol.String(), b2i(d.IsReset), b2i(d.IsProblem),
					of1, of2, of3, ns1, ns2, ns3, d.Note, username, now}
				if d.SetPrevOverride {
					p1, p2, p3 := rdTouArgs(d.PrevOverride)
					q += `, prev_override_on_peak=?, prev_override_off_peak=?, prev_override_holiday=?`
					args = append(args, p1, p2, p3)
				}
				q += ` WHERE id=?`
				args = append(args, w.ExistingID)
				if _, err := tx.Exec(q, args...); err != nil {
					return err
				}
			} else {
				p1, p2, p3 := rdTouArgs(d.PrevOverride)
				if !d.SetPrevOverride {
					p1, p2, p3 = nil, nil, nil
				}
				if _, err := tx.Exec(`INSERT INTO readings(id, meter_id, period, on_peak, off_peak, holiday, is_reset, is_problem,
					old_final_on_peak, old_final_off_peak, old_final_holiday, new_start_on_peak, new_start_off_peak, new_start_holiday,
					prev_override_on_peak, prev_override_off_peak, prev_override_holiday, note, created_by, updated_by, created_at, updated_at)
					VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
					NewID(), w.MeterID, period, d.Latest.On.String(), d.Latest.Off.String(), d.Latest.Hol.String(), b2i(d.IsReset), b2i(d.IsProblem),
					of1, of2, of3, ns1, ns2, ns3, p1, p2, p3, d.Note, username, username, now, now); err != nil {
					return err
				}
			}
		}
		return rdUpsertBill(tx, siteID, period, bill)
	})
}

// SetBillVerified ทำเครื่องหมาย "ตรวจแล้ว (ล็อก)" / ปลดล็อก (สร้างแถวบิลถ้ายังไม่มี)
func (s *Store) SetBillVerified(siteID, period, username string, verified bool, readDate *time.Time) error {
	now := Now()
	var va any
	by := ""
	if verified {
		va, by = now, username
	}
	_, err := s.DB.Exec(`INSERT INTO bills(id, site_id, period, read_date, verified, verified_by, verified_at, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?)
		ON CONFLICT(site_id, period) DO UPDATE SET verified=excluded.verified, verified_by=?, verified_at=?, updated_at=excluded.updated_at`,
		NewID(), siteID, period, DateArg(readDate), b2i(verified), username, now, now, now, by, va)
	return err
}

// SaveHeaderOverrides เก็บหัวตารางที่แก้เฉพาะงวด (ว่าง = ล้างทั้งหมด)
func (s *Store) SaveHeaderOverrides(siteID, period, username string, ov map[string]string, readDate *time.Time) error {
	var js any
	if len(ov) > 0 {
		b, _ := json.Marshal(ov)
		js = string(b)
	}
	now := Now()
	_, err := s.DB.Exec(`INSERT INTO bills(id, site_id, period, read_date, header_overrides, updated_by, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?)
		ON CONFLICT(site_id, period) DO UPDATE SET header_overrides=excluded.header_overrides, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
		NewID(), siteID, period, DateArg(readDate), js, username, now, now)
	return err
}

// ---------------------------------------------------------------- ยกเลิก / กู้คืนบิล

// SnapReading สำเนาเลขอ่านหนึ่งมิเตอร์ (เก็บใน audit log เพื่อกู้คืน) — ชื่อคีย์เหมือนระบบเดิม
type SnapReading map[string]any

// BillSnapshot สำเนางวดก่อนยกเลิก
type BillSnapshot struct {
	SiteID   string         `json:"siteId"`
	Period   string         `json:"period"`
	Readings []SnapReading  `json:"readings"`
	Bill     map[string]any `json:"bill"`
}

// ReadingsOfSitePeriod เลขอ่านทุกมิเตอร์ของสถานที่ในงวดหนึ่ง
func (s *Store) ReadingsOfSitePeriod(siteID, period string) ([]*Reading, error) {
	rows, err := s.DB.Query(`SELECT `+readingCols+` FROM readings WHERE period=? AND meter_id IN (SELECT id FROM meters WHERE site_id=?) ORDER BY meter_id`, period, siteID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Reading
	for rows.Next() {
		x, err := scanReading(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// HasLaterReading มีเลขอ่านของงวดหลังจากนี้ในสถานที่หรือไม่ (คืนงวดแรกที่พบ)
func (s *Store) HasLaterReading(siteID, period string) string {
	var p sql.NullString
	_ = s.DB.QueryRow(`SELECT MIN(r.period) FROM readings r JOIN meters m ON m.id=r.meter_id WHERE m.site_id=? AND r.period>?`, siteID, period).Scan(&p)
	return p.String
}

// BillOf บิลของสถานที่/งวด (nil = ไม่มี)
func (s *Store) BillOf(siteID, period string) (*Bill, error) {
	b, err := scanBill(s.DB.QueryRow(`SELECT `+billCols+` FROM bills WHERE site_id=? AND period=?`, siteID, period))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return b, err
}

// CancelBill ลบเลขอ่านทุกมิเตอร์ + ข้อมูลงวดของสถานที่ในงวดนั้น
func (s *Store) CancelBill(siteID, period string, readingIDs []string) error {
	return s.Tx(func(tx *sql.Tx) error {
		for _, id := range readingIDs {
			if _, err := tx.Exec(`DELETE FROM readings WHERE id=?`, id); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`DELETE FROM bills WHERE site_id=? AND period=?`, siteID, period)
		return err
	})
}

// CountReadingsOfSitePeriod จำนวนเลขอ่านของงวด
func (s *Store) CountReadingsOfSitePeriod(siteID, period string) (n int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM readings r JOIN meters m ON m.id=r.meter_id WHERE m.site_id=? AND r.period=?`, siteID, period).Scan(&n)
	return
}

// MeterIDsOfSite เลขมิเตอร์ของสถานที่ (meterId → meterNo)
func (s *Store) MeterNosOfSite(siteID string) (map[string]string, error) {
	rows, err := s.DB.Query(`SELECT id, meter_no FROM meters WHERE site_id=?`, siteID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, no string
		if err := rows.Scan(&id, &no); err != nil {
			return nil, err
		}
		out[id] = no
	}
	return out, rows.Err()
}

// RestoreBill สร้างเลขอ่าน+ข้อมูลงวดกลับจากสำเนา
func (s *Store) RestoreBill(snap BillSnapshot, username string) error {
	str := func(v any) any {
		if v == nil {
			return nil
		}
		x := rdToStr(v)
		if x == "" {
			return nil
		}
		return x
	}
	return s.Tx(func(tx *sql.Tx) error {
		now := Now()
		for _, r := range snap.Readings {
			if _, err := tx.Exec(`INSERT INTO readings(id, meter_id, period, on_peak, off_peak, holiday, is_reset, is_problem,
				old_final_on_peak, old_final_off_peak, old_final_holiday, new_start_on_peak, new_start_off_peak, new_start_holiday,
				prev_override_on_peak, prev_override_off_peak, prev_override_holiday, note, created_by, updated_by, created_at, updated_at)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				NewID(), rdToStr(r["meterId"]), snap.Period, rdToStr(r["onPeak"]), rdToStr(r["offPeak"]), rdToStr(r["holiday"]),
				b2i(rdToBool(r["isReset"])), b2i(rdToBool(r["isProblem"])),
				str(r["oldFinalOnPeak"]), str(r["oldFinalOffPeak"]), str(r["oldFinalHoliday"]),
				str(r["newStartOnPeak"]), str(r["newStartOffPeak"]), str(r["newStartHoliday"]),
				str(r["prevOverrideOnPeak"]), str(r["prevOverrideOffPeak"]), str(r["prevOverrideHoliday"]),
				rdToStr(r["note"]), rdToStr(r["createdBy"]), username, now, now); err != nil {
				return err
			}
		}
		if snap.Bill != nil {
			b := snap.Bill
			dt := func(v any) any {
				x := rdToStr(v)
				if len(x) < 10 {
					return nil
				}
				if t, ok := calc.ParseDate(x); ok {
					return calc.Ymd(t)
				}
				return nil
			}
			if _, err := tx.Exec(`INSERT INTO bills(id, site_id, period, read_date, issue_date, company_doc_no, company_kwh, company_amount,
				anomaly_confirmed, anomaly_note, note, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				NewID(), snap.SiteID, snap.Period, dt(b["readDate"]), dt(b["issueDate"]), rdToStr(b["companyDocNo"]), str(b["companyKwh"]), str(b["companyAmount"]),
				b2i(rdToBool(b["anomalyConfirmed"])), rdToStr(b["anomalyNote"]), rdToStr(b["note"]), username, now, now); err != nil {
				return err
			}
		}
		return nil
	})
}

func rdToStr(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		return calc.D(strings.TrimRight(strings.TrimRight(rdFmtFloat(x), "0"), ".")).String()
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func rdFmtFloat(f float64) string {
	b, _ := json.Marshal(f)
	return string(b)
}

func rdToBool(v any) bool { b, _ := v.(bool); return b }

// CancelEvent เหตุการณ์ยกเลิก/กู้คืนล่าสุดของสถานที่/งวด (ไม่มี = nil)
type CancelEvent struct {
	ID, Action, Username, Detail string
	At                           time.Time
	Old                          string
}

func (s *Store) LastCancelEvent(siteID, period string) (*CancelEvent, error) {
	var e CancelEvent
	var at string
	var old sql.NullString
	err := s.DB.QueryRow(`SELECT id, action, username, detail, at, old_value FROM audit_log
		WHERE entity='bill' AND entity_id=? AND action IN ('cancel','restore') ORDER BY at DESC, rowid DESC LIMIT 1`, siteID+":"+period).
		Scan(&e.ID, &e.Action, &e.Username, &e.Detail, &at, &old)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	e.At, e.Old = timeReq(at), old.String
	return &e, nil
}

// AuditByID รายการ audit เดียว
func (s *Store) AuditByID(id string) (*AuditEntry, error) {
	var e AuditEntry
	var at string
	var uid, ov, nv sql.NullString
	err := s.DB.QueryRow(`SELECT id, at, user_id, username, entity, entity_id, action, detail, old_value, new_value FROM audit_log WHERE id=?`, id).
		Scan(&e.ID, &at, &uid, &e.Username, &e.Entity, &e.EntityID, &e.Action, &e.Detail, &ov, &nv)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	e.At, e.UserID, e.OldValue, e.NewValue = timeReq(at), uid.String, ov.String, nv.String
	return &e, nil
}

// ---------------------------------------------------------------- ประวัติการแก้ไข (หน้า /audit)

func rdLikeEscape(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

// ListAudit รายการ audit ล่าสุดก่อน พร้อมกรองตามประเภท/ข้อความ (รายละเอียดหรือชื่อผู้ใช้) และแบ่งหน้า
func (s *Store) ListAudit(entity, q string, page, per int) ([]AuditEntry, int, error) {
	where := " WHERE 1=1"
	var args []any
	if entity != "" {
		where += " AND entity=?"
		args = append(args, entity)
	}
	if q != "" {
		where += ` AND (detail LIKE ? ESCAPE '\' OR username LIKE ? ESCAPE '\')`
		p := "%" + rdLikeEscape(q) + "%"
		args = append(args, p, p)
	}
	var total int
	if err := s.DB.QueryRow(`SELECT COUNT(*) FROM audit_log`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	rows, err := s.DB.Query(`SELECT id, at, user_id, username, entity, entity_id, action, detail, old_value, new_value FROM audit_log`+where+
		` ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?`, append(args, per, (page-1)*per)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var out []AuditEntry
	for rows.Next() {
		var e AuditEntry
		var at string
		var uid, ov, nv sql.NullString
		if err := rows.Scan(&e.ID, &at, &uid, &e.Username, &e.Entity, &e.EntityID, &e.Action, &e.Detail, &ov, &nv); err != nil {
			return nil, 0, err
		}
		e.At, e.UserID, e.OldValue, e.NewValue = timeReq(at), uid.String, ov.String, nv.String
		out = append(out, e)
	}
	return out, total, rows.Err()
}
