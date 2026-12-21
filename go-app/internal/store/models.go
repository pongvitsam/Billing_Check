package store

import (
	"time"

	"github.com/pongvitsam/Billing_Check/internal/calc"
)

type Role string

const (
	RoleAdmin  Role = "ADMIN"
	RoleUser   Role = "USER"
	RoleViewer Role = "VIEWER"
)

type User struct {
	ID, Username, DisplayName, PasswordHash string
	Role                                    Role
	Active                                  bool
	Department                              string
	CreatedAt                               time.Time
}

// TouN ค่า 3 อัตราที่เว้นว่างได้ (null ทั้งชุด = ไม่มีค่า)
type TouN struct{ On, Off, Hol *calc.Dec }

func (t TouN) T() *calc.Tou { return calc.TouFromPtr(t.On, t.Off, t.Hol) }
func FromTou(t *calc.Tou) TouN {
	if t == nil {
		return TouN{}
	}
	a, b, c := t.On, t.Off, t.Hol
	return TouN{&a, &b, &c}
}

type Project struct {
	ID, Code, Name, FullName, ContractNo, CustomerContractNo string
	Company, Customer, Inspector, Department                 string
	ProjectType, PeaNexusPhase                               string // nationwide | single
	LifeYears, LifeMonths                                    int
	ForecastBasis                                            string // fee | savings
	CompanyShareMethod                                       string
	HiddenReportPages                                        []int
	MeterLayout                                              string // per_meter | combined
	StatsBaht                                                string // rate | amount
	VatPercent                                               calc.Dec
	Active                                                   bool
	Notes                                                    string
	CreatedAt, UpdatedAt                                     time.Time

	Terms []Term
	Rates []Rate
}

type Term struct {
	ID, ProjectID                string
	EffectiveFrom                time.Time
	PeaSharePct, CompanySharePct calc.Dec
	Note                         string
}

type Rate struct {
	ID, ProjectID string
	SiteID        *string
	EffectiveFrom time.Time
	Base, Paid    calc.Tou
	Note          string
}

type Site struct {
	ID, ProjectID, Code, Name, PeaRegion string
	Kwp, KwpActual                       *calc.Dec
	TariffType                           string
	ServiceStart                         time.Time
	FirstPeriod                          string
	ReadDay                              int
	DegradationPct                       calc.Dec
	SortOrder                            int
	Active                               bool
	Notes                                string
	CreatedAt, UpdatedAt                 time.Time

	Project           *Project
	Meters            []*Meter
	ForecastYears     []ForecastYear
	ForecastOverrides []ForecastOverride
	Bills             []*Bill
}

// KwpEffective ขนาดติดตั้งจริง ถ้าไม่มีใช้ตามสัญญา
func (s *Site) KwpEffective() *calc.Dec {
	if s.KwpActual != nil {
		return s.KwpActual
	}
	return s.Kwp
}

type Meter struct {
	ID, SiteID, MeterNo, Name string
	InstalledAt               time.Time
	RemovedAt                 *time.Time
	Init                      TouN
	SortOrder                 int
	Notes                     string
	CreatedAt, UpdatedAt      time.Time

	Readings []*Reading // เรียงตามงวดน้อย→มาก
}

type Reading struct {
	ID, MeterID, Period        string
	Latest                     calc.Tou
	IsReset, IsProblem         bool
	OldFinal, NewStart         TouN
	PrevOverride               TouN
	Note, CreatedBy, UpdatedBy string
	CreatedAt, UpdatedAt       time.Time
}

type Bill struct {
	ID, SiteID, Period        string
	ReadDate, IssueDate       *time.Time
	CompanyDocNo              string
	CompanyKwh, CompanyAmount *calc.Dec
	AnomalyConfirmed          bool
	AnomalyNote               string
	Verified                  bool
	VerifiedBy                string
	VerifiedAt                *time.Time
	Note                      string
	HeaderOverrides           map[string]string
	UpdatedBy                 string
	CreatedAt, UpdatedAt      time.Time
}

type ForecastYear struct {
	ID, SiteID                       string
	YearNo                           int
	Kwh, Baht                        calc.Dec
	SavingsBaht, FeeBaht, AgencyBaht *calc.Dec
}

type ForecastOverride struct {
	ID, SiteID string
	MonthNo    int
	Kwh        calc.Dec
	Baht       *calc.Dec
	Note       string
}

type AuditEntry struct {
	ID, UserID, Username, Entity, EntityID, Action, Detail string
	At                                                     time.Time
	OldValue, NewValue                                     string
}

// TotalMonths จำนวนงวดทั้งสัญญา (ปี×12 + เดือนส่วนเกิน)
func (p *Project) TotalMonths() int { return p.LifeYears*12 + p.LifeMonths }

// YearCount จำนวนปีสัญญาในตารางประมาณการ (ปีสุดท้ายอาจไม่เต็มปี)
func (p *Project) YearCount() int {
	if p.LifeMonths > 0 {
		return p.LifeYears + 1
	}
	return p.LifeYears
}
