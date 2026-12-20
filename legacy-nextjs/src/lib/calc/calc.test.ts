import { describe, expect, it } from "vitest";
import { D, Decimal } from "./decimal";
import {
  computeMeterUsage,
  computeSitePeriod,
  discountPct,
  paidFromDiscount,
  pickEffective,
  tou,
  type MeterUsage,
  type SitePeriodResult,
} from "./billing";
import { buildForecastTable, fillByDegradation, forecastMonth, parseMonthRange, type ForecastInput } from "./forecast";
import { dateSlashTH, periodByIndex, periodIndex, readRange, shiftPeriod, contractYearOf, meterActiveIn, defaultFirstPeriod, defaultReadDate, periodOfReadDate, ymd } from "./period";
import { MAERIM } from "./fixtures/maerim";

const BASE = tou(MAERIM.base.on, MAERIM.base.off, MAERIM.base.hol);
const PAID = tou(MAERIM.paid.on, MAERIM.paid.off, MAERIM.paid.hol);
const SHARE = { pea: D(MAERIM.share.pea), company: D(MAERIM.share.company) };
const TH = { lowPct: D(50), highPct: D(150) };
const common = { baseRate: BASE, paidRate: PAID, share: SHARE, vatPct: D(0), thresholds: TH };

const ok = (on: string, off: string, hol: string): MeterUsage => ({ status: "ok", kwh: tou(on, off, hol), negativeKeys: [] });

