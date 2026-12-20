import { describe, expect, it } from "vitest";
import { checkTable, defaultColumnMap, parseForecastText, toNumber } from "./forecastTable";

/** ข้อความจริงที่ tesseract อ่านได้จากภาพ "ตารางที่ 1 ประเมินค่าจัดการพลังงานกรณี PEA เป็นผู้ดำเนินการ" (มีเลขอ่านผิดบางช่อง) */
const OCR_TEXT = ` 5
 1
904,761 3,372,140 238,860 2,866,319 2,866,319 505.821
898,427 3,348,535 237,188 2,846,255 5712574 502,280
892,138 3,325,096 235,528 2,826,331 8,538,905 498,765
885,893 3,301,820 233879 2,806,547 11,345,452 495,273
879,692 3,278,707 232,242 2,786,901 14,132,353 491,806
873,534 3,255,756 230,616 2,767,393 16,899,746 488,363
867,420 3,232,966 229,002 2,748,021 19,647,767 484,945
861,348 3210335 227399 2,728,785 22,376,552 481,550
855318 3,187,863 225,807 2,709,684 25,086,236 478,179
849,331 3,165,548 224,226 2,690,716 21,776,952 474,832
843,386 3,143,389 222,651 2,671,881 30,448,833 471,508
837,482 3,121,385 221,098 2,653,178 33,102,011 468,207
831,620 3,099,536 219,550 2,634,605 35,736,616 464,931
825798 3,077,839 218014 2,616,163 38,352,779 461,676
820018 3,056,294 216,488 2,597,850 40,950,629 458,444.
814,278 3,034,900 216972 2,579,665 43,530,294 455,235
808,578 3,013,656 213,467 2,561,607 46,091,901 452,049
802,918 2,992,560 211,973 2543676 48,635,577 448,884
797.297 2971612 210,489 25525870 51,161,447 445,742
791,716 2950811 209.016 2,508,189 53,669,636 442,622
16,940,953 63,140,748 53,669,636 9,471,112
 1`;

describe("OCR ตารางประเมินค่าจัดการพลังงาน 20 ปี", () => {
  const t = parseForecastText(OCR_TEXT, 20);
  const map = defaultColumnMap(t.colCount);

  it("อ่านครบ 20 ปี + แถวรวม (ไม่มีคอลัมน์ปีที่ → เรียงตามลำดับ)", () => {
    expect(t.rows).toHaveLength(20);
    expect(t.colCount).toBe(6);
    expect(t.rows.map((r) => r.yearNo)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(t.totals!.map(String)).toEqual(["16940953", "63140748", "53669636", "9471112"]);
  });

  it("หน่วย/ปี และค่าผลประหยัด/ปี ตรงกับภาพ (คอลัมน์ที่ใช้คำนวณ)", () => {
    expect(t.rows[0].cols[map.kwh].toString()).toBe("904761");
    expect(t.rows[0].cols[map.savings!].toString()).toBe("3372140");
    expect(t.rows[18].cols[map.kwh].toString()).toBe("797297"); // OCR อ่าน 797.297
    expect(t.rows[19].cols[map.savings!].toString()).toBe("2950811");
    const sumKwh = t.rows.reduce((a, r) => a + r.cols[map.kwh].toNumber(), 0);
    const sumBaht = t.rows.reduce((a, r) => a + r.cols[map.savings!].toNumber(), 0);
    expect(sumKwh).toBe(16940953);
    expect(sumBaht).toBe(63140748);
  });

  it("จับเลขที่ OCR อ่านผิดได้ (ปี 10, 11, 16, 19) และแถวรวมผ่าน", () => {
    const bad = checkTable(t, map, 20).filter((c) => !c.ok).map((c) => c.yearNo);
    expect(bad).toEqual(expect.arrayContaining([10, 11, 16, 19]));
    expect(bad).not.toContain("รวม");
    expect(bad).not.toContain(1);
  });

  it("toNumber", () => {
    expect(toNumber("2,866,319").toString()).toBe("2866319");
    expect(toNumber("505.821").toString()).toBe("505821");
    expect(toNumber("1,097,609.00").toString()).toBe("1097609");
    expect(toNumber("75,396.7500").toString()).toBe("75396.75");
    expect(toNumber("281,011.67").toString()).toBe("281011.67");
  });
});
