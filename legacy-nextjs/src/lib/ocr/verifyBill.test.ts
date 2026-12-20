import { describe, expect, it } from "vitest";
import { parseBillDocument, type BillDocResult, type MeterRef, type Tk } from "./billDocument";
import { verifyBill, looksLikeOcrSlip, type LatestState, type ProgramSide } from "./verifyBill";
import { OCR_P1, OCR_P2, OCR_P3, OCR_P4 } from "./fixtures/fisheriesOcr";
import { computeMeterUsage, computeSitePeriod, tou, type Tou } from "../calc/billing";
import { D } from "../calc/decimal";

const TOUS: Tk[] = ["on", "off", "hol"];
const s3 = (t: Tou) => ({ on: t.on.toFixed(4), off: t.off.toFixed(4), hol: t.hol.toFixed(4) });
const BASE = tou("4.1839", "2.6037", "2.6037");
const PAID = tou("3.5563", "2.2131", "2.2131");
const SHARE = { pea: "12.23", company: "87.77" };

/** จำลองฝั่งโปรแกรม: ใช้เลขล่าสุด (จากภาพหรือที่ผู้ใช้แก้) + ครั้งก่อนในระบบ → คำนวณด้วยโมดูลเดียวกับแอป */
function program(
  period: string,
  rangeStart: string,
  meters: { meterNo: string; previous: Record<Tk, string>; latest: Record<Tk, string | null>; state: Record<Tk, LatestState> }[],
): ProgramSide {
  const evald = meters.map((m) => {
    const latest = TOUS.every((t) => m.latest[t]) ? tou(m.latest.on!, m.latest.off!, m.latest.hol!) : null;
    const previous = tou(m.previous.on, m.previous.off, m.previous.hol);
    return { m, usage: computeMeterUsage({ active: true, latest, previous }) };
  });
  const res = computeSitePeriod({
    meters: evald.map((e) => ({ meterId: e.m.meterNo, meterNo: e.m.meterNo, usage: e.usage })),
    baseRate: BASE,
    paidRate: PAID,
    share: { pea: D(SHARE.pea), company: D(SHARE.company) },
    vatPct: D(7),
    forecast: null,
    thresholds: { lowPct: D(50), highPct: D(150) },
  });
  return {
    period,
    rangeStart,
    meters: evald.map((e) => ({
      meterNo: e.m.meterNo,
      name: "",
      previous: e.m.previous,
      latest: e.m.latest,
      kwh: e.usage.kwh ? s3(e.usage.kwh) : null,
      latestState: e.m.state,
    })),
    siteKwh: res.complete ? s3(res.kwh) : null,
    baseRate: s3(BASE),
    paidRate: s3(PAID),
    amountLines: res.amountLines ? { on: res.amountLines.on.toFixed(2), off: res.amountLines.off.toFixed(2), hol: res.amountLines.hol.toFixed(2) } : null,
    amount: res.amount?.toFixed(2) ?? null,
    pea: res.peaShare?.toFixed(2) ?? null,
    company: res.companyShare?.toFixed(2) ?? null,
    share: SHARE,
  };
}

/** ฟอร์มหลังเติมจากภาพ: เลขล่าสุด = ที่ตัวอ่านเลือก, สถานะตามผลอ่าน */
function fromDoc(doc: BillDocResult, prev: Record<string, Record<Tk, string>>) {
  return doc.meters.map((m) => ({
    meterNo: m.meterNo,
    previous: prev[m.meterNo],
    latest: Object.fromEntries(m.rows.map((r) => [r.tou, r.latest])) as Record<Tk, string | null>,
    state: Object.fromEntries(m.rows.map((r) => [r.tou, r.status === "mismatch" ? "ok" : r.status])) as Record<Tk, LatestState>,
  }));
}

// ---------------------------------------------------------------- เอกสารจริง (กรมประมง งวด 1–4)

