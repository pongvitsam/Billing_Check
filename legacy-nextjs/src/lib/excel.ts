import "server-only";
import { visiblePages } from "./reportPages";
import ExcelJS from "exceljs";
import { TOU_KEYS, TOU_LABEL, touSum } from "./calc/billing";
import { D, type Decimal } from "./calc/decimal";
import { buildForecastTable } from "./calc/forecast";
import { dateSlashTH, dateTH, dateTHShort, parsePeriod, periodLabelTH, TH_MONTHS_FULL } from "./calc/period";
import {
  calendarYearStats,
  contractYearComparison,
  evaluateProject,
  evaluateSite,
  siteStatus,
  yearlyHistory,
  type SiteContext,
} from "./service";

const N4 = "#,##0.0000";
const N2 = "#,##0.00";
const num = (v: Decimal | null | undefined) => (v == null ? null : Number(v.toString()));

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  row.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDE9FE" } };
    c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  });
}
function border(ws: ExcelJS.Worksheet, fromRow: number) {
  for (let r = fromRow; r <= ws.rowCount; r++)
    ws.getRow(r).eachCell((c) => {
      c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
    });
}
function newBook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Billing Check";
  wb.created = new Date();
  return wb;
}

/** ใบสรุปรายเดือนของสถานที่ (4 ชีต ตามรูปแบบเอกสารบริษัท) */
/** รหัสหน้า (n) ของแต่ละชีตตามลำดับที่สร้าง — หน้า 4 (เลขอ่านสะสม) อยู่ท้ายสุด */
const SHEET_PAGE_N = [1, 2, 3, 5, 6, 7, 4];