// ---------------------------------------------------------------------------
// เกณฑ์ข้อ 10.1 (ปรับ): ต้องตรงกับเอกสารจริงของบริษัท — สถานีผลิตน้ำแม่ริม งวด 1–10
// ---------------------------------------------------------------------------
describe("แม่ริม งวด 1–10 ต้องตรงกับเอกสารบริษัททุกตัวเลข", () => {
  const fc: ForecastInput = {
    firstPeriod: MAERIM.firstPeriod,
    lifeYears: 20,
    years: new Map([[1, { kwh: D(MAERIM.forecastYear1.kwh), baht: D(MAERIM.forecastYear1.baht) }]]),
    overrides: new Map(),
  };
  const results: SitePeriodResult[] = [];
  let prev = tou(0, 0, 0); // งวดแรกเริ่มจาก 0
  let prevDate: Date | null = null;

  MAERIM.readings.forEach((r, idx) => {
    const exp = MAERIM.expected[idx];
    const n = periodIndex(MAERIM.firstPeriod, r.period);
    const latest = tou(r.on, r.off, r.hol);
    const usage = computeMeterUsage({ active: true, latest, previous: prev });
    const f = forecastMonth(fc, n)!;
    const res = computeSitePeriod({
      ...common,
      meters: [{ meterId: "m", meterNo: MAERIM.meterNo, usage }],
      forecast: { kwh: f.kwh, baht: f.baht },
    });
    results.push(res);
    const range = readRange(n, new Date(MAERIM.serviceStart), prevDate, new Date(r.readDate));

    it(`งวด ${exp.n}/240 (${r.period})`, () => {
      expect(n).toBe(exp.n);
      expect(`${dateSlashTH(range.start)}-${dateSlashTH(range.end)}`).toBe(exp.range);
      expect(res.complete).toBe(true);
      expect(res.totalKwh.toFixed(4)).toBe(D(exp.kwh).toFixed(4));
      expect(res.baseAmount!.toFixed(2)).toBe(exp.base);
      expect(res.amount!.toFixed(2)).toBe(exp.amount);
      if (exp.pea) expect(res.peaShare!.toFixed(2)).toBe(exp.pea);
      if (exp.co) expect(res.companyShare!.toFixed(2)).toBe(exp.co);
      expect(f.kwh!.toFixed(4)).toBe("33400.0000");
      expect(f.baht!.toFixed(2)).toBe("91467.42");
      expect(res.diffKwh!.toFixed(4)).toBe(D(exp.dk).toFixed(4));
      expect(res.diffBaht!.toFixed(2)).toBe(exp.db);
      expect(res.diffPct!.toFixed(2)).toBe(exp.dp);
    });
    prev = latest;
    prevDate = new Date(r.readDate);
  });

  it("ปัดเศษรายบรรทัด: งวด 10 = 95,514.17 (ไม่ใช่ 95,514.18)", () => {
    const r = results[9];
    expect(r.amountLines!.on.toFixed(2)).toBe(MAERIM.octLines.on);
    expect(r.amountLines!.off.toFixed(2)).toBe(MAERIM.octLines.off);
    expect(r.amountLines!.hol.toFixed(2)).toBe(MAERIM.octLines.hol);
  });

  it("แถวรวม 10 งวด + สถิติปี (สูงสุด/ต่ำสุด/รวมรายอัตรา)", () => {
    const sum = (f: (r: SitePeriodResult) => Decimal) => results.reduce((a, r) => a.plus(f(r)), D(0));
    expect(sum((r) => r.totalKwh).toFixed(4)).toBe(MAERIM.totals.kwh);
    expect(sum((r) => r.baseAmount!).toFixed(2)).toBe(MAERIM.totals.base);
    expect(sum((r) => r.amount!).toFixed(2)).toBe(MAERIM.totals.amount);
    const fk = sum((r) => r.forecastKwh!);
    const dk = sum((r) => r.totalKwh).minus(fk);
    expect(dk.toFixed(4)).toBe(MAERIM.totals.dk);
    expect(sum((r) => r.diffBaht!).toFixed(2)).toBe(MAERIM.totals.db);
    expect(dk.div(fk).times(100).toDecimalPlaces(2).toFixed(2)).toBe(MAERIM.totals.dp);
    expect(sum((r) => r.amountLines!.on).toFixed(2)).toBe(MAERIM.yearLineTotals.on);
    expect(sum((r) => r.amountLines!.off).toFixed(2)).toBe(MAERIM.yearLineTotals.off);
    expect(sum((r) => r.amountLines!.hol).toFixed(2)).toBe(MAERIM.yearLineTotals.hol);
    expect(Decimal.max(...results.map((r) => r.totalKwh)).toFixed(4)).toBe(MAERIM.yearMax);
    expect(Decimal.min(...results.map((r) => r.totalKwh)).toFixed(4)).toBe(MAERIM.yearMin);
  });

  it("เงินทุกช่องเป็นทศนิยม 2 ตำแหน่งเสมอ (ปัดแบบ ROUND ของ Excel)", () => {
    const money = (r: SitePeriodResult) => [
      ...(["on", "off", "hol"] as const).flatMap((k) => [r.amountLines![k], r.baseLines![k]]),
      r.amount!, r.baseAmount!, r.vat!, r.amountInclVat!, r.peaShare!, r.companyShare!, r.forecastBaht!, r.diffBaht!,
    ];
    for (const r of results) for (const v of money(r)) expect(v.decimalPlaces()).toBeLessThanOrEqual(2);
    // ค่าที่มีเศษหลายตำแหน่ง + VAT + ส่วนแบ่งแปลก ๆ ก็ยังเป็น 2 ตำแหน่ง
    const odd = computeSitePeriod({
      ...common,
      vatPct: D(7),
      share: { pea: D("13.5555"), company: D("86.4445") },
      forecast: { kwh: D("12345.6789"), baht: D("33333.33") },
      meters: [{ meterId: "m", meterNo: "M", usage: ok("1234.5678", "987.6543", "111.1111") }],
    });
    for (const v of money(odd)) expect(v.decimalPlaces()).toBeLessThanOrEqual(2);
    // ครึ่งหนึ่งปัดขึ้น: 0.005 → 0.01
    const half = computeSitePeriod({ ...common, paidRate: tou("0.5", "0", "0"), forecast: null, meters: [{ meterId: "m", meterNo: "M", usage: ok("0.01", "0", "0") }] });
    expect(half.amountLines!.on.toFixed(2)).toBe("0.01");
  });

  it("เทียบกับยอดบริษัท: ตรง / ไม่ตรง", () => {
    const usage = ok("21893.0624", "2404.9490", "11327.0948");
    const match = computeSitePeriod({
      ...common,
      forecast: null,
      meters: [{ meterId: "m", meterNo: "WP079291", usage }],
      company: { kwh: D("35625.1062"), amount: D("95514.17") },
    });
    expect(match.companyCheck!.amountMatch).toBe(true);
    expect(match.companyCheck!.kwhMatch).toBe(true);
    const mismatch = computeSitePeriod({
      ...common,
      forecast: null,
      meters: [{ meterId: "m", meterNo: "WP079291", usage }],
      company: { kwh: null, amount: D("95514.18") },
    });
    expect(mismatch.companyCheck!.amountMatch).toBe(false);
    expect(mismatch.companyCheck!.amountDiff!.toFixed(2)).toBe("0.01");
    expect(mismatch.issues.some((x) => x.code === "company_mismatch")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("computeMeterUsage", () => {
  it("ช่องล่าสุดว่าง → ยังไม่กรอก ไม่คำนวณ (กรณีแม่กวง พ.ย. 2569)", () => {
    expect(computeMeterUsage({ active: true, latest: null, previous: tou(102852, 0, 0) }).status).toBe("missing");
  });
  it("มิเตอร์ใหม่ไม่มีค่าเริ่มต้น → ห้ามคำนวณ (กรณีแม่กวง ม.ค. 2569)", () => {
    expect(computeMeterUsage({ active: true, latest: tou(9351, 0, 0), previous: null }).status).toBe("no_initial");
  });
  it("ล่าสุด < ครั้งก่อน → error ไม่คืนค่าติดลบ", () => {
    const r = computeMeterUsage({ active: true, latest: tou(4, 1, 3), previous: tou(1000, 2000, 500) });
    expect(r.status).toBe("negative");
    expect(r.kwh).toBeNull();
  });
  it("เปลี่ยนมิเตอร์: (เลขสุดท้ายเครื่องเก่า − ครั้งก่อน) + (ล่าสุด − เลขเริ่มเครื่องใหม่)", () => {
    const r = computeMeterUsage({
      active: true,
      latest: tou(50, 80, 10),
      previous: tou(1000, 2000, 500),
      reset: { oldFinal: tou(1100, 2150, 520), newStart: null },
    });
    expect(r.status).toBe("ok");
    expect([r.kwh!.on, r.kwh!.off, r.kwh!.hol].map(String)).toEqual(["150", "230", "30"]);
  });
  it("เปลี่ยนมิเตอร์โดยไม่ระบุเลขเครื่องเก่า → error", () => {
    const r = computeMeterUsage({ active: true, latest: tou(1, 1, 1), previous: tou(0, 0, 0), reset: { oldFinal: null, newStart: null } });
    expect(r.status).toBe("reset_incomplete");
  });
});

describe("ส่วนลด", () => {
  it("ส่วนลด = 25% จากเรทในเอกสาร", () => {
    const d = discountPct(BASE, PAID);
    expect(d.on.toDecimalPlaces(1).toString()).toBe("25");
    expect(d.off.toDecimalPlaces(1).toString()).toBe("25");
  });
  it("กรอก % ส่วนลด 25 → 3.1379 / 1.9528", () => {
    const p = paidFromDiscount(BASE, tou(25, 25, 25));
    expect([p.on.toFixed(4), p.off.toFixed(4), p.hol.toFixed(4)]).toEqual(["3.1379", "1.9528", "1.9528"]);
  });
});

describe("กฎตรวจสอบระดับสถานที่", () => {
  it("มิเตอร์ยังไม่กรอก → ไม่คืนยอดเงิน", () => {
    const r = computeSitePeriod({
      ...common,
      forecast: { kwh: D(13257), baht: null },
      meters: [{ meterId: "a", meterNo: "WP079287", usage: { status: "missing", kwh: null, negativeKeys: [] } }],
    });
    expect(r.complete).toBe(false);
    expect(r.amount).toBeNull();
  });
  it("ค่าทดสอบ 4,1,3 (บางละมุง) → ต่ำผิดปกติ ต้องยืนยัน", () => {
    const meters = [
      { meterId: "a", meterNo: "WP076098", usage: ok("4", "1", "3") },
      { meterId: "b", meterNo: "WP076099", usage: ok("4", "1", "3") },
    ];
    const r = computeSitePeriod({ ...common, forecast: { kwh: D(83715), baht: null }, meters });
    expect(r.anomaly).toBe("low");
    expect(r.complete).toBe(false);
    expect(computeSitePeriod({ ...common, forecast: { kwh: D(83715), baht: null }, meters, anomalyConfirmed: true }).complete).toBe(true);
  });
  it("ค่าสูง > 150% เตือน", () => {
    const r = computeSitePeriod({ ...common, forecast: { kwh: D(10000), baht: null }, meters: [{ meterId: "a", meterNo: "M", usage: ok("9000", "5000", "2000") }] });
    expect(r.anomaly).toBe("high");
  });
  it("เพิ่มมิเตอร์ตัวที่ 3 กลางปี — ยอดรวมไม่เพี้ยน", () => {
    const meters = [
      { meterId: "a", meterNo: "M1", usage: ok("100", "200", "50") },
      { meterId: "b", meterNo: "M2", usage: ok("100", "200", "50") },
      { meterId: "c", meterNo: "M3", usage: { status: "inactive" as const, kwh: null, negativeKeys: [] } },
    ];
    expect(computeSitePeriod({ ...common, forecast: null, meters }).totalKwh.toString()).toBe("700");
    meters[2].usage = ok("100", "200", "50");
    expect(computeSitePeriod({ ...common, forecast: null, meters }).totalKwh.toString()).toBe("1050");
  });
  it("VAT (ถ้าตั้งค่า)", () => {
    const r = computeSitePeriod({ ...common, vatPct: D(7), forecast: null, meters: [{ meterId: "a", meterNo: "M", usage: ok("1000", "0", "0") }] });
    expect(r.amount!.toFixed(2)).toBe("3137.90");
    expect(r.vat!.toFixed(2)).toBe("219.65");
  });
});

describe("เรทตามวันที่มีผล", () => {
  it("เปลี่ยนเรทใหม่ เดือนเก่ายังใช้เรทเดิม", () => {
    const rows = [
      { effectiveFrom: new Date("2025-01-01"), v: "old" },
      { effectiveFrom: new Date("2026-09-01"), v: "new" },
    ];
    expect(pickEffective(rows, new Date("2026-08-21"))!.v).toBe("old");
    expect(pickEffective(rows, new Date("2026-09-20"))!.v).toBe("new");
    expect(pickEffective(rows, new Date("2024-12-01"))).toBeNull();
  });
});

describe("งวด", () => {
  it("งวดที่ n และปีสัญญา", () => {
    expect(periodIndex("2026-01", "2026-10")).toBe(10);
    expect(periodIndex("2026-01", "2045-12")).toBe(240);
    expect(periodByIndex("2026-01", 13)).toBe("2027-01");
    expect(contractYearOf(12)).toBe(1);
    expect(contractYearOf(13)).toBe(2);
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
  });
  it("เดือนของงวด = เดือนของ (วันที่อ่าน − 1 วัน)", () => {
    // แม่ริม: เริ่ม 21 ธ.ค. 68 อ่าน 21 ม.ค. → ม.ค.; อ่าน 18 ก.พ. → ก.พ.
    expect(defaultFirstPeriod(new Date("2025-12-21"))).toBe("2026-01");
    expect(periodOfReadDate(new Date("2026-01-21"))).toBe("2026-01");
    expect(periodOfReadDate(new Date("2026-02-18"))).toBe("2026-02");
    // แม่กวง: เริ่ม 1 ม.ค. 69 บิลมา 1 ก.พ. → งวดที่ 1 = ม.ค. 69
    expect(defaultFirstPeriod(new Date("2026-01-01"))).toBe("2026-01");
    expect(periodOfReadDate(new Date("2026-02-01"))).toBe("2026-01");
    expect(ymd(defaultReadDate("2026-01", 1))).toBe("2026-02-01");
    expect(ymd(defaultReadDate("2026-12", 1))).toBe("2027-01-01");
    const r = readRange(1, new Date("2026-01-01"), null, defaultReadDate("2026-01", 1));
    expect(`${dateSlashTH(r.start)}-${dateSlashTH(r.end)}`).toBe("01/01/2569-31/01/2569");
    // ระยะ 1 เริ่ม 1 เม.ย. 68 → งวดที่ 1 = เม.ย. 68
    expect(defaultFirstPeriod(new Date("2025-04-01"))).toBe("2025-04");
    // เริ่ม 31 ม.ค. → อ่าน 28 ก.พ. → ช่วงจบ 27 ก.พ. → ก.พ.
    expect(defaultFirstPeriod(new Date("2025-01-31"))).toBe("2025-02");
  });
  it("มิเตอร์ติดตั้งกลางงวด/ถอดก่อนงวด", () => {
    const range = { start: new Date("2026-05-21"), end: new Date("2026-06-19") };
    expect(meterActiveIn(range, new Date("2026-06-01"), null)).toBe(true);
    expect(meterActiveIn(range, new Date("2026-06-25"), null)).toBe(false);
    expect(meterActiveIn(range, new Date("2025-01-01"), new Date("2026-05-01"))).toBe(false);
  });
});

describe("ประมาณการ", () => {
  const years = new Map(
    fillByDegradation({ kwh: D(400800), baht: D("1097609") }, D("0.5"), 25).map((y) => [y.yearNo, { kwh: y.kwh, baht: y.baht }]),
  );
  it("ครบ 240 เดือน (20 ปี) และ 300 เดือน (25 ปี)", () => {
    const t20 = buildForecastTable({ firstPeriod: "2026-01", lifeYears: 20, years, overrides: new Map() });
    const t25 = buildForecastTable({ firstPeriod: "2025-05", lifeYears: 25, years, overrides: new Map() });
    expect(t20).toHaveLength(240);
    expect(t25).toHaveLength(300);
    expect(t20[239].period).toBe("2045-12");
    expect(t20[239].contractYear).toBe(20);
    expect(t25.every((r) => r.kwh !== null)).toBe(true);
  });
  it("สูตรเสื่อม 0.5%/ปี", () => {
    expect(years.get(1)!.kwh.toFixed(4)).toBe("400800.0000");
    expect(years.get(2)!.kwh.toFixed(4)).toBe("398796.0000");
  });
  it("override เดือน 1-3 (บางละมุง 84,305) นอกนั้นใช้รายปี ÷ 12", () => {
    const overrides = new Map(parseMonthRange("1-3", 240).map((n) => [n, { kwh: D(84305), baht: null }]));
    const t = buildForecastTable({
      firstPeriod: "2025-05",
      lifeYears: 20,
      years: new Map([[1, { kwh: D(83715 * 12), baht: D(0) }]]),
      overrides,
    });
    expect(t.slice(0, 4).map((r) => r.kwh!.toString())).toEqual(["84305", "84305", "84305", "83715"]);
  });
  it("ปีที่ยังไม่มีข้อมูล → ไม่มีประมาณการ", () => {
    const f = forecastMonth({ firstPeriod: "2026-01", lifeYears: 20, years: new Map(), overrides: new Map() }, 5)!;
    expect(f.kwh).toBeNull();
    expect(f.source).toBe("none");
  });
});

describe("ประมาณการบาท/เดือน ปัด 2 ตำแหน่ง", () => {
  it("ปีละ 3,372,140 ÷ 12 = 281,011.67 (ไม่มีเศษเกิน 2 ตำแหน่ง)", () => {
    const f: ForecastInput = { firstPeriod: "2026-06", lifeYears: 20, years: new Map([[1, { kwh: D("904761"), baht: D("3372140") }]]), overrides: new Map() };
    const m = forecastMonth(f, 1)!;
    expect(m.baht!.toFixed(2)).toBe("281011.67");
    expect(m.baht!.decimalPlaces()).toBeLessThanOrEqual(2);
  });
});
