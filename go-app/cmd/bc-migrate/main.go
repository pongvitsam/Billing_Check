// bc-migrate คัดลอกข้อมูลจากฐานข้อมูล PostgreSQL ของระบบเดิม (Next.js/Prisma) ไปยังไฟล์ SQLite ของ Billing Check (Go)
//
//	bc-migrate -pg "postgresql://postgres:รหัส@localhost:5432/billing_check" -data "C:\BillingCheck\data"
//
// ปลอดภัย: อ่านจาก PostgreSQL อย่างเดียว; ปลายทางต้องว่าง (ไม่มีผู้ใช้) หรือใส่ -force เพื่อลบข้อมูลปลายทางทั้งหมดก่อน
// รหัสผ่านผู้ใช้ (bcrypt) ใช้ต่อได้เลย — ผู้ใช้ล็อกอินด้วยรหัสเดิม
package main

import (
	"context"
	"database/sql"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/pongvitsam/Billing_Check/internal/store"
)

// kind: s=ข้อความ  d=วันที่  t=เวลา  b=bool  i=จำนวนเต็ม  n=Decimal/ข้อความ (null ได้)  j=JSON  a=int[] → JSON
type col struct{ pg, lite, kind string }

type table struct {
	pg, lite string
	cols     []col
}

func c(pg, kind string) col { return col{pg, snake(pg), kind} }