export async function reportWorkbook(ctx: SiteContext, period: string) {
  const ev = evaluateSite(ctx, period);
  const r = ev.result;
  const wb = newBook();

  // 1) หนังสือยืนยัน
  const ws = wb.addWorksheet("1 หนังสือยืนยัน");
  ws.columns = [{ width: 34 }, { width: 20 }, { width: 18 }, { width: 18 }, { width: 22 }, { width: 22 }];
  ws.addRow(["หนังสือยืนยันค่าจัดการพลังงาน"]).font = { bold: true, size: 14 };
  const info: [string, string][] = [
    ["ชื่อโครงการ", ctx.project.projectType === "single" ? ctx.project.fullName || ctx.project.name : `${ctx.project.fullName || ctx.project.name} (${ctx.site.name})`],
    ["เลขที่สัญญา", ctx.project.contractNo],
    ["อายุสัญญา", `${ctx.project.lifeYears} ปี`],
    ["วันที่เริ่มให้บริการ", dateTH(ctx.site.serviceStart, true)],
    ["ค่าจัดการพลังงานเดือน", periodLabelTH(period, true)],
    ["งวดการจ่ายเงินที่", `${ev.index}/${ev.totalPeriods}`],
    ["ประเภทอัตรา", ctx.site.tariffType],
    ["วันที่อ่านหน่วย", dateTH(ev.readDate, true)],
    ["ช่วงเวลาที่อ่านหน่วย", `${dateSlashTH(ev.range.start)}-${dateSlashTH(ev.range.end)}`],
    ["อัตราส่วนแบ่ง", ev.share ? `กฟภ. ${ev.share.pea}% / บริษัท ${ev.share.company}%` : "-"],
    ["รหัสเครื่องวัด", ev.meters.filter((m) => m.active).map((m) => m.meterNo).join(", ")],
    ["เลขที่เอกสารบริษัท", ev.bill?.companyDocNo ?? ""],
  ];
  for (const [k, v] of info) ws.addRow([k, v]);
  ws.addRow([]);
  styleHeader(ws.addRow(["TOU Rate", "ปริมาณพลังงานไฟฟ้า (หน่วย)", "อัตราปกติ", "หักส่วนลด", "ก่อนส่วนลด (บาท)", "รวมเป็นเงิน (บาท)"]));
  const start = ws.rowCount;
  for (const k of TOU_KEYS)
    ws.addRow([`kWh ${TOU_LABEL[k]}`, num(r.metersComplete ? r.kwh[k] : null), num(ev.baseRate?.[k]), num(ev.paidRate?.[k]), num(r.baseLines?.[k]), num(r.amountLines?.[k])]);
  ws.addRow(["รวม", num(r.metersComplete ? r.totalKwh : null), null, null, num(r.baseAmount), num(r.amount)]).font = { bold: true };
  ws.addRow([`ส่วนแบ่ง กฟภ. ${ev.share?.pea ?? ""}%`, null, null, null, null, num(r.peaShare)]).font = { bold: true };
  ws.addRow([`ส่วนแบ่งบริษัท ${ev.share?.company ?? ""}%`, null, null, null, null, num(r.companyShare)]).font = { bold: true };
  border(ws, start);
  for (let i = start + 1; i <= ws.rowCount; i++) {
    ws.getCell(i, 2).numFmt = N4;
    ws.getCell(i, 3).numFmt = "0.0000";
    ws.getCell(i, 4).numFmt = "0.0000";
    ws.getCell(i, 5).numFmt = N2;
    ws.getCell(i, 6).numFmt = N2;
  }
  ws.addRow([]);
  if (r.companyCheck) {
    ws.addRow(["เทียบเอกสารบริษัท — หน่วย", r.companyCheck.kwhMatch === null ? "-" : r.companyCheck.kwhMatch ? "ตรง" : `ต่าง ${r.companyCheck.kwhDiff}`]);
    ws.addRow(["เทียบเอกสารบริษัท — ค่าจัดการ", r.companyCheck.amountMatch === null ? "-" : r.companyCheck.amountMatch ? "ตรง" : `ต่าง ${r.companyCheck.amountDiff}`]);
  }
  for (const i of r.issues) ws.addRow(["หมายเหตุ", i.message]);

  // 2) สรุปค่าจัดการพลังงาน สำหรับผู้รับบริการ (เลขที่สัญญา กฟภ.–ผู้รับบริการ, ไม่มีส่วนแบ่ง)
  const w2 = wb.addWorksheet("2 สรุปผู้รับบริการ");
  w2.columns = [{ width: 34 }, { width: 20 }, { width: 18 }, { width: 18 }, { width: 22 }];
  w2.addRow(["สรุปค่าจัดการพลังงาน (สำหรับผู้รับบริการ)"]).font = { bold: true, size: 14 };
  for (const [k, v] of info.filter(([k]) => k !== "อัตราส่วนแบ่ง" && k !== "เลขที่เอกสารบริษัท"))
    w2.addRow([k, k === "เลขที่สัญญา" ? ctx.project.customerContractNo : v]);
  w2.addRow([]);
  styleHeader(w2.addRow(["TOU Rate", "ปริมาณพลังงานไฟฟ้า (หน่วย)", "อัตราปกติ", "หักส่วนลด", "รวมเป็นเงิน (บาท)"]));
  const s2 = w2.rowCount;
  for (const k of TOU_KEYS) w2.addRow([`kWh ${TOU_LABEL[k]}`, num(r.metersComplete ? r.kwh[k] : null), num(ev.baseRate?.[k]), num(ev.paidRate?.[k]), num(r.amountLines?.[k])]);
  w2.addRow(["รวมค่าจัดการพลังงานไฟฟ้าหลังหักส่วนลด", null, null, null, num(r.amount)]).font = { bold: true };
  border(w2, s2);
  for (let i = s2 + 1; i <= w2.rowCount; i++) {
    w2.getCell(i, 2).numFmt = N4;
    w2.getCell(i, 3).numFmt = "0.0000";
    w2.getCell(i, 4).numFmt = "0.0000";
    w2.getCell(i, 5).numFmt = N2;
  }

  // 3) ใบสรุปรายละเอียด หน้า 1/5 — ตารางรหัสหมายเหตุ ต่อมิเตอร์
  const w3 = wb.addWorksheet("3 รายละเอียด (1-5)");
  w3.columns = [{ width: 8 }, { width: 40 }, { width: 18 }, { width: 8 }, { width: 40 }, { width: 18 }];
  w3.addRow(["ใบสรุปรายละเอียดการจัดการพลังงาน", "", "", "", `เลขที่เอกสาร: ${ev.bill?.companyDocNo ?? ""}`]).font = { bold: true };
  const activeM = ev.meters.filter((x) => x.active);
  // ตั้งค่าโครงการ "รวมทุกเครื่องเป็นตารางเดียว" → หน้า 3 มีตารางเดียว (ผลรวมทุกเครื่อง)
  const sumT = (f: "latest" | "previous") => {
    const ms = activeM.filter((m) => m[f]);
    return ms.length ? ms.reduce((a, m) => ({ on: a.on.plus(m[f]!.on), off: a.off.plus(m[f]!.off), hol: a.hol.plus(m[f]!.hol) }), { on: D(0), off: D(0), hol: D(0) }) : null;
  };
  const blocks =
    ctx.project.meterLayout === "combined" && activeM.length > 1
      ? [{ meterNo: activeM.map((m) => m.meterNo).join(", "), previous: sumT("previous"), latest: sumT("latest") }]
      : activeM;
  for (const m of blocks) {
    const first = ev.index <= 1;
    const pv = first ? null : m.previous;
    w3.addRow([]);
    w3.addRow(["หมายเลขเครื่องวัด", m.meterNo, "", "ช่วงเวลาที่อ่านหน่วย", `${dateSlashTH(ev.range.start)}-${dateSlashTH(ev.range.end)}`]).font = { bold: true };
    styleHeader(w3.addRow(["รหัส", "ความหมาย", "ค่าที่อ่านได้", "รหัส", "ความหมาย", "ค่าที่อ่านได้"]));
    const c0 = w3.rowCount;
    w3.addRow(["095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งก่อน", first ? "-" : dateTHShort(ev.range.start), "095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งสุดท้าย", dateTHShort(ev.readDate)]);
    w3.addRow(["111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งก่อน", num(pv ? touSum(pv) : null), "111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งสุดท้าย", num(m.latest ? touSum(m.latest) : null)]);
    ([["010", "on", "A"], ["020", "off", "B"], ["030", "hol", "C"]] as const).forEach(([c, k, l]) =>
      w3.addRow([c, `กิโลวัตต์-ชั่วโมง Rate ${l} Reset ครั้งก่อน`, num(pv?.[k]), c, `กิโลวัตต์-ชั่วโมง Rate ${l} Reset ครั้งสุดท้าย`, num(m.latest?.[k])]),
    );
    for (const c of ["050", "060", "070", "015", "016", "017", "222", "280", "118"]) w3.addRow([c, "(ค่า Demand / kVAr — ไม่ได้บันทึก)", "-", c, "", "-"]);
    border(w3, c0);
    for (let i = c0 + 1; i <= w3.rowCount; i++) [3, 6].forEach((col) => (w3.getCell(i, col).numFmt = N4));
  }

  // 5) รายเครื่องวัด
  const wm = wb.addWorksheet("5 รายเครื่องวัด (3-5)");
  wm.columns = [{ width: 8 }, { width: 18 }, ...Array(6).fill({ width: 16 }), { width: 18 }];
  styleHeader(wm.addRow(["ลำดับ", "เครื่องวัด", "A ล่าสุด", "A ครั้งก่อน", "B ล่าสุด", "B ครั้งก่อน", "C ล่าสุด", "C ครั้งก่อน", "หน่วยรวม"]));
  ev.meters
    .filter((m) => m.active)
    .forEach((m, i) =>
      wm.addRow([
        i + 1,
        m.meterNo,
        ...TOU_KEYS.flatMap((k) => [num(m.latest?.[k]), ev.index > 1 ? num(m.previous?.[k]) : null]),
        num(m.usage.kwh ? touSum(m.usage.kwh) : null),
      ]),
    );
  border(wm, 1);
  wm.eachRow((row, n) => n > 1 && row.eachCell((c, col) => col > 2 && (c.numFmt = N4)));

  // 6) สถิติรายเดือน + ย้อนหลัง
  const { y } = parsePeriod(period);
  const stats = calendarYearStats(ctx, y, period);
  const wsS = wb.addWorksheet("6 สถิติ (4-5)");
  wsS.columns = [{ width: 14 }, ...Array(8).fill({ width: 16 })];
  wsS.addRow([`สถิติการจัดการพลังงานรายเดือน ปี ${y + 543}`]).font = { bold: true };
  const amountMode = ctx.project.statsBaht === "amount";
  const bl = amountMode ? "บาท" : "บาท/หน่วย";
  styleHeader(wsS.addRow(["เดือน", "A หน่วย", `A ${bl}`, "B หน่วย", `B ${bl}`, "C หน่วย", `C ${bl}`, "รวมหน่วย", "ค่าจัดการ (บาท)"]));
  const s0 = wsS.rowCount;
  stats.months.forEach((m, i) => {
    const x = m.ev.result;
    wsS.addRow(
      m.has
        ? [TH_MONTHS_FULL[i], ...TOU_KEYS.flatMap((k) => [num(x.kwh[k]), num(amountMode ? x.amountLines?.[k] : m.ev.paidRate?.[k])]), num(x.totalKwh), num(x.amount)]
        : [TH_MONTHS_FULL[i]],
    );
  });
  const t = stats.totals;
  wsS.addRow(["รวม", num(t.kwhOn), amountMode ? num(t.bahtOn) : null, num(t.kwhOff), amountMode ? num(t.bahtOff) : null, num(t.kwhHol), amountMode ? num(t.bahtHol) : null, num(t.kwh), num(t.amount)]).font = { bold: true };
  border(wsS, s0);
  for (let i = s0 + 1; i <= wsS.rowCount; i++) {
    [2, 3, 4, 5, 6, 7, 8].forEach((c) => (wsS.getCell(i, c).numFmt = amountMode && [3, 5, 7].includes(c) ? N2 : N4));
    wsS.getCell(i, 9).numFmt = N2;
  }
  wsS.addRow([]);
  wsS.addRow(["สถิติการจัดการพลังงานย้อนหลัง 10 ปี"]).font = { bold: true };
  styleHeader(wsS.addRow(["ปี", "สูงสุด (kWh)", "ต่ำสุด (kWh)", "รวมหน่วย", "รวมค่าจัดการ (บาท)"]));
  const h0 = wsS.rowCount;
  for (const h of yearlyHistory(ctx, 9, period)) wsS.addRow(h.count ? [h.yearBE, num(h.max), num(h.min), num(h.kwh), num(h.amount)] : [h.yearBE]);
  border(wsS, h0);
  for (let i = h0 + 1; i <= wsS.rowCount; i++) {
    [2, 3, 4].forEach((c) => (wsS.getCell(i, c).numFmt = N4));
    wsS.getCell(i, 5).numFmt = N2;
  }

  // 7) เทียบประมาณการปีสัญญา
  const c = contractYearComparison(ctx, ev.contractYear, period);
  const wf = wb.addWorksheet("7 เทียบประมาณการ (5-5)");
  wf.columns = [{ width: 24 }, ...Array(8).fill({ width: 16 })];
  wf.addRow([`ค่าพลังงานไฟฟ้าประมาณการของปี ${c.titleYearBE} (ปีสัญญาที่ ${ev.contractYear})`]).font = { bold: true };
  styleHeader(wf.addRow(["เดือนที่", "ประมาณการ หน่วย", "ประมาณการ บาท", "จริง หน่วย", "จริง บาท", "ภายหลังส่วนลด", "ส่วนต่าง หน่วย", "ส่วนต่าง บาท", "ส่วนต่าง %"]));
  const f0 = wf.rowCount;
  for (const row of c.rows) {
    const x = row.ev?.result;
    wf.addRow([
      row.label,
      num(row.forecast?.kwh),
      num(row.forecast?.baht),
      num(x?.totalKwh),
      num(x?.baseAmount),
      num(x?.amount),
      num(x?.diffKwh),
      num(x?.diffBaht),
      x?.diffPct ? Number(x.diffPct.toString()) / 100 : null,
    ]);
  }
  wf.addRow(["รวม", num(c.year?.kwh), num(c.year?.baht), num(c.sum.kwh), num(c.sum.base), num(c.sum.amount), num(c.diffKwh), num(c.sum.diffBaht), c.diffPct ? Number(c.diffPct.toString()) / 100 : null]).font = { bold: true };
  border(wf, f0);
  for (let i = f0 + 1; i <= wf.rowCount; i++) {
    [2, 4, 7].forEach((col) => (wf.getCell(i, col).numFmt = N4));
    [3, 5, 6, 8].forEach((col) => (wf.getCell(i, col).numFmt = N2));
    wf.getCell(i, 9).numFmt = "0.00%";
  }

  // 4) ข้อมูลเลขอ่านสะสม — สร้างเป็นชีตสุดท้าย (หน้าหลังสุดของใบสรุป) (เทียบภาพโปรแกรม CEWE หน้า 2/5)
  const w4 = wb.addWorksheet("4 ข้อมูลมิเตอร์ (2-5)");
  w4.columns = [{ width: 22 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }];
  styleHeader(w4.addRow(["Name", "Time", "Total kWh Total", "Total kWh Rate A", "Total kWh Rate B", "Total kWh Rate C"]));
  const billDates = new Map(ctx.site.bills.map((b) => [b.period, b.readDate]));
  for (const m of ctx.site.meters)
    for (const rd of m.readings.filter((x) => x.period <= period)) {
      const t = billDates.get(rd.period);
      w4.addRow([
        `CEWE (${m.meterNo})`,
        t ? `${t.getUTCMonth() + 1}/${t.getUTCDate()}/${t.getUTCFullYear()} 00:00` : "",
        Number(D(rd.onPeak).plus(rd.offPeak).plus(rd.holiday).toString()),
        Number(rd.onPeak.toString()),
        Number(rd.offPeak.toString()),
        Number(rd.holiday.toString()),
      ]);
    }
  border(w4, 1);

  // ปิดหน้าที่โครงการตั้งไว้ไม่แสดง แล้วเรียงเลขชีตใหม่ให้ตรงกับไฟล์บริษัท
  const layout = visiblePages(ctx.project.hiddenReportPages);
  const sheets = [...wb.worksheets];
  sheets.forEach((w, i) => {
    const pg = layout.pages.find((x) => x.n === SHEET_PAGE_N[i]);
    if (!pg) return wb.removeWorksheet(w.id);
    const base = w.name.replace(/^\d+\s*/, "").replace(/\s*\(\d-\d\)$/, "");
    w.name = `${pg.no} ${base}${pg.sub ? ` (${pg.sub}-${layout.detailTotal})` : ""}`.slice(0, 31);
  });
  return wb;
}

