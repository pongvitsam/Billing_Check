/**
 * ตัวเลขจริงจาก Excel ตรวจบิลของผู้ใช้ (งวด พ.ย. 2569) หลายบริษัท/หลายส่วนลด
 * ใช้ยืนยันว่าสูตรของระบบให้ผลเท่ากับไฟล์ที่ใช้ตรวจอยู่จริง
 */
import { describe, expect, it } from "vitest";
import { D } from "./decimal";
import { computeSitePeriod, paidFromDiscount, tou, type MeterUsage } from "./billing";

const BASE = tou("4.1839", "2.6037", "2.6037");
const ok = (on: string, off: string, hol: string): MeterUsage => ({ status: "ok", kwh: tou(on, off, hol), negativeKeys: [] });
function run(kwh: [string, string, string], discount: string, pea: string, company: string, forecast?: [string, string]) {
  const paid = paidFromDiscount(BASE, tou(discount, discount, discount));
  return computeSitePeriod({
    meters: [{ meterId: "m", meterNo: "M", usage: ok(...kwh) }],
    baseRate: BASE,
    paidRate: paid,
    share: { pea: D(pea), company: D(company) },
    vatPct: D(0),
    forecast: forecast ? { kwh: D(forecast[0]), baht: D(forecast[1]) } : null,
    thresholds: { lowPct: D(0), highPct: D(10000) },
  });
}

describe("เรทหลังส่วนลดตามสัญญาแต่ละแบบ = ROUND(เรทฐาน × (1 − ส่วนลด), 4)", () => {
  it.each([
    ["25", "3.1379", "1.9528"],
    ["20", "3.3471", "2.0830"],
    ["16", "3.5145", "2.1871"],
    ["15", "3.5563", "2.2131"],
    ["10", "3.7655", "2.3433"],
  ])("ส่วนลด %s%%", (d, on, off) => {
    const p = paidFromDiscount(BASE, tou(d, d, d));
    expect([p.on.toFixed(4), p.off.toFixed(4)]).toEqual([on, off]);
  });
});