func snake(s string) string {
	var b strings.Builder
	for i, r := range s {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				b.WriteByte('_')
			}
			b.WriteRune(r + 32)
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

var tables = []table{
	{"users", "users", []col{c("id", "s"), c("username", "s"), c("displayName", "s"), c("passwordHash", "s"), c("role", "s"), c("active", "b"), c("department", "s"), c("createdAt", "t")}},
	{"projects", "projects", []col{c("id", "s"), c("code", "s"), c("name", "s"), c("fullName", "s"), c("contractNo", "s"), c("customerContractNo", "s"), c("company", "s"), c("customer", "s"),
		c("inspector", "s"), c("department", "s"), c("projectType", "s"), c("peaNexusPhase", "s"), c("lifeYears", "i"), c("forecastBasis", "s"), c("companyShareMethod", "s"),
		c("hiddenReportPages", "a"), c("meterLayout", "s"), c("statsBaht", "s"), c("vatPercent", "n"), c("active", "b"), c("notes", "s"), c("createdAt", "t"), c("updatedAt", "t")}},
	{"project_terms", "project_terms", []col{c("id", "s"), c("projectId", "s"), c("effectiveFrom", "d"), c("peaSharePct", "n"), c("companySharePct", "n"), c("note", "s"), c("createdAt", "t")}},
	{"sites", "sites", []col{c("id", "s"), c("projectId", "s"), c("code", "s"), c("name", "s"), c("peaRegion", "s"), c("kwp", "n"), c("kwpActual", "n"), c("tariffType", "s"),
		c("serviceStart", "d"), c("firstPeriod", "s"), c("readDay", "i"), c("degradationPct", "n"), c("sortOrder", "i"), c("active", "b"), c("notes", "s"), c("createdAt", "t"), c("updatedAt", "t")}},
	{"project_rates", "project_rates", []col{c("id", "s"), c("projectId", "s"), c("siteId", "s"), c("effectiveFrom", "d"), c("baseOnPeak", "n"), c("baseOffPeak", "n"), c("baseHoliday", "n"),
		c("paidOnPeak", "n"), c("paidOffPeak", "n"), c("paidHoliday", "n"), c("note", "s"), c("createdAt", "t")}},
	{"meters", "meters", []col{c("id", "s"), c("siteId", "s"), c("meterNo", "s"), c("name", "s"), c("installedAt", "d"), c("removedAt", "d"), c("initOnPeak", "n"), c("initOffPeak", "n"), c("initHoliday", "n"),
		c("sortOrder", "i"), c("notes", "s"), c("createdAt", "t"), c("updatedAt", "t")}},
	{"readings", "readings", []col{c("id", "s"), c("meterId", "s"), c("period", "s"), c("onPeak", "n"), c("offPeak", "n"), c("holiday", "n"), c("isReset", "b"), c("isProblem", "b"),
		c("oldFinalOnPeak", "n"), c("oldFinalOffPeak", "n"), c("oldFinalHoliday", "n"), c("newStartOnPeak", "n"), c("newStartOffPeak", "n"), c("newStartHoliday", "n"),
		c("prevOverrideOnPeak", "n"), c("prevOverrideOffPeak", "n"), c("prevOverrideHoliday", "n"), c("note", "s"), c("createdBy", "s"), c("updatedBy", "s"), c("createdAt", "t"), c("updatedAt", "t")}},
	{"bills", "bills", []col{c("id", "s"), c("siteId", "s"), c("period", "s"), c("readDate", "d"), c("issueDate", "d"), c("companyDocNo", "s"), c("companyKwh", "n"), c("companyAmount", "n"),
		c("anomalyConfirmed", "b"), c("anomalyNote", "s"), c("verified", "b"), c("verifiedBy", "s"), c("verifiedAt", "t"), c("note", "s"), c("headerOverrides", "j"), c("updatedBy", "s"), c("createdAt", "t"), c("updatedAt", "t")}},
	{"forecast_years", "forecast_years", []col{c("id", "s"), c("siteId", "s"), c("yearNo", "i"), c("kwh", "n"), c("baht", "n"), c("savingsBaht", "n"), c("feeBaht", "n"), c("agencyBaht", "n")}},
	{"forecast_overrides", "forecast_overrides", []col{c("id", "s"), c("siteId", "s"), c("monthNo", "i"), c("kwh", "n"), c("baht", "n"), c("note", "s")}},
	{"audit_log", "audit_log", []col{c("id", "s"), c("at", "t"), c("userId", "s"), c("username", "s"), c("entity", "s"), c("entityId", "s"), c("action", "s"), c("detail", "s"), c("oldValue", "j"), c("newValue", "j")}},
	{"settings", "settings", []col{c("key", "s"), c("value", "s")}},
}

// ไม่ย้าย secret ของ session เก่า (ไม่มีในฐานข้อมูลเดิมอยู่แล้ว) และข้ามค่าอัพเดทที่เป็นของ Go
func conv(kind string, v *string) (any, error) {
	if v == nil {
		return nil, nil
	}
	s := *v
	switch kind {
	case "s", "n", "j":
		return s, nil
	case "d":
		if len(s) >= 10 {
			return s[:10], nil
		}
		return s, nil
	case "t":
		for _, layout := range []string{"2006-01-02 15:04:05.999999", "2006-01-02 15:04:05", "2006-01-02T15:04:05.999999Z07:00", time.RFC3339} {
			if t, err := time.Parse(layout, s); err == nil {
				return t.UTC().Format(time.RFC3339), nil
			}
		}
		return nil, fmt.Errorf("เวลาไม่ถูกต้อง: %q", s)
	case "b":
		if s == "true" || s == "t" || s == "1" {
			return 1, nil
		}
		return 0, nil
	case "i":
		n, err := strconv.Atoi(s)
		return n, err
	case "a": // {1,2,3}
		s = strings.Trim(s, "{}")
		if s == "" {
			return "[]", nil
		}
		return "[" + s + "]", nil
	}
	return s, nil
}

func main() {
	pgDSN := flag.String("pg", os.Getenv("DATABASE_URL"), "PostgreSQL connection string ของระบบเดิม (หรือใช้ตัวแปร DATABASE_URL)")
	data := flag.String("data", "", "โฟลเดอร์ data ของ Billing Check (Go) เช่น C:\\BillingCheck\\data")
	force := flag.Bool("force", false, "ลบข้อมูลเดิมในปลายทางก่อนคัดลอก")
	flag.Parse()
	if *pgDSN == "" || *data == "" {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(*pgDSN, *data, *force); err != nil {
		fmt.Fprintln(os.Stderr, "ผิดพลาด:", err)
		os.Exit(1)
	}
}

func run(dsn, dataDir string, force bool) error {
	ctx := context.Background()
	pg, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return fmt.Errorf("เชื่อมต่อ PostgreSQL ไม่ได้: %w", err)
	}
	defer pg.Close(ctx)
	abs, _ := filepath.Abs(dataDir)
	st, err := store.Open(filepath.Join(abs, "billing-check.db"))
	if err != nil {
		return err
	}
	defer st.Close()
	if st.CountUsers() > 0 {
		if !force {
			return fmt.Errorf("ปลายทางมีผู้ใช้อยู่แล้ว — ถ้าต้องการเขียนทับให้ใส่ -force (จะลบข้อมูลปลายทางทั้งหมด)")
		}
		if err := st.Backup(filepath.Join(abs, "backups", "before-migrate.db")); err != nil {
			_ = err
		}
	}
	tx, err := st.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if force {
		if _, err := tx.Exec(`PRAGMA defer_foreign_keys = ON`); err != nil {
			return err
		}
		for i := len(tables) - 1; i >= 0; i-- {
			if _, err := tx.Exec(`DELETE FROM ` + tables[i].lite); err != nil {
				return err
			}
		}
	}
	for _, t := range tables {
		n, err := copyTable(ctx, pg, tx, t)
		if err != nil {
			return fmt.Errorf("ตาราง %s: %w", t.pg, err)
		}
		fmt.Printf("%-20s %d แถว\n", t.pg, n)
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	fmt.Println("คัดลอกเสร็จ — เริ่มโปรแกรม Billing Check แล้วล็อกอินด้วยผู้ใช้/รหัสผ่านเดิมได้เลย")
	return nil
}

func copyTable(ctx context.Context, pg *pgx.Conn, tx *sql.Tx, t table) (int, error) {
	var sel, ph, names []string
	for _, c := range t.cols {
		names = append(names, c.lite)
		sel = append(sel, fmt.Sprintf(`"%s"::text`, c.pg))
		ph = append(ph, "?")
	}
	rows, err := pg.Query(ctx, fmt.Sprintf(`SELECT %s FROM "%s"`, strings.Join(sel, ", "), t.pg))
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	ins := fmt.Sprintf(`INSERT INTO %s(%s) VALUES (%s)`, t.lite, strings.Join(names, ","), strings.Join(ph, ","))
	n := 0
	for rows.Next() {
		vals := make([]*string, len(t.cols))
		ptrs := make([]any, len(t.cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return n, err
		}
		args := make([]any, len(t.cols))
		for i, c := range t.cols {
			a, err := conv(c.kind, vals[i])
			if err != nil {
				return n, fmt.Errorf("%s.%s: %w", t.pg, c.pg, err)
			}
			if a == nil && c.kind == "s" && c.pg != "userId" && c.pg != "siteId" {
				a = ""
			}
			args[i] = a
		}
		if _, err := tx.Exec(ins, args...); err != nil {
			return n, err
		}
		n++
	}
	return n, rows.Err()
}