const TRUTH: Record<string, Record<string, [string, string, string]>> = {
  p1: {"213140424": ["8813.8600", "1072.8700", "2239.4500"], "213140429": ["7709.1200", "1096.1200", "2190.5700"], "213140440": ["11743.0000", "1431.5100", "3489.1700"], "213140441": ["4316.4400", "486.2800", "777.6800"], "213140446": ["6481.3000", "690.7800", "1207.2800"], "213140447": ["16078.0300", "1909.7700", "1856.4100"]},
  p2: {"213140424": ["17130.2400", "2068.6300", "5153.3400"], "213140429": ["14929.3100", "2069.0200", "4985.1500"], "213140440": ["21656.8200", "2699.9800", "7428.4800"], "213140441": ["7898.2600", "921.9200", "1279.4000"], "213140446": ["12673.8200", "1354.6100", "2106.9800"], "213140447": ["31405.8100", "3701.8300", "3935.5600"]},
  p3: {"213140424": ["24392.4500", "2943.1200", "8462.0400"], "213140429": ["21161.8600", "2889.1900", "7963.9200"], "213140440": ["30199.4200", "3764.7400", "11563.1300"], "213140441": ["10593.2500", "1271.6600", "1591.0600"], "213140446": ["18028.7900", "1932.8000", "2664.1100"], "213140447": ["45090.2300", "5386.4400", "6121.5500"]},
  p4: {"213140424": ["31238.8500", "3641.8900", "10841.8500"], "213140429": ["26389.2700", "3518.4200", "10030.7900"], "213140440": ["37962.4600", "4615.1300", "14566.0200"], "213140441": ["13050.2400", "1566.7400", "1916.4000"], "213140446": ["23013.8700", "2420.1700", "3256.1500"], "213140447": ["57222.6600", "6766.3300", "8071.7200"]},
};
const ORDER = ["213140424", "213140429", "213140440", "213140441", "213140446", "213140447"];
const prevOf = (key: string | null) =>
  Object.fromEntries(ORDER.map((no) => [no, key ? { on: TRUTH[key][no][0], off: TRUTH[key][no][1], hol: TRUTH[key][no][2] } : { on: "0", off: "0", hol: "0" }]));
const refs = (key: string | null): MeterRef[] => ORDER.map((no) => ({ meterNo: no, previous: prevOf(key)[no] }));

describe("ตรวจเอกสารจริงทุกส่วน (กรมประมง งวด 1–4): เอกสารที่ถูกต้องต้องไม่ขึ้น 'ไม่ตรง'", () => {
  const cases: [string, string, string | null, string, string][] = [
    ["p1", OCR_P1, null, "2026-06", "2026-06-01"],
    ["p2", OCR_P2, "p1", "2026-07", "2026-07-01"],
    ["p3", OCR_P3, "p2", "2026-08", "2026-08-01"],
    ["p4", OCR_P4, "p3", "2026-09", "2026-09-01"],
  ];
  for (const [name, text, prev, period, start] of cases) {
    it(`${name}: หลังเติมจากภาพ — ไม่มีรายการ "ไม่ตรง"`, () => {
      const doc = parseBillDocument(text, refs(prev));
      const items = verifyBill(doc, program(period, start, fromDoc(doc, prevOf(prev))));
      const bad = items.filter((i) => i.status === "mismatch");
      expect(bad.map((b) => `${b.group} ${b.label}: ${b.doc} vs ${b.prog}`)).toEqual([]);
      expect(items.find((i) => i.id === "period")!.status).toBe("ok");
    });

    it(`${name}: เมื่อแก้เลขล่าสุดให้ถูกครบแล้ว — ยอดรวม/ส่วนแบ่งไม่ขึ้น "ไม่ตรง" และค่าที่อ่านชัดต้อง "ตรง"`, () => {
      const doc = parseBillDocument(text, refs(prev));
      const fixed = ORDER.map((no) => ({
        meterNo: no,
        previous: prevOf(prev)[no],
        latest: { on: TRUTH[name][no][0], off: TRUTH[name][no][1], hol: TRUTH[name][no][2] },
        state: { on: "manual", off: "manual", hol: "manual" } as Record<Tk, LatestState>,
      }));
      const items = verifyBill(doc, program(period, start, fixed));
      expect(items.filter((i) => i.status === "mismatch")).toEqual([]);
      // ค่าที่ทุกงวดอ่านได้ชัด: ค่าจัดการรวม
      const total = items.find((i) => i.id === "total")!;
      expect(["ok", "uncertain"]).toContain(total.status);
      const counts = items.reduce((a, i) => ({ ...a, [i.status]: (a[i.status] ?? 0) + 1 }), {} as Record<string, number>);
      expect(counts.ok).toBeGreaterThan(items.length * 0.6);
    });
  }

  it("p2: ยอดรวม 222,397.58 และส่วนบริษัท 195,198.36 ตรงกับที่โปรแกรมคำนวณ", () => {
    const doc = parseBillDocument(OCR_P2, refs("p1"));
    const fixed = ORDER.map((no) => ({
      meterNo: no, previous: prevOf("p1")[no],
      latest: { on: TRUTH.p2[no][0], off: TRUTH.p2[no][1], hol: TRUTH.p2[no][2] },
      state: { on: "manual", off: "manual", hol: "manual" } as Record<Tk, LatestState>,
    }));
    const items = verifyBill(doc, program("2026-07", "2026-07-01", fixed));
    const get = (id: string) => items.find((i) => i.id === id)!;
    expect(get("total")).toMatchObject({ status: "ok", prog: "222397.58" });
    expect(get("company")).toMatchObject({ status: "ok", prog: "195198.36" });
    // ภาพอ่านส่วน กฟภ. ได้ "2119.22" (จริง 27,199.22) → ต้องเป็น ไม่มั่นใจ ไม่ใช่ ไม่ตรง
    expect(get("pea").status).toBe("uncertain");
  });
});

