// อ่านหน้าอื่น ๆ ของเอกสารบริษัท (นอกจากหน้าสรุปค่าจัดการ) จากข้อความใน PDF
//  - สถิติรายเดือน + ย้อนหลัง 10 ปี (TC หน้า 6 / SPP หน้า 3)
//  - ตารางตามเครื่องวัด (TC หน้า 5)
//  - ตารางรหัสมิเตอร์ 095/111/010/020/030 (TC หน้า 3)
//  - ภาพประกอบการอ่านหน่วย (SPP หน้า 5 เป็นต้นไป)
import { fixThai, TH_MONTH_NAMES, type BillDocResult } from "./billDocument";

type T3 = { on: string; off: string; hol: string };

export interface StatRow {
  month: number; // 1–12
  kwh: T3;
  /** ตัวเลขคอลัมน์ "บาท" ตามที่พิมพ์ (TC = ยอดเงิน, SPP = อัตราหลังส่วนลด) */
  baht: T3;
  total: string;
  amount: string;
}
export interface StatTotal {
  kwh: T3;
  baht: T3 | null;
  total: string;
  amount: string;
}
export interface YearStatRow {
  yearBE: number;
  max: string;
  min: string;
  kwh: string;
  amount: string;
}
export interface MeterTableRow {
  meterNo: string;
  latest: T3;
  previous: T3;
  total: string;
}
export interface MeterCodes {
  /** code 095 (วัน-เดือน-ปี ที่ Reset) เป็น ISO */
  prevDate: string | null;
  lastDate: string | null;
  /** 111 / 010 / 020 / 030 */
  codes: Record<string, { prev: string; last: string }>;
}
export interface MeterPhoto {
  meterNo: string;
  date: string | null; // ISO
  total: string;
  latest: T3;
}

export interface PageExtras {
  statYearBE?: number;
  stats?: StatRow[];
  statTotal?: StatTotal;
  years?: YearStatRow[];
  meterTable?: MeterTableRow[];
  meterTableSum?: { latest: T3; previous: T3; total: string };
  meterCodes?: MeterCodes;
  photos?: MeterPhoto[];
  /** เดือนที่ระบุในหน้าภาพประกอบ ("ประจำเดือน พฤศจิกายน 2569") → YYYY-MM */
  photoPeriod?: string;
}

/** ผลอ่านทีละหน้า (ใช้ตรวจทุกตัวเลขทุกหน้า) */
export interface DocPage {
  pageNo: number;
  /** หน้าเป็นภาพ (ไม่มีข้อความให้เทียบ) เช่น หน้าจอ CEWE */
  image?: boolean;
  /** หน้า "สำหรับผู้รับบริการ" (เลขที่สัญญาเป็นสัญญา กฟภ.–ผู้รับบริการ) */
  customer?: boolean;
  doc?: BillDocResult;
  extras?: PageExtras;
}

