import "server-only";
import { prisma } from "./prisma";
import type { Prisma } from "@/generated/prisma/client";
import { D, Decimal } from "./calc/decimal";
import {
  computeMeterUsage,
  computeSitePeriod,
  pickEffective,
  touNullable,
  type MeterUsage,
  type SitePeriodResult,
  type Tou,
} from "./calc/billing";
import { forecastMonth, type ForecastInput, type ForecastMonth } from "./calc/forecast";
import { autoHeader, effectiveHeader, parseOverrides } from "./billHeader";
import {
  contractYearOf,
  defaultReadDate,
  meterActiveIn,
  monthInYearOf,
  parsePeriod,
  periodByIndex,
  periodIndex,
  periodOfReadDate,
  readRange,
  shiftPeriod,
  TH_MONTHS_FULL,
  type Period,
  type ReadRange,
} from "./calc/period";

export async function getThresholds() {
  const rows = await prisma.setting.findMany({ where: { key: { in: ["anomaly_low_pct", "anomaly_high_pct"] } } });
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return { lowPct: D(m.get("anomaly_low_pct") ?? 50), highPct: D(m.get("anomaly_high_pct") ?? 150) };
}

/** ชั่วโมงแดดมาตรฐานต่อวัน (ผลิตปกติ = kWp × ชม. × วัน) — แอดมินปรับได้ที่หน้าตั้งค่า, ค่าเริ่มต้น 4 */
export async function getPeakSunHours(): Promise<number> {
  const r = await prisma.setting.findUnique({ where: { key: "peak_sun_hours" } });
  const v = Number(r?.value);
  return Number.isFinite(v) && v > 0 ? v : 4;
}

type Dec = { toString(): string } | null;
const tn = (a: Dec, b: Dec, c: Dec) => touNullable(a?.toString(), b?.toString(), c?.toString());
const dn = (v: Dec) => (v == null ? null : D(v.toString()));

const SITE_INCLUDE = {
  project: { include: { terms: true, rates: true } },
  meters: { include: { readings: { orderBy: { period: "asc" } } }, orderBy: [{ sortOrder: "asc" }, { meterNo: "asc" }] },
  forecastYears: true,
  forecastOverrides: true,
  bills: { orderBy: { period: "asc" } },
} satisfies Prisma.SiteInclude;
type SiteFull = Prisma.SiteGetPayload<{ include: typeof SITE_INCLUDE }>;
type Shared = { thresholds: Awaited<ReturnType<typeof getThresholds>>; sunHours: number };

async function loadShared(): Promise<Shared> {
  return { thresholds: await getThresholds(), sunHours: await getPeakSunHours() };
}

function buildContext(site: SiteFull, shared: Shared) {
  const forecast: ForecastInput = {
    firstPeriod: site.firstPeriod,
    lifeYears: site.project.lifeYears,
    years: new Map(site.forecastYears.map((y) => [y.yearNo, { kwh: D(y.kwh), baht: D(y.baht) }])),
    overrides: new Map(site.forecastOverrides.map((o) => [o.monthNo, { kwh: D(o.kwh), baht: dn(o.baht) }])),
  };
  return { site, project: site.project, thresholds: shared.thresholds, sunHours: shared.sunHours, forecast };
}

/** โหลดข้อมูลทั้งหมดของสถานที่ครั้งเดียว แล้วประเมินได้หลายงวด */
export async function loadSiteContext(siteId: string) {
  const [site, shared] = await Promise.all([prisma.site.findUniqueOrThrow({ where: { id: siteId }, include: SITE_INCLUDE }), loadShared()]);
  return buildContext(site, shared);
}

