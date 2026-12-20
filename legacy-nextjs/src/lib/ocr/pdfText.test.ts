import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseBillDocument, parseCompRows } from "./billDocument";
import { verifyBill, type ProgramSide } from "./verifyBill";
import { itemsToLines } from "./pdfPages";

// ข้อความหน้า 1 ของ PDF บริษัท (แม่ริม งวด 10 ต.ค. 69) ที่ดึงจากไฟล์ด้วย PDF.js
const TEXT = fs.readFileSync(path.join(import.meta.dirname, "__fixtures__", "maerim-2026-10-p1.txt"), "utf8");
const PREV = { on: "171451.9433", off: "16966.4441", hol: "98999.5160" };

describe("อ่าน PDF ที่มีข้อความ (แม่ริม ต.ค. 69)", () => {
  const doc = parseBillDocument(TEXT, [{ meterNo: "WP079291", previous: PREV, lastKwh: null }]);

  it("เลขอ่าน / ตารางคำนวณ อ่านได้ครบและยืนยันได้ทุกค่า", () => {
    expect(doc.readDate).toBe("2026-10-21");
    expect(doc.meters[0].rows.map((r) => [r.latest, r.status])).toEqual([
      ["193345.0057", "ok"],
      ["19371.3931", "ok"],
      ["110326.6108", "ok"],
    ]);
    expect(doc.calc.paidRate).toEqual({ on: "3.1379", off: "1.9528", hol: "1.9528" });
    expect([doc.calc.total, doc.calc.pea, doc.calc.company, doc.calc.totalCheck]).toEqual(["95514.17", "12942.17", "82572.00", "ok"]);
  });

  it("หัวตารางภาษาไทยอ่านตามป้าย", () => {
    expect(doc.header).toMatchObject({
      contractNo: "PEA(EMD)-03/2024",
      contractYears: "20",
      serviceStart: "21 ธันวาคม พ.ศ. 2568",
      feeMonth: "ตุลาคม พ.ศ. 2569",
      periodNo: "10/240",
      tariff: "3.2.2",
      readDateText: "21 ตุลาคม พ.ศ. 2569",
      peaPct: "13.55",
      coPct: "86.45",
      meterNos: ["WP079291"],
    });
  });

  it("เทียบกับที่โปรแกรมคำนวณ → ตรงทุกช่อง (หัวตารางด้วย)", () => {
    const tou = (on: string, off: string, hol: string) => ({ on, off, hol });
    const prog: ProgramSide = {
      period: "2026-10",
      rangeStart: "2026-09-20",
      meters: [{ meterNo: "WP079291", name: "", previous: PREV, latest: tou("193345.0057", "19371.3931", "110326.6108"), kwh: tou("21893.0624", "2404.9490", "11327.0948"), latestState: tou("ok", "ok", "ok") as never, lastKwh: null }],
      siteKwh: tou("21893.0624", "2404.9490", "11327.0948"),
      baseRate: tou("4.1839", "2.6037", "2.6037"),
      paidRate: tou("3.1379", "1.9528", "1.9528"),
      amountLines: tou("68698.24", "4696.38", "22119.55"),
      amount: "95514.17",
      pea: "12942.17",
      company: "82572.00",
      share: { pea: "13.55", company: "86.45" },
      header: {
        projectName: "การประปาส่วนภูมิภาค ระยะที่ 2",
        contractNo: "PEA(EMD)-03/2024",
        contractLife: "20 ปี ( 240 เดือน )",
        serviceStart: "21 ธันวาคม 2568",
        feeMonth: "ตุลาคม 2569",
        periodNo: "10/240",
        tariffType: "3.2.2",
        readDate: "21 ตุลาคม 2569",
        shareRatio: "การไฟฟ้าส่วนภูมิภาค : 13.55% บริษัท : 86.45%",
        meterNos: "WP079291",
      },
    };
    const items = verifyBill(doc, prog);
    const notOk = items.filter((i) => i.status !== "ok" && !(i.status === "unreadable" && i.id.startsWith("hdr-contractLife")));
    expect(notOk.map((i) => `${i.id}:${i.status}`)).toEqual([]);
    expect(items.filter((i) => i.id.startsWith("hdr-")).length).toBeGreaterThanOrEqual(9);
    // เอกสารใส่เดือนผิด → ไม่ตรง
    const bad = verifyBill(parseBillDocument(TEXT.replace("ค่าจัดการพลังงานเดือน ตุลาคม", "ค่าจัดการพลังงานเดือน กันยายน"), [{ meterNo: "WP079291", previous: PREV, lastKwh: null }]), prog);
    expect(bad.find((i) => i.id === "hdr-feeMonth")?.status).toBe("mismatch");
    // PDF (exact) ประเภทอัตราต่างแค่หลักเดียว → ไม่ตรง (ไม่ใช่ "ไม่มั่นใจ" แบบภาพ)
    const t = verifyBill({ ...doc, exact: true }, { ...prog, header: { ...prog.header!, tariffType: "4.2.2" } });
    expect(t.find((i) => i.id === "hdr-tariff")?.status).toBe("mismatch");
  });
});

describe("itemsToLines", () => {
  it("รวมชิ้นข้อความเป็นบรรทัดตามตำแหน่ง", () => {
    const it = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });
    expect(itemsToLines([it("B", 50, 700), it("A", 10, 701), it("C", 10, 680)])).toBe("A B\nC");
  });
});