const NUM = String.raw`-?[\d,]+\.\d+`;
const nums = (s: string) => (s.match(new RegExp(NUM, "g")) ?? []).map((x) => x.replace(/,/g, ""));
const t3 = (a: string, b: string, c: string): T3 => ({ on: a, off: b, hol: c });
const MONTH_RE = new RegExp(`^(${TH_MONTH_NAMES.join("|")})\\s+(.*)$`);
const SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** "20 ก.ย. 69" → 2026-09-20 */
function shortThaiDate(s: string): string | null {
  const m = /(\d{1,2})\s*([ก-๙.]+)\s*(\d{2,4})/.exec(s);
  if (!m) return null;
  const mi = SHORT.indexOf(m[2].replace(/\s/g, ""));
  if (mi < 0) return null;
  let y = +m[3];
  if (y < 100) y += 2500;
  return `${y - 543}-${String(mi + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
/** "1/12/2569" → 2026-12-01 */
function slashDate(s: string): string | null {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (!m) return null;
  const y = +m[3] > 2400 ? +m[3] - 543 : +m[3];
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

export function parsePageExtras(text: string): PageExtras {
  const lines = text.split("\n").map((l) => fixThai(l).replace(/กรกฏาคม/g, "กรกฎาคม").trim()).filter(Boolean);
  const ex: PageExtras = {};

  // ---- สถิติรายเดือน
  const si = lines.findIndex((l) => /สถิติการจัดการพลังงานรายเดือน/.test(l));
  if (si >= 0) {
    const yl = lines.slice(Math.max(0, si - 6), si + 2).join(" ");
    const ym = /ปี\s*:?\s*(25\d\d)/.exec(lines[si]) ?? /ปี\s*:\s*(25\d\d)/.exec(yl);
    if (ym) ex.statYearBE = +ym[1];
    const rows: StatRow[] = [];
    for (const l of lines.slice(si + 1)) {
      if (/^รวม/.test(l)) {
        const v = nums(l);
        if (v.length >= 8) ex.statTotal = { kwh: t3(v[0], v[2], v[4]), baht: t3(v[1], v[3], v[5]), total: v[6], amount: v[7] };
        else if (v.length >= 5) ex.statTotal = { kwh: t3(v[0], v[1], v[2]), baht: null, total: v[3], amount: v[4] };
        break;
      }
      const m = MONTH_RE.exec(l);
      if (!m) continue;
      const v = nums(m[2]);
      if (v.length < 8) continue;
      rows.push({ month: TH_MONTH_NAMES.indexOf(m[1]) + 1, kwh: t3(v[0], v[2], v[4]), baht: t3(v[1], v[3], v[5]), total: v[6], amount: v[7] });
    }
    ex.stats = rows;
  }

  // ---- ย้อนหลัง 10 ปี
  const yi = lines.findIndex((l) => /สถิติการจัดการพลังงานย้อนหลัง/.test(l));
  if (yi >= 0) {
    ex.years = [];
    for (const l of lines.slice(yi + 1)) {
      const m = /^(25\d\d)\s+(.*)$/.exec(l);
      if (!m) continue;
      const v = nums(m[2]);
      if (v.length >= 4) ex.years.push({ yearBE: +m[1], max: v[0], min: v[1], kwh: v[2], amount: v[3] });
    }
  }

  // ---- ตารางตามเครื่องวัด (TC)
  const ti = lines.findIndex((l) => /รายละเอียดการจัดการพลังงานตามเครื่องวัด/.test(l));
  if (ti >= 0) {
    ex.meterTable = [];
    for (const l of lines.slice(ti + 1)) {
      const m = /^\d+\s+เครื่องวัด(?:รหัส|หมายเลข)?\s*([A-Za-z0-9]+)\s+(.*)$/.exec(l);
      const v = nums(m ? m[2] : l);
      if (m && v.length >= 7) ex.meterTable.push({ meterNo: m[1], latest: t3(v[0], v[2], v[4]), previous: t3(v[1], v[3], v[5]), total: v[6] });
      else if (/^รวม/.test(l) && v.length >= 7) {
        ex.meterTableSum = { latest: t3(v[0], v[2], v[4]), previous: t3(v[1], v[3], v[5]), total: v[6] };
        break;
      }
    }
  }

  // ---- รหัสมิเตอร์ (TC หน้า 3)
  const codes: MeterCodes["codes"] = {};
  let prevDate: string | null = null, lastDate: string | null = null;
  for (const l of lines) {
    const m = /^(111|010|020|030)\s.*?ครั้งก่อน\s+(-?[\d,]+\.\d+)\s+\1\s.*?ครั้งสุดท้าย\s+(-?[\d,]+\.\d+)/.exec(l);
    if (m) codes[m[1]] = { prev: m[2].replace(/,/g, ""), last: m[3].replace(/,/g, "") };
    const d = /^095\s.*?ครั้งก่อน\s+(.+?)\s+095\s.*?ครั้งสุดท้าย\s+(.+)$/.exec(l);
    if (d) [prevDate, lastDate] = [shortThaiDate(d[1]), shortThaiDate(d[2])];
  }
  if (Object.keys(codes).length) ex.meterCodes = { prevDate, lastDate, codes };

  // ---- ภาพประกอบการอ่านหน่วย (SPP)
  if (lines.some((l) => /ภาพประกอบการอ่านหน่วย|EDMI/.test(l))) {
    const pm = lines.map((l) => /ประจ\s*ำ?า?เดือน\s+(\S+)\s+(25\d\d)/.exec(l.replace(/ประจ\s+ำ/, "ประจำ"))).find(Boolean);
    if (pm) {
      const mi = TH_MONTH_NAMES.indexOf(pm[1]);
      if (mi >= 0) ex.photoPeriod = `${+pm[2] - 543}-${String(mi + 1).padStart(2, "0")}`;
    }
    ex.photos = [];
    lines.forEach((l, i) => {
      const m = new RegExp(`^(\\d{1,2}/\\d{1,2}/\\d{4})\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})$`).exec(l);
      if (!m) return;
      let meterNo = "";
      for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
        const mm = /^([A-Za-z0-9]{6,})$/.exec(lines[j]);
        if (mm) {
          meterNo = mm[1];
          break;
        }
      }
      const v = [m[2], m[3], m[4], m[5]].map((x) => x.replace(/,/g, ""));
      ex.photos!.push({ meterNo, date: slashDate(m[1]), total: v[0], latest: t3(v[1], v[2], v[3]) });
    });
  }
  return ex;
}

export const hasExtras = (e: PageExtras) =>
  !!(e.stats?.length || e.statTotal || e.years?.length || e.meterTable?.length || e.meterCodes || e.photos?.length);