/** โหลดทุกสถานที่ของโครงการในครั้งเดียว (ไม่กี่คำสั่ง SQL ไม่ว่าจะมีกี่สถานที่) */
export async function loadProjectContexts(projectId: string, shared?: Shared) {
  const [sites, sh] = await Promise.all([
    prisma.site.findMany({ where: { projectId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: SITE_INCLUDE }),
    shared ? Promise.resolve(shared) : loadShared(),
  ]);
  return sites.map((s) => buildContext(s, sh));
}
export type SiteContext = Awaited<ReturnType<typeof loadSiteContext>>;

export interface MeterEval {
  meterId: string;
  meterNo: string;
  /** ชื่อเครื่องวัด/อาคาร */
  name: string;
  active: boolean;
  readingId: string | null;
  latest: Tou | null;
  previous: Tou | null;
  /** ครั้งก่อนตามธรรมชาติ (ไม่รวมค่าที่ผู้ดูแลแก้) */
  naturalPrevious: Tou | null;
  previousSource: "reading" | "initial" | "override" | null;
  previousPeriod: Period | null;
  gapMonths: number;
  isReset: boolean;
  /** มิเตอร์มีปัญหา: งวดนี้ใช้หน่วยที่กรอกเอง (เลขสะสมเป็นค่าเสมือน) */
  isProblem: boolean;
  /** "ครั้งก่อน" มาจากงวดที่มิเตอร์มีปัญหา (เป็นค่าประมาณ) */
  previousEstimated: boolean;
  oldFinal: Tou | null;
  newStart: Tou | null;
  note: string;
  updatedBy: string;
  updatedAt: Date | null;
  usage: MeterUsage;
}

export interface SiteEval {
  period: Period;
  index: number;
  totalPeriods: number;
  contractYear: number;
  monthInYear: number;
  beforeStart: boolean;
  afterEnd: boolean;
  readDate: Date;
  readDateIsDefault: boolean;
  range: ReadRange;
  meters: MeterEval[];
  baseRate: Tou | null;
  paidRate: Tou | null;
  share: { pea: Decimal; company: Decimal } | null;
  forecast: ForecastMonth | null;
  bill: SiteContext["site"]["bills"][number] | null;
  result: SitePeriodResult;
  warnings: string[];
}

export function evaluateSite(ctx: SiteContext, period: Period, opts: { skipAverage?: boolean } = {}): SiteEval {
  const { site, project } = ctx;
  const index = periodIndex(site.firstPeriod, period);
  const totalPeriods = project.lifeYears * 12;
  const beforeStart = index < 1;
  const afterEnd = index > totalPeriods;
  const warnings: string[] = [];

  const bill = site.bills.find((b) => b.period === period) ?? null;
  let prevBill = null as (typeof site.bills)[number] | null;
  for (const b of site.bills) if (b.period < period) prevBill = b;
  const readDate = bill?.readDate ?? defaultReadDate(period, site.readDay);
  const prevPeriod = shiftPeriod(period, -1);
  const prevReadDate =
    prevBill?.period === prevPeriod && prevBill.readDate ? prevBill.readDate : index > 1 ? defaultReadDate(prevPeriod, site.readDay) : null;
  const range = readRange(index, site.serviceStart, prevReadDate, readDate);

  const meters: MeterEval[] = site.meters.map((m) => {
    const active = !beforeStart && meterActiveIn(range, m.installedAt, m.removedAt);
    const cur = m.readings.find((r) => r.period === period) ?? null;
    let last = null as (typeof m.readings)[number] | null;
    for (const r of m.readings) if (r.period < period) last = r;

    const latest = cur ? tn(cur.onPeak, cur.offPeak, cur.holiday) : null;
    const override = cur ? tn(cur.prevOverrideOnPeak, cur.prevOverrideOffPeak, cur.prevOverrideHoliday) : null;
    const naturalPrevious = last ? tn(last.onPeak, last.offPeak, last.holiday) : tn(m.initOnPeak, m.initOffPeak, m.initHoliday);
    const naturalSource: MeterEval["previousSource"] = last ? "reading" : naturalPrevious ? "initial" : null;
    const previous: Tou | null = override ?? naturalPrevious;
    const previousSource: MeterEval["previousSource"] = override ? "override" : naturalSource;
    let gapMonths = 0;
    if (last && naturalSource === "reading" && last.period !== prevPeriod) {
      const a = parsePeriod(last.period);
      const b = parsePeriod(period);
      gapMonths = (b.y - a.y) * 12 + (b.m - a.m) - 1;
    }
    const isReset = !!cur?.isReset;
    const isProblem = !!cur?.isProblem;
    const previousEstimated = !!last?.isProblem;
    const oldFinal = cur ? tn(cur.oldFinalOnPeak, cur.oldFinalOffPeak, cur.oldFinalHoliday) : null;
    const newStart = cur ? tn(cur.newStartOnPeak, cur.newStartOffPeak, cur.newStartHoliday) : null;
    const usage = computeMeterUsage({ active, latest, previous, reset: isReset ? { oldFinal, newStart } : null });
    if (active && isProblem) warnings.push(`มิเตอร์ ${m.meterNo}: มิเตอร์มีปัญหา — ใช้หน่วยที่กรอกเอง (ดูหมายเหตุงวด)`);
    if (active && previousEstimated && !override && latest) warnings.push(`มิเตอร์ ${m.meterNo}: ครั้งก่อนเป็นค่าประมาณ (งวด ${last!.period} มิเตอร์มีปัญหา) — ถ้าซ่อม/เปลี่ยนมิเตอร์แล้ว ให้กด "แก้ครั้งก่อน" เป็นเลขหน้าเครื่องจริง`);
    if (active && gapMonths > 0 && latest)
      warnings.push(`มิเตอร์ ${m.meterNo}: ครั้งก่อนมาจากงวด ${last!.period} (ไม่มีการอ่าน ${gapMonths} เดือน) หน่วยจะรวมหลายเดือน`);
    return {
      meterId: m.id,
      meterNo: m.meterNo,
      name: m.name,
      active,
      readingId: cur?.id ?? null,
      latest,
      previous,
      naturalPrevious,
      previousSource,
      previousPeriod: last ? last.period : null,
      gapMonths,
      isReset,
      isProblem,
      previousEstimated,
      oldFinal,
      newStart,
      note: cur?.note ?? "",
      updatedBy: cur?.updatedBy ?? "",
      updatedAt: cur?.updatedAt ?? null,
      usage,
    };
  });

  // เรท/ส่วนแบ่ง ที่มีผล ณ วันแรกของเดือนงวดนั้น
  const { y, m } = parsePeriod(period);
  const effAt = new Date(Date.UTC(y, m - 1, 1));
  // เรทเฉพาะสถานที่ (ถ้ามี) ใช้แทนเรททั้งโครงการ — แต่ละแถวมีทั้งเรทฐานและเรทจ่ายจริง
  const rate =
    pickEffective(project.rates.filter((r) => r.siteId === site.id), effAt) ??
    pickEffective(project.rates.filter((r) => r.siteId === null), effAt);
  const baseRate = rate ? tn(rate.baseOnPeak, rate.baseOffPeak, rate.baseHoliday) : null;
  const paidRate = rate ? tn(rate.paidOnPeak, rate.paidOffPeak, rate.paidHoliday) : null;
  const term = pickEffective(project.terms, effAt);
  const share = term
    ? { pea: D(term.peaSharePct), company: D(term.companySharePct) }
    : null;

  const forecast = forecastMonth(ctx.forecast, index);

  let historicalAvgKwh: Decimal | null = null;
  if (!forecast?.kwh && !opts.skipAverage) {
    const vals: Decimal[] = [];
    for (let k = 1; k <= 6; k++) {
      const e = evaluateSite(ctx, shiftPeriod(period, -k), { skipAverage: true });
      if (e.result.metersComplete && e.result.totalKwh.gt(0)) vals.push(e.result.totalKwh);
    }
    if (vals.length >= 2) historicalAvgKwh = vals.reduce((a, b) => a.plus(b), D(0)).div(vals.length);
  }

  const result = computeSitePeriod({
    meters: meters.map((x) => ({ meterId: x.meterId, meterNo: x.meterNo, usage: x.usage })),
    baseRate,
    paidRate,
    share,
    vatPct: D(project.vatPercent),
    forecast: forecast ? { kwh: forecast.kwh, baht: forecast.baht } : null,
    historicalAvgKwh,
    thresholds: ctx.thresholds,
    anomalyConfirmed: !!bill?.anomalyConfirmed,
    company: bill ? { kwh: dn(bill.companyKwh), amount: dn(bill.companyAmount) } : null,
  });
  if (beforeStart) result.issues.unshift({ code: "no_meters", message: "งวดนี้อยู่ก่อนเริ่มให้บริการ", blocking: true });
  if (afterEnd) warnings.push("งวดนี้เกินอายุสัญญาแล้ว");
  if (!bill?.readDate && !beforeStart && meters.some((x) => x.latest)) warnings.push("ยังไม่ได้กรอกวันที่อ่านหน่วย (ใช้วันที่ตามปกติแทน)");
  if (bill?.readDate && periodOfReadDate(bill.readDate) !== period)
    warnings.push(`วันที่อ่านหน่วยทำให้ช่วงอ่านสิ้นสุดในเดือน ${periodOfReadDate(bill.readDate)} ไม่ใช่งวด ${period} — ตรวจว่าเลือกงวดถูกหรือไม่`);

  return {
    period,
    index,
    totalPeriods,
    contractYear: contractYearOf(Math.max(index, 1)),
    monthInYear: monthInYearOf(Math.max(index, 1)),
    beforeStart,
    afterEnd,
    readDate,
    readDateIsDefault: !bill?.readDate,
    range,
    meters,
    baseRate,
    paidRate,
    share,
    forecast,
    bill,
    result,
    warnings,
  };
}

export function siteStatus(ev: SiteEval): { key: "before" | "empty" | "partial" | "error" | "anomaly" | "mismatch" | "ok" | "verified"; label: string } {
  if (ev.beforeStart) return { key: "before", label: "ยังไม่เริ่ม" };
  const r = ev.result;
  const activeMeters = ev.meters.filter((m) => m.active);
  const entered = activeMeters.filter((m) => m.latest).length;
  if (entered === 0) return { key: "empty", label: "ยังไม่กรอก" };
  if (entered < activeMeters.length) return { key: "partial", label: "กรอกไม่ครบ" };
  if (r.issues.some((i) => i.code === "meter_error" || i.code === "no_rate" || i.code === "no_share")) return { key: "error", label: "ข้อมูลผิดพลาด" };
  if (r.anomaly && !ev.bill?.anomalyConfirmed) return { key: "anomaly", label: "ค่าผิดปกติ" };
  if (r.issues.some((i) => i.code === "company_mismatch")) return { key: "mismatch", label: "ไม่ตรงกับบริษัท" };
  if (ev.bill?.verified) return { key: "verified", label: "ตรวจแล้ว" };
  return { key: "ok", label: "ครบ" };
}

export async function evaluateProject(projectId: string, period: Period) {
  const evals = [];
  for (const ctx of await loadProjectContexts(projectId)) {
    const ev = evaluateSite(ctx, period);
    if (!ctx.site.active && ev.meters.every((m) => !m.latest)) continue;
    evals.push({ ctx, ev, status: siteStatus(ev) });
  }
  return { evals, totals: summarize(evals.map((e) => e.ev)) };
}

/** ยอดรวม — นับเฉพาะสถานที่ที่ข้อมูลครบ (complete) */
export function summarize(evs: SiteEval[]) {
  const z = () => D(0);
  const t = {
    sites: evs.length,
    completeSites: 0,
    kwhOn: z(),
    kwhOff: z(),
    kwhHol: z(),
    totalKwh: z(),
    baseAmount: z(),
    amount: z(),
    vat: z(),
    peaShare: z(),
    companyShare: z(),
    forecastKwh: z(),
    forecastBaht: z(),
  };
  for (const e of evs) {
    if (e.beforeStart) continue;
    const r = e.result;
    if (!r.complete) continue;
    t.completeSites++;
    t.kwhOn = t.kwhOn.plus(r.kwh.on);
    t.kwhOff = t.kwhOff.plus(r.kwh.off);
    t.kwhHol = t.kwhHol.plus(r.kwh.hol);
    t.totalKwh = t.totalKwh.plus(r.totalKwh);
    if (r.baseAmount) t.baseAmount = t.baseAmount.plus(r.baseAmount);
    if (r.amount) t.amount = t.amount.plus(r.amount);
    if (r.vat) t.vat = t.vat.plus(r.vat);
    if (r.peaShare) t.peaShare = t.peaShare.plus(r.peaShare);
    if (r.companyShare) t.companyShare = t.companyShare.plus(r.companyShare);
    if (r.forecastKwh) t.forecastKwh = t.forecastKwh.plus(r.forecastKwh);
    if (r.forecastBaht) t.forecastBaht = t.forecastBaht.plus(r.forecastBaht);
  }
  return t;
}

/** สถิติรายเดือนของปีปฏิทิน (ม.ค.–ธ.ค.) — หน้า "สถิติการจัดการพลังงานรายเดือน" */
export function calendarYearStats(ctx: SiteContext, yearCE: number, upto?: Period) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const period = `${yearCE}-${String(i + 1).padStart(2, "0")}`;
    const ev = evaluateSite(ctx, period, { skipAverage: true });
    return { period, ev, has: !ev.beforeStart && ev.result.complete && (!upto || period <= upto) };
  });
  return { months, totals: yearTotals(months.filter((m) => m.has).map((m) => m.ev)) };
}