/** สรุปรายโครงการต่องวด — ทุกสถานที่ + ยอดรวม */
export async function projectSummaryWorkbook(projectId: string, projectName: string, period: string) {
  const { evals, totals } = await evaluateProject(projectId, period);
  const wb = newBook();
  const ws = wb.addWorksheet("สรุปโครงการ");
  ws.columns = [{ width: 6 }, { width: 46 }, { width: 14 }, { width: 10 }, ...Array(10).fill({ width: 15 }), { width: 14 }, { width: 22 }];
  ws.addRow([`สรุปค่าจัดการพลังงาน ${projectName} — งวด ${periodLabelTH(period, true)}`]).font = { bold: true, size: 13 };
  styleHeader(
    ws.addRow(["#", "สถานที่", "มิเตอร์", "งวดที่", "A (kWh)", "B (kWh)", "C (kWh)", "รวม (kWh)", "ก่อนส่วนลด", "ค่าจัดการ", "กฟภ.", "บริษัท", "ประมาณการ kWh", "ส่วนต่าง %", "สถานะ", "เลขเอกสารบริษัท", "VAT 7%", "ค่าจัดการรวม VAT"]),
  );
  const s0 = ws.rowCount;
  evals.forEach(({ ctx, ev }, i) => {
    const r = ev.result;
    const ok = r.complete;
    ws.addRow([
      i + 1,
      ctx.site.name,
      ev.meters.filter((m) => m.active).map((m) => m.meterNo).join(", "),
      ev.beforeStart ? "-" : `${ev.index}/${ev.totalPeriods}`,
      ok ? num(r.kwh.on) : null,
      ok ? num(r.kwh.off) : null,
      ok ? num(r.kwh.hol) : null,
      ok ? num(r.totalKwh) : null,
      ok ? num(r.baseAmount) : null,
      ok ? num(r.amount) : null,
      ok ? num(r.peaShare) : null,
      ok ? num(r.companyShare) : null,
      num(r.forecastKwh),
      ok && r.diffPct ? Number(r.diffPct.toString()) / 100 : null,
      siteStatus(ev).label,
      ev.bill?.companyDocNo ?? "",
      ok ? num(r.vat) : null,
      ok ? num(r.amountInclVat) : null,
    ]);
  });
  ws.addRow([
    "",
    `รวม (เฉพาะที่ข้อมูลครบ ${totals.completeSites}/${totals.sites} สถานที่)`,
    "",
    "",
    num(totals.kwhOn),
    num(totals.kwhOff),
    num(totals.kwhHol),
    num(totals.totalKwh),
    num(totals.baseAmount),
    num(totals.amount),
    num(totals.peaShare),
    num(totals.companyShare),
    num(totals.forecastKwh),
    null,
    null,
    null,
    num(totals.vat),
    num(totals.amount.plus(totals.vat)),
  ]).font = { bold: true };
  border(ws, s0);
  for (let i = s0 + 1; i <= ws.rowCount; i++) {
    [5, 6, 7, 8, 13].forEach((c) => (ws.getCell(i, c).numFmt = N4));
    [9, 10, 11, 12, 17, 18].forEach((c) => (ws.getCell(i, c).numFmt = N2));
    ws.getCell(i, 14).numFmt = "0.00%";
  }
  ws.views = [{ state: "frozen", ySplit: 2 }];
  return wb;
}

