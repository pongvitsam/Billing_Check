import { D, Decimal, round } from "./decimal";
import { contractYearOf, monthInYearOf, periodByIndex, type Period } from "./period";

/**
 * ประมาณการตามข้อเสนอโครงการ — กรอกเป็น "รายปีสัญญา" (หน่วย/ปี, บาท/ปี)
 * รายเดือน = รายปี ÷ 12 (หน่วยปัด 4, บาทปัด 2) เว้นแต่มี override รายเดือน
 * บาทประมาณการ = มูลค่าก่อนส่วนลด (เทียบกับ "บาท/เดือน" ของผลจริงก่อนส่วนลด)
 */
export interface ForecastInput {
  firstPeriod: Period;
  lifeYears: number;
  years: Map<number, { kwh: Decimal; baht: Decimal }>;
  overrides: Map<number, { kwh: Decimal; baht: Decimal | null }>;
}

export interface ForecastMonth {
  monthNo: number;
  period: Period;
  contractYear: number;
  monthInYear: number;
  kwh: Decimal | null;
  baht: Decimal | null;
  source: "year" | "override" | "none";
}

export function forecastMonth(f: ForecastInput, monthNo: number): ForecastMonth | null {
  if (monthNo < 1 || monthNo > f.lifeYears * 12) return null;
  const contractYear = contractYearOf(monthNo);
  const base = {
    monthNo,
    period: periodByIndex(f.firstPeriod, monthNo),
    contractYear,
    monthInYear: monthInYearOf(monthNo),
  };
  const y = f.years.get(contractYear);
  const ov = f.overrides.get(monthNo);
  const yk = y ? round(y.kwh.div(12), 4) : null;
  const yb = y ? round(y.baht.div(12), 2) : null;
  if (ov) return { ...base, kwh: ov.kwh, baht: ov.baht ?? yb, source: "override" };
  if (y) return { ...base, kwh: yk, baht: yb, source: "year" };
  return { ...base, kwh: null, baht: null, source: "none" };
}

/** ตารางประมาณการครบอายุโครงการ: 240 เดือน (20 ปี) หรือ 300 เดือน (25 ปี) */
export function buildForecastTable(f: ForecastInput): ForecastMonth[] {
  const rows: ForecastMonth[] = [];
  for (let n = 1; n <= f.lifeYears * 12; n++) rows.push(forecastMonth(f, n)!);
  return rows;
}

/** ช่วยเติมตารางรายปีด้วยสูตรเสื่อม: ปีที่ N = ปีแรก × (1 − อัตราเสื่อม)^(N − 1) */
export function fillByDegradation(
  year1: { kwh: Decimal; baht: Decimal },
  degradationPct: Decimal,
  lifeYears: number,
): { yearNo: number; kwh: Decimal; baht: Decimal }[] {
  const out = [];
  for (let n = 1; n <= lifeYears; n++) {
    const factor = new Decimal(1).minus(D(degradationPct).div(100)).pow(n - 1);
    out.push({ yearNo: n, kwh: round(year1.kwh.times(factor), 4), baht: round(year1.baht.times(factor), 2) });
  }
  return out;
}

/** แปลงช่วงเดือน เช่น "1-3" หรือ "4-12, 15" เป็นรายการ monthNo */
export function parseMonthRange(text: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of text.split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) throw new Error(`ช่วงเดือนไม่ถูกต้อง: ${part}`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > max || a > b) throw new Error(`ช่วงเดือนต้องอยู่ระหว่าง 1-${max}: ${part}`);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}