function yearTotals(evs: SiteEval[]) {
  const z = () => D(0);
  const t = { kwhOn: z(), kwhOff: z(), kwhHol: z(), bahtOn: z(), bahtOff: z(), bahtHol: z(), kwh: z(), amount: z(), baseAmount: z(), max: null as Decimal | null, min: null as Decimal | null, count: 0 };
  for (const e of evs) {
    const r = e.result;
    t.count++;
    t.kwhOn = t.kwhOn.plus(r.kwh.on);
    t.kwhOff = t.kwhOff.plus(r.kwh.off);
    t.kwhHol = t.kwhHol.plus(r.kwh.hol);
    if (r.amountLines) {
      t.bahtOn = t.bahtOn.plus(r.amountLines.on);
      t.bahtOff = t.bahtOff.plus(r.amountLines.off);
      t.bahtHol = t.bahtHol.plus(r.amountLines.hol);
    }
    t.kwh = t.kwh.plus(r.totalKwh);
    if (r.amount) t.amount = t.amount.plus(r.amount);
    if (r.baseAmount) t.baseAmount = t.baseAmount.plus(r.baseAmount);
    t.max = t.max ? Decimal.max(t.max, r.totalKwh) : r.totalKwh;
    t.min = t.min ? Decimal.min(t.min, r.totalKwh) : r.totalKwh;
  }
  return t;
}

