import { D, Decimal, round, ZERO, type DecimalLike } from "./decimal";

/** 3 อัตรา: A = On-peak, B = Off-peak, C = Holiday */
export const TOU_KEYS = ["on", "off", "hol"] as const;
export type TouKey = (typeof TOU_KEYS)[number];
export const TOU_LABEL: Record<TouKey, string> = {
  on: "ON PEAK (RATE A)",
  off: "OFF PEAK (RATE B)",
  hol: "HOLIDAY (RATE C)",
};
export const TOU_SHORT: Record<TouKey, string> = { on: "A On", off: "B Off", hol: "C Hol" };

export type Tou<T = Decimal> = Record<TouKey, T>;

export function tou(on: DecimalLike, off: DecimalLike, hol: DecimalLike): Tou {
  return { on: D(on), off: D(off), hol: D(hol) };
}
export function touNullable(
  on: DecimalLike | null | undefined,
  off: DecimalLike | null | undefined,
  hol: DecimalLike | null | undefined,
): Tou | null {
  if (on == null || off == null || hol == null || on === "" || off === "" || hol === "") return null;
  return tou(on, off, hol);
}
export const touZero = (): Tou => ({ on: ZERO, off: ZERO, hol: ZERO });
export const touSum = (t: Tou): Decimal => t.on.plus(t.off).plus(t.hol);
export const touMap = (t: Tou, f: (v: Decimal, k: TouKey) => Decimal): Tou => ({
  on: f(t.on, "on"),
  off: f(t.off, "off"),
  hol: f(t.hol, "hol"),
});
export const touAdd = (a: Tou, b: Tou): Tou => touMap(a, (v, k) => v.plus(b[k]));

// ---------------------------------------------------------------------------
// มิเตอร์
// ---------------------------------------------------------------------------

export type MeterStatus =
  | "ok"
  | "inactive" // ไม่ได้ใช้งานในงวดนี้
  | "missing" // ยังไม่กรอกเลขล่าสุด
  | "no_initial" // มิเตอร์ใหม่ยังไม่มีค่าเริ่มต้น
  | "negative" // ล่าสุด < ครั้งก่อน โดยไม่ได้ติ๊กเปลี่ยนมิเตอร์
  | "reset_incomplete"; // ติ๊กเปลี่ยนมิเตอร์ แต่ไม่ระบุเลขสุดท้ายของเครื่องเก่า

export const METER_STATUS_LABEL: Record<MeterStatus, string> = {
  ok: "ปกติ",
  inactive: "ไม่ใช้งานในงวดนี้",
  missing: "ยังไม่กรอก",
  no_initial: "ยังไม่มีค่าเริ่มต้นมิเตอร์",
  negative: "เลขล่าสุดน้อยกว่าครั้งก่อน",
  reset_incomplete: "เปลี่ยนมิเตอร์ แต่ไม่ระบุเลขสุดท้ายเครื่องเก่า",
};

export interface MeterUsageInput {
  active: boolean;
  latest: Tou | null;
  previous: Tou | null;
  reset?: { oldFinal: Tou | null; newStart: Tou | null } | null;
}

export interface MeterUsage {
  status: MeterStatus;
  kwh: Tou | null;
  negativeKeys: TouKey[];
}

/**
 * kWh[มิเตอร์, ช่วง] = ล่าสุด − ครั้งก่อน
 * เปลี่ยนมิเตอร์: (เลขสุดท้ายเครื่องเก่า − ครั้งก่อน) + (ล่าสุด − เลขเริ่มเครื่องใหม่)
 * ไม่คืนค่าติดลบเด็ดขาด — ถ้าผิดเงื่อนไขคืน kwh = null พร้อมสถานะ
 */
