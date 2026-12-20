import { describe, expect, it } from "vitest";
import { parseBillDocument, type MeterRef } from "./billDocument";
import { OCR_P1, OCR_P2, OCR_P3, OCR_P4 } from "./fixtures/fisheriesOcr";

/** เลขอ่านจริง (ล่าสุด A/B/C) จาก Excel ตรวจบิล กรมประมง งวด 1–4 */
const TRUTH: Record<string, Record<string, [string, string, string]>> = {
  p1: {"213140424": ["8813.8600", "1072.8700", "2239.4500"], "213140429": ["7709.1200", "1096.1200", "2190.5700"], "213140440": ["11743.0000", "1431.5100", "3489.1700"], "213140441": ["4316.4400", "486.2800", "777.6800"], "213140446": ["6481.3000", "690.7800", "1207.2800"], "213140447": ["16078.0300", "1909.7700", "1856.4100"]},
  p2: {"213140424": ["17130.2400", "2068.6300", "5153.3400"], "213140429": ["14929.3100", "2069.0200", "4985.1500"], "213140440": ["21656.8200", "2699.9800", "7428.4800"], "213140441": ["7898.2600", "921.9200", "1279.4000"], "213140446": ["12673.8200", "1354.6100", "2106.9800"], "213140447": ["31405.8100", "3701.8300", "3935.5600"]},
  p3: {"213140424": ["24392.4500", "2943.1200", "8462.0400"], "213140429": ["21161.8600", "2889.1900", "7963.9200"], "213140440": ["30199.4200", "3764.7400", "11563.1300"], "213140441": ["10593.2500", "1271.6600", "1591.0600"], "213140446": ["18028.7900", "1932.8000", "2664.1100"], "213140447": ["45090.2300", "5386.4400", "6121.5500"]},
  p4: {"213140424": ["31238.8500", "3641.8900", "10841.8500"], "213140429": ["26389.2700", "3518.4200", "10030.7900"], "213140440": ["37962.4600", "4615.1300", "14566.0200"], "213140441": ["13050.2400", "1566.7400", "1916.4000"], "213140446": ["23013.8700", "2420.1700", "3256.1500"], "213140447": ["57222.6600", "6766.3300", "8071.7200"]},
};
const ORDER = ["213140424", "213140429", "213140440", "213140441", "213140446", "213140447"];
const ZERO = { on: "0", off: "0", hol: "0" };
const refs = (prev: string | null): MeterRef[] =>
  ORDER.map((no) => ({ meterNo: no, previous: prev ? { on: TRUTH[prev][no][0], off: TRUTH[prev][no][1], hol: TRUTH[prev][no][2] } : ZERO }));

function score(res: ReturnType<typeof parseBillDocument>, truth: Record<string, [string, string, string]>) {
  let right = 0, wrong = 0, blank = 0, wrongOk = 0;
  for (const m of res.meters)
    m.rows.forEach((r, i) => {
      const want = Number(truth[m.meterNo][i]).toFixed(4);
      if (!r.latest) blank++;
      else if (r.latest === want) right++;
      else { wrong++; if (r.status === "ok") wrongOk++; }
    });
  return { right, wrong, blank, wrongOk };
}

describe("อ่านเอกสารสรุปค่าจัดการพลังงาน (กรมประมง) จาก OCR ที่มีข้อผิดพลาดจริง", () => {
  const cases: [string, string, string | null, string, string][] = [
    ["p1", OCR_P1, null, "2026-07-01", "236921.64"],
    ["p2", OCR_P2, "p1", "2026-08-01", "222397.58"],
    ["p3", OCR_P3, "p2", "2026-09-01", "197379.85"],
    ["p4", OCR_P4, "p3", "2026-10-01", "172597.87"],
  ];
  for (const [name, text, prev, readDate] of cases) {
    it(`${name}: วันที่อ่าน, ครบ 6 มิเตอร์, ไม่มีค่าที่ผิดแต่ขึ้นว่า "ตรง"`, () => {
      const res = parseBillDocument(text, refs(prev));
      expect(res.readDate).toBe(readDate);
      expect(res.meters).toHaveLength(6);
      const s = score(res, TRUTH[name]);
      // สิ่งสำคัญที่สุด: ค่าที่ระบบบอกว่า "ตรง" ต้องถูกจริงเสมอ
      expect(s.wrongOk).toBe(0);
      // อ่านถูกได้ส่วนใหญ่ (ที่เหลือแสดงเป็น ไม่มั่นใจ/อ่านไม่ได้ ให้ผู้ใช้ตรวจ)
      expect(s.right).toBeGreaterThanOrEqual(name === "p1" ? 12 : 15);
      console.log(name, s, res.meters.map((m) => m.rows.map((r) => r.status[0]).join("")).join(" "));
    });
  }

  it("งวด 2: ค่าจัดการรวม ส่วน กฟภ. และบริษัท อ่านได้ (ใช้เทียบกับที่ระบบคำนวณ)", () => {
    const res = parseBillDocument(OCR_P2, refs("p1"));
    expect(res.calc.total).toBe("222397.58");
    expect(res.calc.company).toBe("195198.36");
    expect(res.calc.kwh.on).toBe("50552.5100");
  });

  it("ถ้า 'ครั้งก่อน' ในเอกสารไม่ตรงกับระบบ → ไม่ตรง (mismatch)", () => {
    const r = refs("p1");
    r[0] = { ...r[0], previous: { on: "8800.0000", off: "1072.8700", hol: "2239.4500" } };
    const res = parseBillDocument(OCR_P2, r);
    const m = res.meters.find((x) => x.meterNo === "213140424")!;
    expect(["mismatch", "uncertain"]).toContain(m.rows[0].status);
    expect(m.rows[0].status).not.toBe("ok");
  });
});