// ---------------------------------------------------------------- เอกสารสังเคราะห์ (ตัวเลขชัด) ใส่ความผิดพลาดเอง

/** เอกสาร 1 เครื่องวัด ครั้งก่อนในระบบ 1000/500/200 ล่าสุด 1100/520/230 */
function synth(o: { prevA?: string; kwhA?: string; totPrev?: string; totKwh?: string; paidA?: string; amtA?: string; total?: string; pea?: string; co?: string } = {}) {
  return `สรุปค่าจัดการพลังงาน 213140424
ช่วงเวลา 01/06/2569-30/06/2569
1 เครื่องวัดที่ 213140424 อาคาร
kWh ON PEAK RATE A 1,100.0000 ${o.prevA ?? "1,000.0000"} ${o.kwhA ?? "100.0000"}
kWh OFF PEAK RATE B 520.0000 500.0000 20.0000
kWh HOLIDAY RATE C 230.0000 200.0000 30.0000
รวม 1,850.0000 ${o.totPrev ?? "1,700.0000"} ${o.totKwh ?? "150.0000"}
ส่วนลด 15% ต่อหน่วย
kWh ON PEAK ${o.kwhA ?? "100.0000"} 4.1839 ${o.paidA ?? "3.5563"} ${o.amtA ?? "355.63"}
kWh OFF PEAK 20.0000 2.6037 2.2131 44.26
kWh HOLIDAY 30.0000 2.6037 2.2131 66.39
รวมค่าจัดการพลังงาน ${o.total ?? "466.28"}
ส่วนของ กฟภ. 12.23% เป็นเงิน ${o.pea ?? "57.03"}
ส่วนของบริษัท 87.77% เป็นเงิน ${o.co ?? "409.25"}`;
}
const SYS_PREV = { "213140424": { on: "1000", off: "500", hol: "200" } };
const SYS_REF: MeterRef[] = [{ meterNo: "213140424", previous: SYS_PREV["213140424"] }];
function check(text: string, state: LatestState = "ok") {
  const doc = parseBillDocument(text, SYS_REF);
  const items = verifyBill(
    doc,
    program("2026-06", "2026-06-01", [{ meterNo: "213140424", previous: SYS_PREV["213140424"], latest: { on: "1100", off: "520", hol: "230" }, state: { on: state, off: "ok", hol: "ok" } }]),
  );
  return { doc, items, get: (id: string) => items.find((i) => i.id === id)!, statuses: (st: string) => items.filter((i) => i.status === st).map((i) => i.id) };
}

