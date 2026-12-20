import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parsePageExtras } from "./extraPages";
import { parseBillDocument } from "./billDocument";
import { verifyBill, type ProgramSide, type ProgStatRow } from "./verifyBill";

const fx = (f: string) => fs.readFileSync(path.join(__dirname, "__fixtures__", f), "utf8");

describe("อ่านหน้าอื่น ๆ ของเอกสาร", () => {
  it("SPP หน้า 3: สถิติรายเดือน (บาท = อัตรา) + ย้อนหลังรายปี", () => {
    const e = parsePageExtras(fx("fisheries-2026-11-p3.txt"));
    expect(e.statYearBE).toBe(2569);
    expect(e.stats?.map((r) => r.month)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(e.stats?.[5]).toMatchObject({ kwh: { on: "40004.2300" }, baht: { on: "3.5563" }, total: "54826.5700", amount: "175070.36" });
    expect(e.statTotal).toMatchObject({ total: "367038.4900", amount: "1167252.15", baht: null });
    expect(e.years).toEqual([{ yearBE: 2569, max: "73589.6400", min: "52122.9600", kwh: "367038.4900", amount: "1167252.15" }]);
  });
  it("SPP หน้า 5: ภาพประกอบการอ่านหน่วย", () => {
    const e = parsePageExtras(fx("fisheries-2026-11-p5.txt"));
    expect(e.photoPeriod).toBe("2026-11");
    expect(e.photos?.[0]).toEqual({ meterNo: "213140424", date: "2026-12-01", total: "65363.4000", latest: { on: "44361.6300", off: "5389.7900", hol: "15612.0100" } });
  });
  it("TC หน้า 3 / 5 / 6: รหัสมิเตอร์, ตารางตามเครื่องวัด, สถิติ (บาท = ยอดเงิน)", () => {
    const c = parsePageExtras(fx("maerim-2026-10-p3.txt")).meterCodes!;
    expect(c).toMatchObject({ prevDate: "2026-09-20", lastDate: "2026-10-21" });
    expect(c.codes["111"]).toEqual({ prev: "287417.9034", last: "323043.0096" });
    const t = parsePageExtras(fx("maerim-2026-10-p5.txt"));
    expect(t.meterTable?.[0]).toMatchObject({ meterNo: "WP079291", total: "35625.1062", latest: { on: "193345.0057" } });
    expect(t.meterTableSum?.total).toBe("35625.1062");
    const s = parsePageExtras(fx("maerim-2026-10-p6.txt"));
    expect(s.stats).toHaveLength(10);
    expect(s.stats?.[0].baht.on).toBe("65139.38");
    expect(s.statTotal?.baht?.on).toBe("606697.30");
  });
});

describe("ตรวจหน้าสถิติรายเดือนทีละช่อง", () => {
  const e = parsePageExtras(fx("fisheries-2026-11-p3.txt"));
  const rows: ProgStatRow[] = Array.from({ length: 12 }, (_, i) => {
    const d = e.stats!.find((r) => r.month === i + 1);
    return d
      ? { month: i + 1, has: true, kwh: d.kwh, rate: { on: "3.5563", off: "2.2131", hol: "2.2131" }, lines: null, total: d.total, amount: d.amount }
      : { month: i + 1, has: false, kwh: null, rate: null, lines: null, total: null, amount: null };
  });
  const prog = (r: ProgStatRow[]): ProgramSide => ({
    period: "2026-11", rangeStart: null, meters: [], siteKwh: null, baseRate: null, paidRate: null, amountLines: null, amount: null, pea: null, company: null, share: null,
    monthStats: { yearCE: 2026, rows: r },
  });
  const run = (r: ProgStatRow[]) => verifyBill({ ...parseBillDocument("", []), exact: true, pages: [{ pageNo: 3, extras: e }] }, prog(r));
  it("ตรงทุกช่อง", () => {
    const items = run(rows).filter((x) => x.id.includes("stat-"));
    expect(items.length).toBeGreaterThan(40);
    expect(items.filter((x) => x.status !== "ok")).toEqual([]);
  });
  it("ต่าง 0.01 ในเดือนเดียวก็แจ้ง (ทั้งช่องเดือนและแถวรวม)", () => {
    const bad = rows.map((r) => (r.month === 9 ? { ...r, amount: "172597.88" } : r));
    const mm = run(bad).filter((x) => x.status === "mismatch").map((x) => x.id);
    expect(mm).toEqual(["p3-stat-9-amount", "p3-stat-sum-amount"]);
  });
});