export function computeMeterUsage(i: MeterUsageInput): MeterUsage {
  if (!i.active) return { status: "inactive", kwh: null, negativeKeys: [] };
  if (!i.latest) return { status: "missing", kwh: null, negativeKeys: [] };
  if (!i.previous) return { status: "no_initial", kwh: null, negativeKeys: [] };

  if (i.reset) {
    if (!i.reset.oldFinal) return { status: "reset_incomplete", kwh: null, negativeKeys: [] };
    const newStart = i.reset.newStart ?? touZero();
    const oldPart = touMap(i.reset.oldFinal, (v, k) => v.minus(i.previous![k]));
    const newPart = touMap(i.latest, (v, k) => v.minus(newStart[k]));
    const neg = TOU_KEYS.filter((k) => oldPart[k].isNegative() || newPart[k].isNegative());
    if (neg.length) return { status: "negative", kwh: null, negativeKeys: neg };
    return { status: "ok", kwh: touAdd(oldPart, newPart), negativeKeys: [] };
  }
  const kwh = touMap(i.latest, (v, k) => v.minus(i.previous![k]));
  const neg = TOU_KEYS.filter((k) => kwh[k].isNegative());
  if (neg.length) return { status: "negative", kwh: null, negativeKeys: neg };
  return { status: "ok", kwh, negativeKeys: [] };
}

// ---------------------------------------------------------------------------
// อัตรา / ส่วนลด
// ---------------------------------------------------------------------------

/** ส่วนลด % = (1 − เรทจ่ายจริง ÷ เรทฐาน) × 100 */
export function discountPct(base: Tou, paid: Tou): Tou {
  return touMap(base, (b, k) => (b.isZero() ? ZERO : new Decimal(1).minus(paid[k].div(b)).times(100)));
}

/** หาเรทจ่ายจริงจาก % ส่วนลด (กรณีกรอก % ตามสัญญา) — ปัด 4 ตำแหน่ง */
export function paidFromDiscount(base: Tou, discount: Tou): Tou {
  return touMap(base, (b, k) => round(b.times(new Decimal(1).minus(discount[k].div(100))), 4));
}

/** เงินรายอัตรา ปัด 2 ตำแหน่งรายบรรทัด แล้วรวม (ตรงกับเอกสารบริษัท) */
export function amountLines(kwh: Tou, rate: Tou): { lines: Tou; total: Decimal } {
  const lines = touMap(kwh, (v, k) => round(v.times(rate[k]), 2));
  return { lines, total: touSum(lines) };
}

// ---------------------------------------------------------------------------
// สถานที่ ต่องวด
// ---------------------------------------------------------------------------

export interface SitePeriodInput {
  meters: { meterId: string; meterNo: string; usage: MeterUsage }[];
  baseRate: Tou | null;
  paidRate: Tou | null;
  /** ส่วน กฟภ. = ROUND(รวม × % กฟภ., 2) ก่อน แล้ว ส่วนบริษัท = รวม − ส่วน กฟภ. (วิธีเดียว) */
  share: { pea: Decimal; company: Decimal } | null;
  vatPct: Decimal;
  forecast: { kwh: Decimal | null; baht: Decimal | null } | null;
  historicalAvgKwh?: Decimal | null;
  thresholds: { lowPct: Decimal; highPct: Decimal };
  anomalyConfirmed?: boolean;
  /** ยอดตามเอกสารบริษัท (ถ้ามี) */
  company?: { kwh: Decimal | null; amount: Decimal | null } | null;
}

export type SiteIssueCode =
  | "meter_missing"
  | "meter_error"
  | "no_rate"
  | "no_share"
  | "no_meters"
  | "anomaly_low"
  | "anomaly_high"
  | "company_mismatch";

export interface SiteIssue {
  code: SiteIssueCode;
  message: string;
  meterNo?: string;
  /** true = ห้ามนับเข้ายอดรวม */
  blocking: boolean;
}

