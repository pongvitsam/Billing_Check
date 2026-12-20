/**
 * แปลงข้อความจาก OCR ของ "ตารางประเมินค่าจัดการพลังงาน" (รายปี 20/25 ปี) เป็นตัวเลข
 * รูปแบบที่รองรับ (คอลัมน์ตามลำดับ):
 *  7 คอลัมน์: ปีที่ | หน่วย/ปี | ค่าผลประหยัด/ปี | ค่าจัดการ/เดือน | ค่าจัดการ/ปี | ชำระสะสม | ผลประหยัดหน่วยงาน/ปี
 *  หรือตารางที่มีคอลัมน์น้อยกว่า — ผู้ใช้เลือกคอลัมน์เองในหน้าตรวจ
 * ใช้ Decimal ไม่ใช้ float
 */
import { D, Decimal } from "../calc/decimal";

export interface OcrRow {
  yearNo: number;
  /** ตัวเลขทุกคอลัมน์หลัง "ปีที่" */
  cols: Decimal[];
  raw: string;
}

export interface ParsedTable {
  rows: OcrRow[];
  totals: Decimal[] | null;
  colCount: number;
  ignored: string[];
}

const NUM = /\d{1,3}(?:[,.]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;

/**
 * "2,866,319" → 2866319 · OCR มักอ่าน , เป็น . — กลุ่มหลังตัวคั่นที่ยาว 3 หลักพอดีถือเป็นหลักพัน
 * (เช่น "797.297" → 797297) ส่วนทศนิยมจริงในตารางนี้มี 2 หรือ 4 ตำแหน่ง (เช่น "1,097,609.00")
 */
export function toNumber(tok: string): Decimal {
  const m = /^(.*?)(?:\.(\d{1,2}|\d{4,}))?$/.exec(tok)!;
  const intPart = m[1].replace(/[,.]/g, "");
  return D(m[2] ? `${intPart}.${m[2]}` : intPart);
}

export function parseForecastText(text: string, lifeYears: number): ParsedTable {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const candidates: { nums: Decimal[]; raw: string }[] = [];
  const ignored: string[] = [];
  for (const raw of lines) {
    const nums = (raw.match(NUM) ?? []).map(toNumber);
    if (nums.length >= 3) candidates.push({ nums, raw });
    else ignored.push(raw);
  }
  // จำนวนคอลัมน์ที่พบบ่อยที่สุด = รูปแบบของตาราง
  const freq = new Map<number, number>();
  for (const c of candidates) freq.set(c.nums.length, (freq.get(c.nums.length) ?? 0) + 1);
  const colCount = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;

  // มีคอลัมน์ "ปีที่" หรือไม่ (OCR มักอ่านเลขปีในคอลัมน์แคบไม่ออก)
  const isYear = (n: Decimal) => n.isInteger() && n.gte(1) && n.lte(lifeYears);
  const full = candidates.filter((c) => c.nums.length === colCount);
  const hasYearCol = full.length > 0 && full.filter((c) => isYear(c.nums[0])).length >= full.length / 2;

  const rows: OcrRow[] = [];
  let totals: Decimal[] | null = null;
  for (const c of candidates) {
    if (rows.length < lifeYears && c.nums.length === colCount) {
      const cols = hasYearCol ? c.nums.slice(1) : c.nums;
      rows.push({ yearNo: rows.length + 1, cols, raw: c.raw });
    } else if (rows.length >= lifeYears - 1 && !totals && c.nums.length >= 2 && c.nums.length < colCount + (hasYearCol ? 0 : 1)) {
      totals = c.nums; // แถว "รวม" (ข้อความไทยถูกตัดออก เหลือแต่ตัวเลข)
    } else {
      ignored.push(c.raw);
    }
  }
  const dataCols = hasYearCol ? colCount - 1 : colCount;
  return { rows, totals, colCount: Math.max(0, dataCols), ignored };
}

export interface ColumnMap {
  kwh: number;
  /** ค่าผลประหยัด/ปี */
  savings: number | null;
  feeYear: number | null;
  feeMonth: number | null;
  feeCum: number | null;
  agency: number | null;
}

/** ค่าเริ่มต้นสำหรับตาราง 6 คอลัมน์ (หลังปีที่) แบบในข้อเสนอโครงการ */
export function defaultColumnMap(colCount: number): ColumnMap {
  if (colCount >= 6) return { kwh: 0, savings: 1, feeMonth: 2, feeYear: 3, feeCum: 4, agency: 5 };
  if (colCount === 5) return { kwh: 0, savings: 1, feeMonth: null, feeYear: 2, feeCum: 3, agency: 4 };
  return { kwh: 0, savings: colCount >= 2 ? 1 : null, feeMonth: null, feeYear: colCount >= 3 ? 2 : null, feeCum: null, agency: colCount >= 4 ? 3 : null };
}

export interface CheckResult {
  yearNo: number | "รวม";
  ok: boolean;
  message: string;
}

/** ตรวจความสอดคล้องเพื่อจับเลขที่ OCR อ่านผิด */
export function checkTable(t: ParsedTable, map: ColumnMap, lifeYears: number): CheckResult[] {
  const out: CheckResult[] = [];
  const col = (r: OcrRow, i: number | null) => (i === null ? null : (r.cols[i] ?? null));
  if (t.rows.length !== lifeYears) out.push({ yearNo: "รวม", ok: false, message: `อ่านได้ ${t.rows.length} ปี จาก ${lifeYears} ปี` });
  let cum = D(0);
  let ratio: Decimal | null = null;
  for (const r of t.rows) {
    const kwh = col(r, map.kwh);
    const baht = col(r, map.savings);
    const fy = col(r, map.feeYear);
    const fm = col(r, map.feeMonth);
    const fc = col(r, map.feeCum);
    const ag = col(r, map.agency);
    const msgs: string[] = [];
    if (!kwh) msgs.push("ไม่มีหน่วย/ปี");
    if (!baht && !fy) msgs.push("ไม่มีทั้งค่าผลประหยัดและค่าจัดการ");
    if (fy && fm && fm.times(12).minus(fy).abs().gt(12)) msgs.push(`ต่อเดือน×12 (${fm.times(12)}) ≠ ต่อปี (${fy})`);
    if (fy) {
      cum = cum.plus(fy);
      if (fc && !fc.minus(cum).abs().lte(1)) msgs.push(`ชำระสะสม (${fc}) ≠ ผลรวมต่อปี (${cum})`);
      if (fc) cum = fc; // ใช้ค่าในตารางต่อ เพื่อไม่ให้ผิดลามทุกแถว
    }
    if (fy && baht && ag && !baht.minus(fy).minus(ag).abs().lte(1)) msgs.push(`ผลประหยัด − ค่าจัดการ (${baht.minus(fy)}) ≠ ผลประหยัดหน่วยงาน (${ag})`);
    if (fy && baht && !baht.isZero()) {
      const r2 = fy.div(baht);
      if (ratio && r2.minus(ratio).abs().gt(0.002)) msgs.push(`สัดส่วนค่าจัดการ/ผลประหยัด ผิดจากแถวอื่น (${r2.toFixed(4)})`);
      ratio ??= r2;
    }
    out.push({ yearNo: r.yearNo, ok: msgs.length === 0, message: msgs.join(" · ") || "✓" });
  }
  if (t.totals && t.rows.length) {
    const sum = (i: number | null) => (i === null ? null : t.rows.reduce((a, r) => a.plus(r.cols[i] ?? 0), D(0)));
    const sk = sum(map.kwh);
    const sb = sum(map.savings);
    const tot = t.totals;
    const msgs: string[] = [];
    if (sk && tot[0] && !sk.minus(tot[0]).abs().lte(lifeYears)) msgs.push(`รวมหน่วย ${sk} ≠ แถวรวม ${tot[0]}`);
    if (sb && tot[1] && !sb.minus(tot[1]).abs().lte(lifeYears)) msgs.push(`รวมผลประหยัด ${sb} ≠ แถวรวม ${tot[1]}`);
    out.push({ yearNo: "รวม", ok: msgs.length === 0, message: msgs.join(" · ") || "✓ ผลรวมตรงกับแถวรวม" });
  }
  return out;
}
