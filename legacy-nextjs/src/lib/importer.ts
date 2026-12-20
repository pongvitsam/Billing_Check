import "server-only";
import ExcelJS from "exceljs";
import { prisma } from "./prisma";
import { D, type Decimal } from "./calc/decimal";
import { isValidPeriod, periodOfReadDate } from "./calc/period";

export interface ImportRow {
  line: number;
  meterNo: string;
  period: string;
  readDate: string | null;
  on: string;
  off: string;
  hol: string;
  docNo: string;
  companyKwh: string | null;
  companyAmount: string | null;
}

export interface PreviewRow extends ImportRow {
  site: string;
  status: "ok" | "error" | "warn";
  messages: string[];
  kwh: string | null;
  overwrite: boolean;
  previous: string | null;
}

function cellStr(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return cellStr(v.result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text);
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
  }
  return String(v).trim();
}

function normPeriod(s: string): string {
  const t = s.trim();
  if (isValidPeriod(t)) return t;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 7);
  const m = /^(\d{1,2})\/(\d{4})$/.exec(t); // 10/2569 หรือ 10/2026
  if (m) {
    const y = Number(m[2]) > 2400 ? Number(m[2]) - 543 : Number(m[2]);
    return `${y}-${m[1].padStart(2, "0")}`;
  }
  return t;
}

export async function parseWorkbook(buf: ArrayBuffer): Promise<ImportRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  const rows: ImportRow[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const c = (i: number) => cellStr(row.getCell(i).value);
    const meterNo = c(1).toUpperCase();
    if (!meterNo) return;
    let readDate: string | null = c(3) || null;
    if (readDate && !/^\d{4}-\d{2}-\d{2}$/.test(readDate)) readDate = null;
    const period = normPeriod(c(2) || (readDate ? periodOfReadDate(new Date(readDate + "T00:00:00Z")) : ""));
    rows.push({
      line: n,
      meterNo,
      period,
      readDate,
      on: c(4).replace(/,/g, ""),
      off: c(5).replace(/,/g, ""),
      hol: c(6).replace(/,/g, ""),
      docNo: c(7),
      companyKwh: c(8).replace(/,/g, "") || null,
      companyAmount: c(9).replace(/,/g, "") || null,
    });
  });
  return rows;
}

const isNum = (s: string) => /^\d+(\.\d{1,4})?$/.test(s);