export interface SitePeriodResult {
  kwh: Tou;
  totalKwh: Decimal;
  metersComplete: boolean;
  /** ครบถ้วน นับเข้ายอดรวมได้ */
  complete: boolean;
  discountPct: Tou | null;
  /** ก่อนส่วนลด (เรทฐาน) */
  baseLines: Tou | null;
  baseAmount: Decimal | null;
  /** หลังส่วนลด (เรทจ่ายจริง) = ค่าจัดการพลังงาน ไม่รวม VAT */
  amountLines: Tou | null;
  amount: Decimal | null;
  vat: Decimal | null;
  amountInclVat: Decimal | null;
  peaShare: Decimal | null;
  companyShare: Decimal | null;
  forecastKwh: Decimal | null;
  forecastBaht: Decimal | null;
  diffKwh: Decimal | null;
  diffBaht: Decimal | null;
  diffPct: Decimal | null;
  anomaly: "low" | "high" | null;
  /** เทียบกับยอดบริษัท: null = ไม่ได้กรอก */
  companyCheck: { kwhMatch: boolean | null; amountMatch: boolean | null; kwhDiff: Decimal | null; amountDiff: Decimal | null } | null;
  issues: SiteIssue[];
}

/**
 * kWh[สถานที่, ช่วง] = Σ kWh[มิเตอร์, ช่วง]  (เฉพาะมิเตอร์ที่ใช้งาน)
 * ค่าจัดการ = Σ ROUND(kWh × เรทจ่ายจริง, 2)          ← ปัดรายบรรทัด
 * ก่อนส่วนลด = Σ ROUND(kWh × เรทฐาน, 2)
 * ส่วน กฟภ. = ROUND(ค่าจัดการ × สัดส่วน, 2) คิดก่อน; ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ. (ค่าเริ่มต้น) หรือ ROUND(ค่าจัดการ × สัดส่วน, 2) (ตั้งค่าต่อโครงการ)
 * ส่วนต่าง หน่วย = จริง − ประมาณการ; บาท = ก่อนส่วนลด − บาทประมาณการ; % = ส่วนต่างหน่วย ÷ ประมาณการ × 100 (ปัด 2)
 * ถ้ามิเตอร์ไม่ครบ/ผิดพลาด จะไม่คืนยอดเงิน เพื่อไม่ให้ยอดรวมเพี้ยน
 */