describe("ผลคำนวณตรงกับ Excel ของผู้ใช้ (พ.ย. 2569)", () => {
  it("แม่ริม 11/240 (25%, 13.55/86.45)", () => {
    const r = run(["17679.3554", "1703.3837", "9840.39"], "25", "13.55", "86.45", ["33400", "1097609"]);
    expect(r.amountLines!.on.toFixed(2)).toBe("55476.05");
    expect(r.amountLines!.off.toFixed(2)).toBe("3326.37");
    expect(r.amountLines!.hol.toFixed(2)).toBe("19216.31");
    expect(r.amount!.toFixed(2)).toBe("78018.73");
    expect(r.peaShare!.toFixed(2)).toBe("10571.54");
    expect(r.companyShare!.toFixed(2)).toBe("67447.19");
    expect(r.baseAmount!.toFixed(2)).toBe("104025.18");
  });

  it("สวนสัตว์นครราชสีมา (10%, 11.06/88.94) — ตรงกับบิล PDF ของบริษัท", () => {
    const r = run(["27404.03", "3593.82", "13592.50"], "10", "11.06", "88.94");
    expect([r.amountLines!.on, r.amountLines!.off, r.amountLines!.hol].map((x) => x.toFixed(2))).toEqual(["103189.87", "8421.40", "31851.31"]);
    expect(r.amount!.toFixed(2)).toBe("143462.58");
    expect(r.peaShare!.toFixed(2)).toBe("15866.96");
    expect(r.companyShare!.toFixed(2)).toBe("127595.62");
    expect(r.baseAmount!.toFixed(2)).toBe("159403.74");
  });

  it("PTT คลองหลวง (20%, 12.01/87.99)", () => {
    const r = run(["2114.9528", "229.5989", "914.9673"], "20", "12.01", "87.99");
    expect(r.amount!.toFixed(2)).toBe("9463.09");
    expect(r.peaShare!.toFixed(2)).toBe("1136.52");
    expect(r.companyShare!.toFixed(2)).toBe("8326.57");
  });

  it("รพ.ธัญญารักษ์ 2 มิเตอร์ (10%, 11.35/88.65)", () => {
    const r = run(["11595.3286", "1632.5831", "5499.5118"], "10", "11.35", "88.65");
    expect(r.amount!.toFixed(2)).toBe("60374.85");
    expect(r.peaShare!.toFixed(2)).toBe("6852.55");
    expect(r.companyShare!.toFixed(2)).toBe("53522.30");
    expect(r.baseAmount!.toFixed(2)).toBe("67083.54");
  });

  it("มทร.อีสาน อาคาร 4 มิเตอร์ (15%, 12.05/87.95)", () => {
    const r = run(["25326.5125", "5021.0816", "7617.7431"], "15", "12.05", "87.95");
    expect(r.amount!.toFixed(2)).toBe("118039.67");
    expect(r.peaShare!.toFixed(2)).toBe("14223.78");
    expect(r.companyShare!.toFixed(2)).toBe("103815.89");
  });

  it("มทร.อีสาน โรงเรือน (15%, 12/88) — เลขอ่าน 3 ตำแหน่ง", () => {
    const r = run(["12939.882", "1831.64", "3997.907"], "15", "12", "88");
    expect(r.amount!.toFixed(2)).toBe("58919.47");
    expect(r.peaShare!.toFixed(2)).toBe("7070.34");
    expect(r.companyShare!.toFixed(2)).toBe("51849.13");
  });

  it("ราชภัฏวไลยอลงกรณ์ 10 มิเตอร์ (16%, 13/87)", () => {
    const r = run(["65773.6773", "8774.951", "31423.9552"], "16", "13", "87");
    expect(r.amount!.toFixed(2)).toBe("319080.62");
    expect(r.peaShare!.toFixed(2)).toBe("41480.48");
    expect(r.companyShare!.toFixed(2)).toBe("277600.14");
  });

  it("กรมประมง: ส่วนบริษัท = รวม − ส่วน กฟภ. (วิธี remainder)", () => {
    const paid = paidFromDiscount(BASE, tou("15", "15", "15"));
    const r = computeSitePeriod({
      meters: [{ meterId: "m", meterNo: "M", usage: ok("1000.01", "200.02", "300.03") }],
      baseRate: BASE,
      paidRate: paid,
      share: { pea: D("12.23"), company: D("87.77") },
      vatPct: D(0),
      forecast: null,
      thresholds: { lowPct: D(0), highPct: D(10000) },
    });
    expect(r.peaShare!.plus(r.companyShare!).toFixed(2)).toBe(r.amount!.toFixed(2));
    expect(r.companyShare!.toFixed(2)).toBe(r.amount!.minus(r.peaShare!).toFixed(2));
    // ตัวเลขจริง กรมประมง พ.ย. 69: รวม 175,070.36 → กฟภ. 21,411.11 → บริษัท 153,659.25
    expect(D("175070.36").times("12.23").div(100).toDecimalPlaces(2).toFixed(2)).toBe("21411.11");
    expect(D("175070.36").minus("21411.11").toFixed(2)).toBe("153659.25");
  });

  it("คิดส่วน กฟภ. ก่อน แล้วบริษัท = รวม − กฟภ. → รวมสองส่วนเท่ายอดค่าจัดการเสมอ", () => {
    // ใช้เรท 1.0000 ให้ค่าจัดการ = หน่วย พอดี จะได้ทดสอบทุกยอดเงินระดับสตางค์
    const calc = (cents: number) =>
      computeSitePeriod({
        meters: [{ meterId: "m", meterNo: "M", usage: ok((cents / 100).toFixed(2), "0", "0") }],
        baseRate: tou("1", "1", "1"),
        paidRate: tou("1", "1", "1"),
        share: { pea: D("13.55"), company: D("86.45") },
        vatPct: D(0),
        forecast: null,
        thresholds: { lowPct: D(0), highPct: D(10000) },
      });
    for (let cents = 1; cents <= 20000; cents += 7) {
      const r = calc(cents);
      expect(r.peaShare!.eq(r.amount!.times("13.55").div(100).toDecimalPlaces(2, 4))).toBe(true);
      expect(r.peaShare!.plus(r.companyShare!).eq(r.amount!)).toBe(true);
    }
  });

  it("โชคชัย (ระยะ NE, 25%)", () => {
    const r = run(["10483.9623", "1420.0397", "4845.0834"], "25", "13.55", "86.45");
    expect(r.amount!.toFixed(2)).toBe("45132.16");
    expect(r.peaShare!.toFixed(2)).toBe("6115.41");
    expect(r.companyShare!.toFixed(2)).toBe("39016.75");
    expect(r.baseAmount!.toFixed(2)).toBe("60176.35");
  });
});