describe("ตรวจเอกสารสังเคราะห์: บอกได้ว่าตัวไหนไม่ตรง / ไม่มั่นใจ", () => {
  it("เอกสารถูกทุกตัว → ตรงทุกรายการ", () => {
    const c = check(synth());
    expect(c.statuses("mismatch")).toEqual([]);
    expect(c.statuses("uncertain")).toEqual([]);
    expect(c.statuses("unreadable")).toEqual([]);
    expect(c.get("total")).toMatchObject({ doc: "466.28", prog: "466.28", status: "ok" });
  });

  it("บริษัทใช้เลขครั้งก่อนผิด (990 แทน 1000) และคำนวณต่อจากค่านั้น → ไม่ตรงทั้งสาย", () => {
    const c = check(synth({ prevA: "990.0000", kwhA: "110.0000", totPrev: "1,690.0000", totKwh: "160.0000", amtA: "391.19", total: "501.84", pea: "61.38", co: "440.46" }));
    const bad = c.statuses("mismatch");
    for (const id of ["213140424-on-prev", "213140424-on-kwh", "213140424-tot-prev", "213140424-tot-kwh", "calc-on-kwh", "calc-on-amount", "total", "pea", "company"]) expect(bad).toContain(id);
    // ส่วนที่ไม่เกี่ยว ต้องยังตรง
    expect(c.get("213140424-off-kwh").status).toBe("ok");
    expect(c.get("calc-on-paid").status).toBe("ok");
  });

  it("เรทหลังส่วนลดในเอกสารผิด (3.6000) → เรท/ค่าจัดการ/ยอดรวม ไม่ตรง", () => {
    const c = check(synth({ paidA: "3.6000", amtA: "360.00", total: "470.65", pea: "57.56", co: "413.09" }));
    const bad = c.statuses("mismatch");
    for (const id of ["calc-on-paid", "calc-on-amount", "total", "pea", "company"]) expect(bad).toContain(id);
    expect(c.get("calc-on-kwh").status).toBe("ok");
    expect(c.get("calc-on-base").status).toBe("ok");
  });

  it("เอกสารถูก แต่ภาพอ่านยอดรวมพลาด 1 หลัก → ไม่มั่นใจ (ไม่ใช่ไม่ตรง)", () => {
    const c = check(synth({ total: "466.23" }));
    expect(c.get("total").status).toBe("uncertain");
    expect(c.statuses("mismatch")).toEqual([]);
  });

  it("เลขล่าสุดยังไม่มั่นใจ → ส่วนที่คำนวณต่อจากค่านั้นเป็น ไม่มั่นใจ จนกว่าจะแก้", () => {
    const c = check(synth({ total: "501.84", amtA: "391.19", kwhA: "110.0000", prevA: "1,000.0000", totKwh: "160.0000" }), "uncertain");
    expect(c.get("213140424-on-latest").status).toBe("uncertain");
    expect(c.get("total").status).toBe("uncertain");
  });

  it("เอกสารเป็นงวดอื่น → แจ้งไม่ตรงที่รายการงวด", () => {
    const c = check(synth().replace("01/06/2569-30/06/2569", "01/07/2569-31/07/2569"));
    expect(c.get("period").status).toBe("mismatch");
  });
});

describe("งวดแรก vs งวดถัดไป", () => {
  it("งวดแรก: ไม่มีงวดก่อนในระบบ → อ่านทั้งครั้งก่อนและล่าสุดจากเอกสาร แล้วใช้ครั้งก่อนตามเอกสาร", () => {
    // ตัวอ่านไม่ได้รับเลขครั้งก่อนจากระบบ (previous = null) เพราะเป็นงวดแรก
    const doc = parseBillDocument(synth(), [{ meterNo: "213140424", previous: null }]);
    const rows = doc.meters[0].rows;
    expect(rows.map((r) => r.docPrevious)).toEqual(["1000.0000", "500.0000", "200.0000"]);
    expect(rows.map((r) => r.latest)).toEqual(["1100.0000", "520.0000", "230.0000"]);
    expect(rows.every((r) => r.docSelfConsistent && r.status === "ok")).toBe(true);
    // ฟอร์มเติมครั้งก่อนจากเอกสาร → โปรแกรมคำนวณต่อ → ตรงทุกส่วน
    const prog = program("2026-06", "2026-06-01", [
      { meterNo: "213140424", previous: { on: "1000.0000", off: "500.0000", hol: "200.0000" }, latest: { on: "1100", off: "520", hol: "230" }, state: { on: "ok", off: "ok", hol: "ok" } },
    ]);
    prog.meters[0].firstReading = true;
    prog.meters[0].previousState = { on: "ok", off: "ok", hol: "ok" };
    const items = verifyBill(doc, prog);
    expect(items.filter((i) => i.status !== "ok").map((i) => i.id)).toEqual([]);
    expect(items.find((i) => i.id === "213140424-on-prev")!.label).toContain("งวดแรก");
  });

  it("งวดแรก: อ่านเลขครั้งก่อนไม่ชัด → ไม่มั่นใจ (ไม่ใช่ไม่ตรง)", () => {
    const doc = parseBillDocument(synth(), [{ meterNo: "213140424", previous: null }]);
    const prog = program("2026-06", "2026-06-01", [
      { meterNo: "213140424", previous: { on: "1000", off: "500", hol: "200" }, latest: { on: "1100", off: "520", hol: "230" }, state: { on: "ok", off: "ok", hol: "ok" } },
    ]);
    prog.meters[0].firstReading = true;
    prog.meters[0].previousState = { on: "uncertain", off: "ok", hol: "ok" };
    const items = verifyBill(doc, prog);
    expect(items.find((i) => i.id === "213140424-on-prev")!.status).toBe("uncertain");
    expect(items.filter((i) => i.status === "mismatch")).toEqual([]);
  });

  it("งวดถัดไป: ครั้งก่อนดึงจากงวดก่อนในระบบ แล้วเทียบกับเอกสาร", () => {
    const doc = parseBillDocument(synth(), SYS_REF);
    const prog = program("2026-07", "2026-06-01", [
      { meterNo: "213140424", previous: SYS_PREV["213140424"], latest: { on: "1100", off: "520", hol: "230" }, state: { on: "ok", off: "ok", hol: "ok" } },
    ]);
    prog.meters[0].previousFrom = "2026-05";
    const items = verifyBill(doc, prog);
    const prev = items.find((i) => i.id === "213140424-on-prev")!;
    expect(prev).toMatchObject({ status: "ok", prog: "1000" });
    expect(prev.label).toContain("ดึงจากงวด 2026-05");
  });
});