/** สถิติย้อนหลังรายปีปฏิทิน (สูงสุด/ต่ำสุด/รวมหน่วย/รวมบาท) — เริ่มปีที่เริ่มให้บริการ, 10 แถว */
export function yearlyHistory(ctx: SiteContext, rows = 10, upto?: Period) {
  const startYear = ctx.site.serviceStart.getUTCFullYear();
  return Array.from({ length: rows }, (_, i) => {
    const yearCE = startYear + i;
    const s = calendarYearStats(ctx, yearCE, upto);
    return { yearCE, yearBE: yearCE + 543, ...s.totals };
  });
}

/** ตารางเปรียบเทียบประมาณการกับผลจริง ของปีสัญญาที่ N (เดือนที่ 1–12) */
export function contractYearComparison(ctx: SiteContext, contractYear: number, uptoPeriod?: Period) {
  const firstIdx = (contractYear - 1) * 12 + 1;
  const rows = Array.from({ length: 12 }, (_, i) => {
    const idx = firstIdx + i;
    const period = periodByIndex(ctx.site.firstPeriod, idx);
    const fc = forecastMonth(ctx.forecast, idx);
    const show = !uptoPeriod || period <= uptoPeriod;
    const ev = show ? evaluateSite(ctx, period, { skipAverage: true }) : null;
    const has = !!ev && ev.result.complete;
    // ป้ายแบบเอกสารบริษัท: "มิถุนายน - งวดที่ 1"
    const label = `${TH_MONTHS_FULL[parsePeriod(period).m - 1]} - งวดที่ ${idx}`;
    return { monthNo: i + 1, index: idx, period, label, forecast: fc, ev: has ? ev : null };
  });
  const z = () => D(0);
  const sum = { fKwhElapsed: z(), fBahtElapsed: z(), kwh: z(), base: z(), amount: z(), diffBaht: z() };
  for (const r of rows) {
    if (!r.ev) continue;
    const res = r.ev.result;
    sum.kwh = sum.kwh.plus(res.totalKwh);
    sum.base = sum.base.plus(res.baseAmount ?? 0);
    sum.amount = sum.amount.plus(res.amount ?? 0);
    if (r.forecast?.kwh) sum.fKwhElapsed = sum.fKwhElapsed.plus(r.forecast.kwh);
    if (r.forecast?.baht) sum.fBahtElapsed = sum.fBahtElapsed.plus(r.forecast.baht);
    if (res.diffBaht) sum.diffBaht = sum.diffBaht.plus(res.diffBaht);
  }
  const year = ctx.forecast.years.get(contractYear) ?? null;
  const diffKwh = sum.kwh.minus(sum.fKwhElapsed);
  const diffPct = sum.fKwhElapsed.gt(0) ? diffKwh.div(sum.fKwhElapsed).times(100).toDecimalPlaces(2) : null;
  const titleYearBE = parsePeriod(periodByIndex(ctx.site.firstPeriod, firstIdx)).y + 543;
  return { rows, year, sum, diffKwh, diffPct, titleYearBE, anyActual: rows.some((r) => r.ev) };
}

/** งวดปัจจุบัน (เดือนนี้ ตามเวลาไทย) — ค่าเริ่มต้นของตัวเลือกงวด */
export function currentPeriod(): Period {
  const t = new Date(Date.now() + 7 * 3600 * 1000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** หัวตารางเอกสารของงวด: ค่าอัตโนมัติ + ค่าที่ผู้ตรวจแก้เฉพาะงวดนี้ */
export function siteHeader(ctx: SiteContext, ev: SiteEval) {
  const auto = autoHeader({
    projectFullName: ctx.project.fullName,
    projectName: ctx.project.name,
    contractNo: ctx.project.contractNo,
    lifeYears: ctx.project.lifeYears,
    serviceStart: ctx.site.serviceStart,
    period: ev.period,
    index: ev.index,
    totalPeriods: ev.totalPeriods,
    tariffType: ctx.site.tariffType,
    readDate: ev.readDate,
    share: ev.share ? { pea: ev.share.pea.toString(), company: ev.share.company.toString() } : null,
    meterNos: ev.meters.filter((m) => m.active).map((m) => m.meterNo),
  });
  const overrides = parseOverrides(ev.bill?.headerOverrides);
  return { auto, overrides, values: effectiveHeader(auto, overrides) };
}