describe("อ่าน PDF กรมประมง มิ.ย. 69 (SPP, 6 มิเตอร์, ฟอนต์ไทยแมป า→ำ)", () => {
  const text = fs.readFileSync(path.join(import.meta.dirname, "__fixtures__", "fisheries-2026-06-p1.txt"), "utf8");
  const ids = ["213140424", "213140429", "213140440", "213140441", "213140446", "213140447"];
  const doc = parseBillDocument(text, ids.map((meterNo) => ({ meterNo, previous: null, lastKwh: null })));

  it("อ่านเลขอ่านทุกมิเตอร์และยอดเงินได้ครบ", () => {
    expect(doc.meters.length).toBe(6);
    expect(doc.meters.every((m) => m.rows.every((r) => r.status === "ok"))).toBe(true);
    expect(doc.meters.find((m) => m.meterNo === "213140447")!.rows.map((r) => r.latest)).toEqual(["16078.0300", "1909.7700", "1856.4100"]);
    expect([doc.rangeStart, doc.rangeEnd, doc.readDate]).toEqual(["2026-06-01", "2026-06-30", "2026-07-01"]);
    expect([doc.calc.total, doc.calc.pea, doc.calc.company]).toEqual(["236927.64", "28976.25", "207951.39"]);
  });

  it("หัวตารางอ่านได้แม้ฟอนต์แมป า เป็น ำ", () => {
    expect(doc.header).toMatchObject({
      contractNo: "PEA(EMD)-15/2023",
      contractYears: "20",
      contractMonths: "240",
      serviceStart: "1 มิถุนายน 2569",
      feeMonth: "มิถุนายน 2569",
      periodNo: "1/240",
      tariff: "4.2.2",
      readDateText: "1 กรกฎาคม 2569",
      peaPct: "12.23",
      coPct: "87.77",
      docNo: null, // เอกสารเว้นว่าง
      issueDate: "2026-07-06", // วันที่ออกเอกสาร 6 ก.ค. ≠ วันที่อ่านหน่วย 1 ก.ค.
    });
    expect(doc.header.meterNos.length).toBe(6);
  });
});

describe("thaiDateToIso", () => {
  it("แปลงวันที่ไทยเป็น ค.ศ.", async () => {
    const { thaiDateToIso } = await import("./billDocument");
    expect(thaiDateToIso("21 ตุลาคม พ.ศ. 2569")).toBe("2026-10-21");
    expect(thaiDateToIso("6 กรกฎำคม 2569")).toBe("2026-07-06");
    expect(thaiDateToIso("ไม่ใช่วันที่")).toBeNull();
  });
});

describe("กันวางเอกสารผิดเดือน", async () => {
  const { checkDocPeriod } = await import("./docPeriod");
  const text = fs.readFileSync(path.join(import.meta.dirname, "__fixtures__", "fisheries-2026-06-p1.txt"), "utf8");
  const ids = ["213140424", "213140429", "213140440", "213140441", "213140446", "213140447"];
  const june = { ...parseBillDocument(text, ids.map((meterNo) => ({ meterNo, previous: null, lastKwh: null }))), exact: true };

  it("เอกสาร มิ.ย. วางในงวด มิ.ย. → ผ่าน", () => {
    expect(checkDocPeriod(june, "2026-06", "1/240")).toBeNull();
  });
  it("เอกสาร มิ.ย. วางในงวด ก.ค. → เตือน และบอกงวดของเอกสาร", () => {
    const w = checkDocPeriod(june, "2026-07", "2/240");
    expect(w?.docPeriod).toBe("2026-06");
    expect(w?.message).toContain("มิถุนายน 2569");
    expect(w?.message).toContain("กรกฎาคม 2569");
  });
  it("เดือนตรงแต่เลขงวดในเอกสารผิด (PDF) → เตือน · ภาพ OCR ไม่เชื่อเลขงวดอย่างเดียว", () => {
    expect(checkDocPeriod(june, "2026-06", "2/240")).not.toBeNull();
    expect(checkDocPeriod({ ...june, exact: false }, "2026-06", "2/240")).toBeNull();
  });
});

describe("ตารางเปรียบเทียบหน้าสุดท้าย (SPP พ.ย. 69)", () => {
  const p4 = fs.readFileSync(path.join(__dirname, "__fixtures__/fisheries-2026-11-p4.txt"), "utf8");
  const rows = parseCompRows(p4.split("\n"));
  it("อ่านแถวที่มีค่าจริงครบ 6 งวด", () => {
    expect(rows.map((r) => r.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows[3]).toMatchObject({ kwh: "54069.20", base: "203057.79", dBaht: "-77953.88", pct: "-28.29" });
  });
  it("เทียบทีละเดือน: ต่างแม้ 0.01 ก็แจ้งไม่ตรง (ไม่ใช่ตรงแค่ผลรวม)", () => {
    const sys = (i: number, base: string, dBaht: string) => ({
      ...rows[i - 1], index: i, label: `งวดที่ ${i}`, base, dBaht,
    });
    const yearRows = rows.map((r) => sys(r.index, r.base, r.dBaht));
    yearRows[3] = sys(4, "203057.80", "-77953.87"); // ระบบปัดทีละอัตรา
    const doc = { ...parseBillDocument("", []), compRows: rows };
    const items = verifyBill(doc, { period: "2026-11", rangeStart: null, meters: [], siteKwh: null, baseRate: null, paidRate: null, amountLines: null, amount: null, pea: null, company: null, share: null, yearRows });
    const comp = items.filter((x) => x.id.startsWith("comp-"));
    expect(comp.filter((x) => x.status === "mismatch").map((x) => x.id)).toEqual(["comp-4-base", "comp-4-dBaht"]);
    expect(comp.filter((x) => x.status === "ok")).toHaveLength(6 * 8 - 2);
  });
});