/** ตารางประมาณการครบอายุ (240/300 เดือน) เทียบผลจริง */
export async function forecastWorkbook(ctx: SiteContext) {
  const wb = newBook();
  const ws = wb.addWorksheet("ประมาณการ");
  ws.columns = [{ width: 8 }, { width: 12 }, { width: 8 }, { width: 8 }, ...Array(7).fill({ width: 16 })];
  ws.addRow([`ตารางประมาณการ ${ctx.project.lifeYears} ปี — ${ctx.site.name}`]).font = { bold: true };
  styleHeader(ws.addRow(["งวดที่", "เดือน", "ปีที่", "เดือนที่", "ประมาณการ kWh", "ประมาณการ บาท", "จริง kWh", "จริง บาท (ก่อนส่วนลด)", "ค่าจัดการ", "ส่วนต่าง kWh", "ส่วนต่าง %"]));
  const s0 = ws.rowCount;
  for (const f of buildForecastTable(ctx.forecast)) {
    const ev = evaluateSite(ctx, f.period, { skipAverage: true });
    const r = ev.result.complete ? ev.result : null;
    ws.addRow([
      f.monthNo,
      periodLabelTH(f.period),
      f.contractYear,
      f.monthInYear,
      num(f.kwh),
      num(f.baht),
      num(r?.totalKwh),
      num(r?.baseAmount),
      num(r?.amount),
      num(r?.diffKwh),
      r?.diffPct ? Number(r.diffPct.toString()) / 100 : null,
    ]);
  }
  border(ws, s0);
  for (let i = s0 + 1; i <= ws.rowCount; i++) {
    [5, 7, 10].forEach((c) => (ws.getCell(i, c).numFmt = N4));
    [6, 8, 9].forEach((c) => (ws.getCell(i, c).numFmt = N2));
    ws.getCell(i, 11).numFmt = "0.00%";
  }
  ws.views = [{ state: "frozen", ySplit: 2 }];
  return wb;
}