describe("กรมประมง เขตจตุจักร ก.ค. 2569 (เอกสารที่ผู้ใช้ส่งมา) — 6 มิเตอร์, เลขอ่าน 2 ตำแหน่ง", () => {
  // [latest A, B, C], [previous A, B, C] ต่อมิเตอร์ ตามเอกสาร
  const M: [string, [string, string, string], [string, string, string]][] = [
    ["213140424", ["17130.24", "2068.63", "5153.34"], ["8813.86", "1072.87", "2239.45"]],
    ["213140429", ["14929.31", "2069.02", "4985.15"], ["7709.12", "1096.12", "2190.57"]],
    ["213140440", ["21656.82", "2699.98", "7428.48"], ["11743.00", "1431.51", "3489.17"]],
    ["213140441", ["7898.26", "921.92", "1279.40"], ["4316.44", "486.28", "777.68"]],
    ["213140446", ["12673.82", "1354.61", "2106.98"], ["6481.30", "690.78", "1207.28"]],
    ["213140447", ["31405.81", "3701.83", "3935.56"], ["16078.03", "1909.77", "1856.41"]],
  ];
  it("งวดที่ 2/240 = ก.ค. 2569, ช่วงอ่าน 01/07/2569-31/07/2569", async () => {
    const { defaultFirstPeriod, periodIndex, periodOfReadDate, readRange, dateSlashTH } = await import("./period");
    const start = new Date("2026-06-01");
    const read = new Date("2026-08-01");
    const fp = defaultFirstPeriod(start);
    expect(fp).toBe("2026-06");
    expect(periodOfReadDate(read)).toBe("2026-07");
    expect(periodIndex(fp, "2026-07")).toBe(2);
    const r = readRange(2, start, new Date("2026-07-01"), read);
    expect(`${dateSlashTH(r.start)}-${dateSlashTH(r.end)}`).toBe("01/07/2569-31/07/2569");
  });
  it("หน่วยรวม ค่าจัดการ ส่วนแบ่ง ตรงกับเอกสาร (15%, 12.23/87.77, บริษัท = รวม − กฟภ.)", async () => {
    const { computeMeterUsage } = await import("./billing");
    const meters = M.map(([no, l, p]) => ({ meterId: no, meterNo: no, usage: computeMeterUsage({ active: true, latest: tou(...l), previous: tou(...p) }) }));
    expect(meters[0].usage.kwh!.on.toFixed(4)).toBe("8316.3800");
    const r = computeSitePeriod({
      meters,
      baseRate: BASE,
      paidRate: paidFromDiscount(BASE, tou("15", "15", "15")),
      share: { pea: D("12.23"), company: D("87.77") },
      vatPct: D(7),
      forecast: null,
      thresholds: { lowPct: D(0), highPct: D(10000) },
    });
    expect([r.kwh.on, r.kwh.off, r.kwh.hol].map((x) => x.toFixed(4))).toEqual(["50552.5100", "6128.6600", "13128.3500"]);
    expect([r.amountLines!.on, r.amountLines!.off, r.amountLines!.hol].map((x) => x.toFixed(2))).toEqual(["179779.89", "13563.34", "29054.35"]);
    expect(r.amount!.toFixed(2)).toBe("222397.58");
    expect(r.peaShare!.toFixed(2)).toBe("27199.22");
    expect(r.companyShare!.toFixed(2)).toBe("195198.36");
    expect(r.vat!.toFixed(2)).toBe("15567.83"); // VAT 7% (แสดงเพิ่ม ไม่กระทบส่วนแบ่ง)
  });
});