export function computeSitePeriod(i: SitePeriodInput): SitePeriodResult {
  const issues: SiteIssue[] = [];
  let kwh = touZero();
  const active = i.meters.filter((m) => m.usage.status !== "inactive");

  if (active.length === 0) issues.push({ code: "no_meters", message: "ไม่มีมิเตอร์ที่ใช้งานในงวดนี้", blocking: true });
  for (const m of active) {
    if (m.usage.status === "ok" && m.usage.kwh) kwh = touAdd(kwh, m.usage.kwh);
    else if (m.usage.status === "missing")
      issues.push({ code: "meter_missing", meterNo: m.meterNo, blocking: true, message: `มิเตอร์ ${m.meterNo}: ยังไม่กรอก` });
    else
      issues.push({
        code: "meter_error",
        meterNo: m.meterNo,
        blocking: true,
        message: `มิเตอร์ ${m.meterNo}: ${METER_STATUS_LABEL[m.usage.status]}`,
      });
  }
  const ratesOk = !!(i.baseRate && i.paidRate);
  if (!ratesOk) issues.push({ code: "no_rate", message: "ยังไม่ได้ตั้งเรทฐาน/เรทจ่ายจริงที่มีผล ณ งวดนี้", blocking: true });
  if (!i.share) issues.push({ code: "no_share", message: "ยังไม่ได้ตั้งส่วนแบ่ง กฟภ./บริษัท", blocking: true });

  const totalKwh = touSum(kwh);
  const metersComplete = active.length > 0 && active.every((m) => m.usage.status === "ok");

  // ค่าผิดปกติ: เทียบประมาณการ หรือค่าเฉลี่ยย้อนหลัง
  let anomaly: SitePeriodResult["anomaly"] = null;
  const fk = i.forecast?.kwh ?? null;
  const ref =
    fk && fk.gt(0)
      ? { v: fk, t: "ประมาณการ" }
      : i.historicalAvgKwh && i.historicalAvgKwh.gt(0)
        ? { v: i.historicalAvgKwh, t: "ค่าเฉลี่ยย้อนหลัง" }
        : null;
  if (metersComplete && ref) {
    const pct = totalKwh.div(ref.v).times(100);
    if (pct.lt(i.thresholds.lowPct)) anomaly = "low";
    else if (pct.gt(i.thresholds.highPct)) anomaly = "high";
    if (anomaly)
      issues.push({
        code: anomaly === "low" ? "anomaly_low" : "anomaly_high",
        blocking: !i.anomalyConfirmed,
        message: `หน่วยรวม ${totalKwh.toFixed(4)} = ${round(pct, 1).toFixed(1)}% ของ${ref.t} (${ref.v.toFixed(4)}) — ${
          anomaly === "low" ? "ต่ำ" : "สูง"
        }ผิดปกติ${i.anomalyConfirmed ? " (ยืนยันแล้ว)" : " ต้องยืนยันก่อนนับเข้ายอดรวม"}`,
      });
  }

  const discount = ratesOk ? discountPct(i.baseRate!, i.paidRate!) : null;
  let baseLines: Tou | null = null;
  let baseAmount: Decimal | null = null;
  let lines: Tou | null = null;
  let amount: Decimal | null = null;
  let vat: Decimal | null = null;
  let amountInclVat: Decimal | null = null;
  let peaShare: Decimal | null = null;
  let companyShare: Decimal | null = null;

  if (metersComplete && ratesOk) {
    const b = amountLines(kwh, i.baseRate!);
    const p = amountLines(kwh, i.paidRate!);
    baseLines = b.lines;
    baseAmount = b.total; // เงินทุกบรรทัดปัด 2 ตำแหน่งก่อนรวม
    lines = p.lines;
    amount = p.total;
    vat = round(amount.times(i.vatPct).div(100), 2);
    amountInclVat = amount.plus(vat);
    if (i.share) {
      peaShare = round(amount.times(i.share.pea).div(100), 2);
      companyShare = amount.minus(peaShare);
    }
  }

  const forecastKwh = i.forecast?.kwh ?? null;
  const forecastBaht = i.forecast?.baht ?? null;
  let diffKwh: Decimal | null = null;
  let diffBaht: Decimal | null = null;
  let diffPct: Decimal | null = null;
  if (metersComplete && forecastKwh) {
    diffKwh = totalKwh.minus(forecastKwh);
    diffPct = forecastKwh.isZero() ? null : round(diffKwh.div(forecastKwh).times(100), 2);
  }
  if (baseAmount && forecastBaht) diffBaht = baseAmount.minus(forecastBaht);

  // เทียบกับเอกสารบริษัท
  let companyCheck: SitePeriodResult["companyCheck"] = null;
  if (i.company && (i.company.kwh || i.company.amount) && metersComplete) {
    const kwhDiff = i.company.kwh ? i.company.kwh.minus(totalKwh) : null;
    const amountDiff = i.company.amount && amount ? i.company.amount.minus(amount) : null;
    companyCheck = {
      kwhDiff,
      amountDiff,
      kwhMatch: kwhDiff ? kwhDiff.isZero() : null,
      amountMatch: amountDiff ? amountDiff.isZero() : null,
    };
    if (companyCheck.kwhMatch === false || companyCheck.amountMatch === false)
      issues.push({
        code: "company_mismatch",
        blocking: false,
        message: `ยอดไม่ตรงกับเอกสารบริษัท${kwhDiff && !kwhDiff.isZero() ? ` หน่วยต่าง ${kwhDiff.toFixed(4)}` : ""}${
          amountDiff && !amountDiff.isZero() ? ` เงินต่าง ${amountDiff.toFixed(2)} บาท` : ""
        }`,
      });
  }

  return {
    kwh,
    totalKwh,
    metersComplete,
    complete: !issues.some((x) => x.blocking),
    discountPct: discount,
    baseLines,
    baseAmount,
    amountLines: lines,
    amount,
    vat,
    amountInclVat,
    peaShare,
    companyShare,
    forecastKwh,
    forecastBaht,
    diffKwh,
    diffBaht,
    diffPct,
    anomaly,
    companyCheck,
    issues,
  };
}

/** เลือกค่าที่มีผล ณ วันที่ */
export function pickEffective<T extends { effectiveFrom: Date }>(rows: T[], at: Date): T | null {
  let best: T | null = null;
  for (const r of rows)
    if (r.effectiveFrom.getTime() <= at.getTime() && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best;
}