// ข้อความจริงที่ OCR อ่านได้จากภาพหัวตารางกรมประมง งวด 1 (ภาษาไทยอ่านไม่ได้ ตัวเลขผิดบางตัว)
const OCR_HEADER = `PEAIEMD)-15/202%
200 ( 260 daw )
1 Bue 2569
1/260
422
valid nag : 12.25% yin 87.77%
213140429, 213140440, 213180424, 2131480446, 213140841, 213140847`;
const HEADER = {
  projectName: "โครงการ...", contractNo: "PEA(EMD)-15/2023", contractLife: "20 ปี ( 240 เดือน )", serviceStart: "1 มิถุนายน 2569", feeMonth: "มิถุนายน 2569",
  periodNo: "1/240", tariffType: "4.2.2", readDate: "1 กรกฎาคม 2569", shareRatio: "การไฟฟ้าส่วนภูมิภาค : 12.23% บริษัท : 87.77%",
  meterNos: "213140424, 213140429, 213140440, 213140441, 213140446, 213140447",
};

describe("หัวตาราง", () => {
  const prog = (h = HEADER) => ({ ...program("2026-06", "2026-06-01", []), header: h });
  const hdr = (text: string, h = HEADER) => Object.fromEntries(verifyBill(parseBillDocument(text, []), prog(h)).filter((i) => i.id.startsWith("hdr-")).map((i) => [i.id.slice(4), i.status]));

  it("ภาพจริง (อ่านพลาดหลายตัว) → ไม่มีรายการ 'ไม่ตรง'", () => {
    const r = hdr(OCR_HEADER);
    expect(Object.values(r)).not.toContain("mismatch");
    expect(r).toMatchObject({ tariff: "ok", coPct: "ok", periodNo: "uncertain", peaPct: "uncertain", meterNos: "uncertain" });
  });

  it("ภาพชัด ตรงทุกช่อง", () => {
    const clean = `PEA(EMD)-15/2023\n20 ( 240 เดือน )\n1/240\n4.2.2\nการไฟฟ้า : 12.23% บริษัท : 87.77%\n213140429, 213140440, 213140424, 213140446, 213140441, 213140447`;
    const r = hdr(clean);
    expect(Object.values(r).every((s) => s === "ok")).toBe(true);
  });

  it("เอกสารใส่งวดผิด (2/240 แทน 1/240)", () => {
    const r = hdr(`1/240`, { ...HEADER, periodNo: "12/240" });
    expect(r.periodNo).toBe("mismatch");
  });

  it("ผู้ตรวจแก้หัวตารางงวดนี้ → เทียบกับค่าที่แก้", () => {
    const r = hdr(`4.2.2`, { ...HEADER, tariffType: "4.2.2" });
    expect(r.tariff).toBe("ok");
    expect(hdr(`4.2.2`, { ...HEADER, tariffType: "3.1.1" }).tariff).toBe("mismatch");
  });
});

describe("looksLikeOcrSlip", () => {
  it("รูปแบบที่ OCR อ่านพลาดบ่อย", () => {
    expect(looksLikeOcrSlip("46628", "46623")).toBe(true); // ต่าง 1 หลัก
    expect(looksLikeOcrSlip("2719922", "719922")).toBe(true); // ตกเลขนำหน้า
    expect(looksLikeOcrSlip("12345", "1245")).toBe(true); // ขาด 1 หลัก
    expect(looksLikeOcrSlip("50184", "46628")).toBe(false);
  });
});