export const IMPORT_COLUMNS = [
  "เลขมิเตอร์",
  "งวด (YYYY-MM)",
  "วันที่อ่าน (YYYY-MM-DD)",
  "Rate A ล่าสุด",
  "Rate B ล่าสุด",
  "Rate C ล่าสุด",
  "เลขเอกสารบริษัท",
  "หน่วยรวมตามบริษัท",
  "ค่าจัดการตามบริษัท",
];

/** แม่แบบนำเข้าเลขอ่าน — ถ้าระบุโครงการ/งวด จะเติมเลขมิเตอร์ไว้ให้ */
export async function importTemplateWorkbook(rows: { meterNo: string; site: string }[], period: string | null) {
  const wb = newBook();
  const ws = wb.addWorksheet("readings");
  ws.columns = [...IMPORT_COLUMNS.map(() => ({ width: 20 })), { width: 46 }];
  styleHeader(ws.addRow([...IMPORT_COLUMNS, "สถานที่ (ไม่ต้องแก้)"]));
  for (const r of rows) ws.addRow([r.meterNo, period ?? "", "", null, null, null, "", null, null, r.site]);
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const help = wb.addWorksheet("คำอธิบาย");
  help.columns = [{ width: 100 }];
  [
    "กรอก 1 แถว ต่อ 1 มิเตอร์ ต่อ 1 งวด — Rate A/B/C คือเลขอ่าน 'สะสมล่าสุด' (ไม่ใช่หน่วยที่ใช้)",
    "ระบบจะดึง 'ครั้งก่อน' จากงวดก่อนหน้าเอง และตรวจว่าเลขไม่ลดลง",
    "งวด = เดือนของวันที่อ่านหน่วย เช่น อ่าน 21 ต.ค. 2569 → 2026-10",
    "เลขเอกสาร/หน่วยรวม/ค่าจัดการตามบริษัท ไม่บังคับ — ถ้ากรอก ระบบจะเทียบให้ (ใช้ค่าจากแถวแรกของสถานที่)",
    "นำเข้าหลายงวดในไฟล์เดียวได้ ระบบเรียงตามงวดให้เอง",
  ].forEach((t) => help.addRow([t]));
  return wb;
}

export async function xlsxResponse(wb: ExcelJS.Workbook, filename: string) {
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}

export { D };