/** ตรวจทุกแถวเทียบกับข้อมูลในฐานข้อมูล (จำลองการบันทึก ไม่เขียนจริง) */
export async function validateRows(rows: ImportRow[], opts: { canOverrideLock: (projectDepartment: string) => boolean }): Promise<PreviewRow[]> {
  const meterNos = [...new Set(rows.map((r) => r.meterNo))];
  const meters = await prisma.meter.findMany({
    where: { meterNo: { in: meterNos } },
    include: { site: { include: { bills: true, project: { select: { department: true } } } }, readings: true },
  });
  const byNo = new Map(meters.map((m) => [m.meterNo, m]));
  const seen = new Set<string>();
  const out: PreviewRow[] = rows.map((r) => ({ ...r, site: "", status: "ok", messages: [], kwh: null, overwrite: false, previous: null }));

  for (const p of out) {
    const m = byNo.get(p.meterNo);
    if (!m) p.messages.push("ไม่พบเลขมิเตอร์ในระบบ");
    else p.site = m.site.name;
    if (!isValidPeriod(p.period)) p.messages.push("งวดไม่ถูกต้อง (ใช้ YYYY-MM)");
    for (const [k, v] of [["A", p.on], ["B", p.off], ["C", p.hol]] as const) if (!isNum(v)) p.messages.push(`Rate ${k} ต้องเป็นตัวเลข ≥ 0 ทศนิยมไม่เกิน 4 ตำแหน่ง`);
    if (p.companyKwh && !isNum(p.companyKwh)) p.messages.push("หน่วยรวมตามบริษัทไม่ใช่ตัวเลข");
    if (p.companyAmount && !/^\d+(\.\d{1,2})?$/.test(p.companyAmount)) p.messages.push("ค่าจัดการตามบริษัทไม่ใช่ตัวเลข");
    const key = `${p.meterNo}|${p.period}`;
    if (seen.has(key)) p.messages.push("ซ้ำกับแถวอื่นในไฟล์ (มิเตอร์ + งวดเดียวกัน)");
    seen.add(key);
    if (m && isValidPeriod(p.period)) {
      if (m.readings.some((x) => x.period === p.period)) p.overwrite = true;
      const bill = m.site.bills.find((b) => b.period === p.period);
      if (bill?.verified && !opts.canOverrideLock(m.site.project.department)) p.messages.push("งวดนี้ตรวจแล้ว (ล็อก) — แอดมินหรือผู้ใช้แผนกเดียวกับโครงการเท่านั้นที่นำเข้าทับได้");
    }
    if (p.messages.length) p.status = "error";
  }

  // จำลองลำดับเลขอ่านต่อมิเตอร์: รวมของเดิม + ที่นำเข้า แล้วตรวจว่าไม่ลดลง
  for (const m of meters) {
    const imported = out.filter((x) => x.meterNo === m.meterNo && x.status !== "error");
    if (!imported.length) continue;
    type Pt = { period: string; on: Decimal; off: Decimal; hol: Decimal; isReset: boolean; row?: PreviewRow };
    const map = new Map<string, Pt>();
    for (const r of m.readings) map.set(r.period, { period: r.period, on: D(r.onPeak), off: D(r.offPeak), hol: D(r.holiday), isReset: r.isReset });
    for (const r of imported) map.set(r.period, { period: r.period, on: D(r.on), off: D(r.off), hol: D(r.hol), isReset: false, row: r });
    const seq = [...map.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
    let prev: { on: Decimal; off: Decimal; hol: Decimal } | null =
      m.initOnPeak === null ? null : { on: D(m.initOnPeak), off: D(m.initOffPeak), hol: D(m.initHoliday) };
    for (const pt of seq) {
      if (pt.row) {
        if (pt.period < m.site.firstPeriod) pt.row.messages.push(`ก่อนงวดที่ 1 ของสถานที่ (${m.site.firstPeriod})`);
        if (!prev) pt.row.messages.push("มิเตอร์ยังไม่มีค่าเริ่มต้น");
        else {
          const neg = (["on", "off", "hol"] as const).filter((k) => pt[k].lt(prev![k]));
          if (neg.length) pt.row.messages.push(`เลขล่าสุดน้อยกว่าครั้งก่อน (${neg.map((k) => k.toUpperCase()).join(",")}) — ถ้าเปลี่ยนมิเตอร์ให้กรอกผ่านหน้าจอ`);
          else pt.row.kwh = pt.on.plus(pt.off).plus(pt.hol).minus(prev.on).minus(prev.off).minus(prev.hol).toFixed(4);
          pt.row.previous = prev.on.plus(prev.off).plus(prev.hol).toFixed(4);
        }
        if (pt.row.messages.length) pt.row.status = "error";
        else if (pt.row.overwrite) {
          pt.row.status = "warn";
          pt.row.messages.push("มีค่าเดิมในระบบ จะถูกเขียนทับ");
        }
      } else if (prev && !pt.isReset) {
        // ค่าเดิมในระบบที่อยู่ถัดจากแถวนำเข้า
        const neg = (["on", "off", "hol"] as const).some((k) => pt[k].lt(prev![k]));
        const last = seq.filter((x) => x.row && x.period < pt.period).at(-1);
        if (neg && last?.row) {
          last.row.messages.push(`ทำให้เลขของงวด ${pt.period} ที่มีอยู่แล้วติดลบ`);
          last.row.status = "error";
        }
      }
      prev = { on: pt.on, off: pt.off, hol: pt.hol };
    }
  }
  return out;
}
