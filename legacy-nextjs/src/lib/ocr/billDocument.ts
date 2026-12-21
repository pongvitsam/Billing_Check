/**
 * อ่าน "สรุปค่าจัดการพลังงาน" จากข้อความ OCR แล้วเทียบกับข้อมูลในระบบ
 *
 * OCR ภาพเอกสารความละเอียดต่ำอ่านผิดบ่อย (ตกตัวคั่น, ตกเลขนำหน้า, อ่าน 8 เป็น B ฯลฯ)
 * จึงไม่เชื่อค่าที่อ่านได้ตรง ๆ แต่ใช้ความซ้ำซ้อนของเอกสาร + ข้อมูลในระบบยืนยัน:
 *  - แต่ละแถวมี ล่าสุด / ครั้งก่อน / หน่วย → ต้องได้ ล่าสุด − ครั้งก่อน = หน่วย
 *  - "ครั้งก่อน" ต้องเท่ากับเลขอ่านงวดก่อนในระบบ
 *  - เลขที่อ่านได้ไม่ครบ (ตกเลขนำหน้า) ต้องตรงกับท้ายตัวเลขที่คำนวณได้
 * ผลแต่ละค่า: ok = ตรง, mismatch = ไม่ตรงกับระบบ, uncertain = ไม่มั่นใจ, unreadable = อ่านไม่ได้
 */
import { D, Decimal } from "../calc/decimal";

export type Tk = "on" | "off" | "hol";
const TOUS: Tk[] = ["on", "off", "hol"];
export type RowStatus = "ok" | "mismatch" | "uncertain" | "unreadable";

export interface MeterRef {
  meterNo: string;
  /** เลขอ่านครั้งก่อนในระบบ (งวดแรก = ค่าเริ่มต้น เช่น 0) */
  previous: Record<Tk, string> | null;
  /** หน่วยที่ใช้งวดก่อน (ใช้เลือกค่าที่สมเหตุสมผลเมื่อยืนยันไม่ได้) */
  lastKwh?: Record<Tk, string> | null;
}

export interface RowResult {
  tou: Tk;
  /** เลขล่าสุดที่ใช้กรอก (อาจซ่อมจากหลักฐานอื่นในเอกสาร) */
  latest: string | null;
  /** ค่าตามที่อ่านได้จากเอกสาร (ใช้เทียบกับที่โปรแกรมคำนวณ) */
  docLatest: string | null;
  docPrevious: string | null;
  docKwh: string | null;
  /** ข้อความดิบที่ OCR อ่านได้ของแต่ละช่อง (ใช้ดูว่าอ่านชัดไหม) */
  rawLatest: string | null;
  rawPrevious: string | null;
  rawKwh: string | null;
  /** ในเอกสารเอง ล่าสุด − ครั้งก่อน = หน่วย (แปลว่าอ่านถูกทั้ง 3 ช่อง) */
  docSelfConsistent: boolean;
  status: RowStatus;
  note: string;
  raw: string;
  /** ค่าล่าสุดทางเลือกอื่นที่เป็นไปได้ (ใช้ตัดสินด้วยแถวรวม) */
  alternatives?: string[];
}

export interface MeterResult {
  meterNo: string;
  headerRead: string | null;
  matchedBy: "number" | "previous" | "order";
  rows: RowResult[];
  totalCheck: "ok" | "fail" | "none";
  /** แถว "รวม" ของเครื่องวัดในเอกสาร */
  total: DocTotal | null;
}

export interface DocTotal {
  latest: string | null;
  previous: string | null;
  kwh: string | null;
  rawLatest: string | null;
  rawPrevious: string | null;
  rawKwh: string | null;
  selfConsistent: boolean;
}

export interface DocCalc {
  kwh: Record<Tk, string | null>;
  amount: Record<Tk, string | null>;
  /** เรทค่าไฟฐาน / เรทหลังส่วนลด ที่พิมพ์ในตารางคำนวณ */
  baseRate: Record<Tk, string | null>;
  paidRate: Record<Tk, string | null>;
  total: string | null;
  pea: string | null;
  company: string | null;
  totalCheck: "ok" | "fail" | "none";
  raw: {
    kwh: Record<Tk, string | null>;
    amount: Record<Tk, string | null>;
    baseRate: Record<Tk, string | null>;
    paidRate: Record<Tk, string | null>;
    total: string | null;
    pea: string | null;
    company: string | null;
  };
}

/** หัวตารางเอกสาร (ส่วนที่ OCR ภาษาอังกฤษอ่านได้: ตัวเลข/รหัส) — ค่าดิบตามที่อ่านได้ */
export interface DocHeader {
  contractNo: string | null;
  /** "1/240" */
  periodNo: string | null;
  contractMonths: string | null;
  tariff: string | null;
  peaPct: string | null;
  coPct: string | null;
  meterNos: string[];
  /** ข้อความภาษาไทย (อ่านได้จาก PDF ที่มีข้อความ — OCR ภาพอ่านไม่ได้) */
  contractYears?: string | null;
  serviceStart?: string | null;
  feeMonth?: string | null;
  readDateText?: string | null;
  /** เลขที่เอกสารของบริษัท (เช่น TCEMS007/010-2026) */
  docNo?: string | null;
  /** วันที่ออกเอกสาร YYYY-MM-DD (ค.ศ.) */
  issueDate?: string | null;
}

export interface BillDocResult {
  /** อ่านจากข้อความในไฟล์ PDF (แม่นทุกตัว ไม่ใช่ OCR) */
  exact?: boolean;
  rangeStart: string | null; // YYYY-MM-DD (ค.ศ.)
  rangeEnd: string | null;
  readDate: string | null; // = วันสิ้นสุดช่วง + 1
  meters: MeterResult[];
  calc: DocCalc;
  header: DocHeader;
  /** แถวตารางเปรียบเทียบค่าพลังงานจริงกับประมาณการ (หน้าสุดท้าย) — อ่านได้จาก PDF ที่มีข้อความ */
  compRows?: CompRow[];
  /** PDF ที่มีข้อความ: ผลอ่านทีละหน้า เพื่อตรวจทุกตัวเลขทุกหน้า */
  pages?: import("./extraPages").DocPage[];
  warnings: string[];
}

// ---------------------------------------------------------------- ตัวเลข

/** แก้ตัวอักษรที่ OCR อ่านผิดบ่อยในตัวเลข; อักขระที่เดาไม่ได้แทนด้วย ? */
export function normDigits(tok: string): string {
  const map: Record<string, string> = { B: "8", Q: "0", O: "0", o: "0", D: "0", S: "5", s: "5", I: "1", l: "1", "|": "1", Z: "2", z: "2", T: "7", G: "6", g: "9", "£": "8", "%": "?", "$": "5" };
  let out = "";
  for (const ch of tok) {
    if (/\d/.test(ch)) out += ch;
    else if (map[ch] !== undefined) out += map[ch];
  }
  return out;
}
const isNumTok = (t: string) => (t.match(/\d/g) ?? []).length >= 2 || /^[BQ£][.,\d]/.test(t);

/** ตัวเลข 4 ตำแหน่งทศนิยมจากสตริงตัวเลขล้วน (มี ? ได้) */
function fromDigits4(d: string): Decimal | null {
  if (!d || d.includes("?") || d.length < 5) return d && !d.includes("?") && d.length >= 1 && /^0+$/.test(d) ? D(0) : null;
  return D(d.slice(0, -4) + "." + d.slice(-4));
}
const s4 = (v: Decimal) => v.toFixed(4);
const digitsOf4 = (v: Decimal) => v.toFixed(4).replace(".", "");

/** แยกตัวเลขหลัง "RATE X" ให้ได้ 3 ค่า (รวมโทเคนที่ถูกตัดกลางตัวเลข เช่น "2,794 5800") */
function numTokens(rest: string): string[] {
  let toks = rest.split(/\s+/).filter((t) => isNumTok(t) || /^\d{4}$/.test(t));
  // ชิ้นที่ยังไม่ครบ (มีแต่ส่วนจำนวนเต็ม เช่น "2,794" "223%" "6,481" "12,126.") + ชิ้นถัดไปที่เป็นทศนิยม 4 หลัก → รวมเป็นค่าเดียว
  const incomplete = (t: string) =>
    !/[.,]\d{4}$/.test(t) && (/^[\d?%£BQ]{1,3}(?:[,.][\d?%£BQ]{3})*[.,]?$/.test(t) || normDigits(t).length <= 4);
  for (let i = 0; i < toks.length - 1; i++)
    if (incomplete(toks[i]) && /^\d{4}$/.test(toks[i + 1])) toks = [...toks.slice(0, i), toks[i].replace(/[.,]$/, "") + "." + toks[i + 1], ...toks.slice(i + 2)];
  return toks.filter(isNumTok);
}
function rowTokens(line: string): string[] {
  const m = /(?:RATE|PATE|RATER|PATER)\s*[A-C8®R]?\s*(.*)$/i.exec(line);
  const toks = numTokens(m ? m[1] : line);
  return toks.length > 3 ? toks.slice(toks.length - 3) : toks;
}
/** เรท (บาท/หน่วย) เช่น "2.6037" หรือ "26037" → 2.6037 */
function rateOf(tok: string | undefined): Decimal | null {
  if (!tok) return null;
  const d = normDigits(tok);
  return d.length === 5 && !d.includes("?") ? D(d[0] + "." + d.slice(1)) : null;
}

/** ค่าที่เป็นไปได้ของโทเคน (แทน ? ด้วย 0–9 ได้ไม่เกิน 1 ตัว) */
function candidates(tok: string | undefined): Decimal[] {
  if (!tok) return [];
  const d = normDigits(tok);
  const q = (d.match(/\?/g) ?? []).length;
  if (q === 0) {
    const v = fromDigits4(d);
    return v ? [v] : [];
  }
  if (q > 1) return [];
  return Array.from({ length: 10 }, (_, i) => fromDigits4(d.replace("?", String(i)))).filter((v): v is Decimal => !!v);
}
/** โทเคนอ่านได้ไม่ครบ แต่ตรงกับท้ายของค่าที่คาด (ตกเลขนำหน้า) */
function suffixMatch(tok: string | undefined, expected: Decimal): boolean {
  if (!tok) return false;
  const d = normDigits(tok);
  if (d.includes("?") || d.length < 5) return false;
  return digitsOf4(expected).endsWith(d);
}

// ---------------------------------------------------------------- แถวเครื่องวัด

const ham4 = (a: Decimal, b: Decimal) => {
  const x = digitsOf4(a), y = digitsOf4(b);
  return x.length !== y.length ? 99 : [...x].filter((c, i) => c !== y[i]).length;
};

function resolveRow(tou: Tk, raw: string, toks: string[], prevSys: Decimal | null, hint: Decimal | null): RowResult {
  const [tL, tP, tK] = toks.length === 3 ? toks : toks.length === 2 ? [toks[0], undefined, toks[1]] : [toks[0], undefined, undefined];
  const L = candidates(tL);
  const P = candidates(tP);
  const K = candidates(tK);
  const base = {
    tou,
    raw,
    docLatest: L[0] ? s4(L[0]) : null,
    docPrevious: P[0] ? s4(P[0]) : null,
    docKwh: K[0] ? s4(K[0]) : null,
    rawLatest: tL ?? null,
    rawPrevious: tP ?? null,
    rawKwh: tK ?? null,
    docSelfConsistent: false,
  };
  const eq = (a: Decimal, b: Decimal) => a.minus(b).abs().lt(0.00005);

  // 1) เอกสารสอดคล้องในตัว: ล่าสุด − ครั้งก่อน = หน่วย
  for (const l of L)
    for (const p of P)
      for (const k of K)
        if (eq(l.minus(p), k)) {
          const doc = { ...base, latest: s4(l), docLatest: s4(l), docPrevious: s4(p), docKwh: s4(k), docSelfConsistent: true };
          if (prevSys && !eq(p, prevSys)) return { ...doc, status: "mismatch", note: `เอกสารใช้ "ครั้งก่อน" ${s4(p)} แต่ในระบบ = ${s4(prevSys)}` };
          return { ...doc, status: "ok", note: "ล่าสุด − ครั้งก่อน = หน่วย ✓" };
        }
  if (prevSys) {
    // 2) ล่าสุด − ครั้งก่อน(ระบบ) = หน่วยในเอกสาร
    for (const l of L)
      for (const k of K)
        if (eq(l.minus(prevSys), k)) return { ...base, latest: s4(l), docKwh: s4(k), status: "ok", note: "ล่าสุด − ครั้งก่อนในระบบ = หน่วย ✓" };
    // 2b) อ่านผิด 1 หลัก: ค่าที่ ครั้งก่อน(ระบบ)+หน่วย ให้ ต่างจากเลขล่าสุดที่อ่านได้แค่ 1 หลัก (หรือกลับกัน)
    for (const l of L)
      for (const k of K) {
        // เลขล่าสุดกับหน่วยขัดกัน 1 หลัก — ไม่รู้ว่าฝั่งไหนอ่านผิด: ใช้เลขที่อ่านตรง ๆ ก่อน แล้วให้แถวรวมตัดสิน
        const c = prevSys.plus(k);
        if (ham4(c, l) === 1 || (!l.minus(prevSys).isNegative() && ham4(l.minus(prevSys), k) === 1))
          return { ...base, latest: s4(l), docKwh: s4(k), status: "uncertain", alternatives: [s4(c)], note: `เลขล่าสุด (${s4(l)}) กับ ครั้งก่อน + หน่วย (${s4(c)}) ต่างกัน 1 หลัก — ตรวจกับภาพ` };
      }
    // 3) ซ่อมเลขที่อ่านไม่ครบ: ล่าสุดอ่านได้ หน่วยตกเลขนำหน้า (หรือกลับกัน)
    for (const l of L) {
      const k = l.minus(prevSys);
      if (!k.isNegative() && suffixMatch(tK, k)) return { ...base, latest: s4(l), docKwh: s4(k), status: "ok", note: "หน่วยอ่านไม่ครบ แต่ตรงกับ ล่าสุด − ครั้งก่อน ✓" };
    }
    for (const k of K) {
      const l = prevSys.plus(k);
      if (suffixMatch(tL, l) || (P.some((p) => eq(p, prevSys)) && !L.length))
        return { ...base, latest: s4(l), docKwh: s4(k), status: "ok", note: "ล่าสุดอ่านไม่ครบ ใช้ ครั้งก่อน + หน่วย ✓" };
    }
    // 4) ยืนยันไม่ได้ → เลือกค่าที่หน่วยใกล้ "หน่วยงวดก่อน" ที่สุด แล้วแจ้งว่าไม่มั่นใจ
    const opts: { latest: Decimal; why: string }[] = [];
    for (const l of L) if (!l.lt(prevSys)) opts.push({ latest: l, why: "ใช้เลขล่าสุดที่อ่านได้" });
    for (const k of K) opts.push({ latest: prevSys.plus(k), why: "คำนวณจาก ครั้งก่อน + หน่วย" });
    if (opts.length) {
      const dist = (o: { latest: Decimal }) => (hint ? o.latest.minus(prevSys).minus(hint).abs() : D(0));
      opts.sort((a, b) => dist(a).cmp(dist(b)));
      const o = opts[0];
      return { ...base, latest: s4(o.latest), status: "uncertain", note: `${o.why} (ยืนยันข้ามไม่ได้) — ตรวจกับภาพ` };
    }
  } else if (L.length) {
    return { ...base, latest: s4(L[0]), status: "uncertain", note: "ไม่มีเลขครั้งก่อนในระบบให้เทียบ" };
  }
  return { ...base, latest: null, status: "unreadable", note: "อ่านตัวเลขไม่ได้ — กรอกเอง" };
}

// ---------------------------------------------------------------- เอกสารทั้งหน้า

function beDateToIso(s: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!m) return null;
  const y = Number(m[3]) - 543;
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
function addDayIso(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const hamming = (a: string, b: string) => (a.length !== b.length ? 99 : [...a].filter((c, i) => c !== b[i]).length);
const money = (t: string | undefined) => {
  if (!t) return null;
  const d = normDigits(t);
  return d.length >= 3 && !d.includes("?") ? D(d.slice(0, -2) + "." + d.slice(-2)) : null;
};

/** อ่านหัวตาราง: เลขที่สัญญา, งวด n/N, อายุสัญญา (เดือน), ประเภทอัตรา, % ส่วนแบ่ง, รายการหมายเลขเครื่องวัด */
/** แก้ข้อความไทยจาก PDF ที่ฟอนต์แมป "า" เป็น "ำ" (ใช้กับป้าย/วันที่ ซึ่งไม่มีสระอำจริง) */
export const fixThai = (s: string) => s.replace(/ำ/g, "า").replace(/\s+\./g, ".");

export const TH_MONTH_NAMES = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
/** "6 กรกฎาคม 2569" / "21 ตุลาคม พ.ศ. 2569" → "2026-07-06" */
export function thaiDateToIso(s: string): string | null {
  const m = /(\d{1,2})\s+(\S+)\s+(?:พ\.ศ\.\s*)?(\d{4})/.exec(fixThai(s));
  if (!m) return null;
  const mo = TH_MONTH_NAMES.indexOf(m[2]) + 1;
  if (!mo) return null;
  let y = +m[3];
  if (y > 2400) y -= 543;
  return `${y}-${String(mo).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

export function parseHeader(lines: string[]): DocHeader {
  const h: DocHeader = { contractNo: null, periodNo: null, contractMonths: null, tariff: null, peaPct: null, coPct: null, meterNos: [], contractYears: null, serviceStart: null, feeMonth: null, readDateText: null, docNo: null, issueDate: null };
  // 1) อ่านตามป้ายภาษาไทย (PDF มีข้อความ) — แม่นที่สุด
  //    บาง PDF ฟอนต์แมปผิด "า" กลายเป็น "ำ" (เช่น "สัญญำ", "มิถุนำยน") → แปลงกลับก่อนอ่าน
  for (const raw of lines) {
    const l = fixThai(raw);
    let m: RegExpExecArray | null;
    if (!h.contractNo && (m = /^เลขที่สัญญา\s+(.+)$/.exec(l))) h.contractNo = m[1].trim();
    if (!h.contractYears && (m = /^อายุสัญญา\s+(\d+)\s*ปี(?:.*?\(\s*(\d+))?/.exec(l))) [h.contractYears, h.contractMonths] = [m[1], m[2] ?? h.contractMonths];
    if (!h.serviceStart && (m = /^วันที่เริ่มให้บริการ\s+(.+)$/.exec(l))) h.serviceStart = m[1].trim();
    if (!h.feeMonth && (m = /^ค่าจัดการพลังงานเดือน\s+(.+)$/.exec(l))) h.feeMonth = m[1].trim();
    if (!h.periodNo && (m = /^งวดการจ่ายเงินที่\s+(\d+)\s*\/\s*(\d+)/.exec(l))) h.periodNo = `${m[1]}/${m[2]}`;
    if (!h.tariff && (m = /^ประเภทอัตรา\s+(\S+)/.exec(l))) h.tariff = m[1];
    if (!h.readDateText && (m = /^วันที่อ่านหน่วย\s+(.+)$/.exec(l))) h.readDateText = m[1].trim();
    if (!h.issueDate && (m = /(?:วันที่ออกเอกสาร|วันที่\s*\(DATE\))\s*:?\s*(\d{1,2}\s+\S+\s+(?:พ\.ศ\.\s*)?\d{4})/.exec(l))) h.issueDate = thaiDateToIso(m[1]);
    if (!h.docNo && (m = /เลขที่เอกสาร\s*:?\s*([A-Za-z0-9][\w./-]*\d[\w./-]*)/.exec(l))) h.docNo = m[1];
    if (!h.meterNos.length && (m = /^(?:รหัสเครื่องวัด|หมายเลขเครื่องวัด)\s+(.+)$/.exec(l))) h.meterNos = m[1].split(/[\s,]+/).filter((x) => /^[A-Za-z0-9-]{4,}$/.test(x));
  }
  // 2) ภาพ (OCR อ่านภาษาไทยไม่ได้) — เดาจากรูปแบบตัวเลข
  for (const l of lines) {
    if (!h.meterNos.length && /\d{9,10}\s*,\s*\d{9,10}/.test(l)) h.meterNos = l.match(/\d{9,10}/g) ?? [];
    if (!h.contractNo) {
      const m = /P\s*E\s*A[^\s]*?\d{1,3}\s*\/\s*\d{3,4}\S?/i.exec(l);
      if (m) h.contractNo = m[0];
    }
    if (!h.periodNo && !/PEA/i.test(l)) {
      const m = /^\s*(\d{1,3})\s*\/\s*(\d{3})\s*$/.exec(l) ?? /(?:^|\s)(\d{1,3})\s*\/\s*(\d{3})(?=\s|$)/.exec(l);
      if (m) h.periodNo = `${m[1]}/${m[2]}`;
    }
    if (!h.contractMonths) {
      const m = /\(\s*(\d{3})\s*[^\d()]{0,12}\)/.exec(l);
      if (m) h.contractMonths = m[1];
    }
    if (!h.tariff) {
      const m = /^\s*(\d)\s*\.?\s*(\d)\s*\.?\s*(\d)\s*$/.exec(l);
      if (m) h.tariff = l.trim();
    }
    if (!h.peaPct) {
      const m = /(\d{1,2}[.,]\d{1,2})\s*%.*?(\d{1,2}[.,]\d{1,2})\s*%/.exec(l);
      if (m) [h.peaPct, h.coPct] = [m[1].replace(",", "."), m[2].replace(",", ".")];
    }
  }
  return h;
}

export interface CompRow {
  /** งวดที่ (นับต่อเนื่องตลอดสัญญา) — ถ้า rel = เดือนที่ 1–12 ในปีสัญญา (แบบ TC) */
  index: number;
  rel?: boolean;
  fKwh: string;
  fBaht: string;
  kwh: string;
  base: string;
  amount: string;
  dKwh: string;
  dBaht: string;
  pct: string;
}

/**
 * ตารางเปรียบเทียบ (หน้าสุดท้าย) เฉพาะแถวที่มีค่าผลิตได้จริง
 *  - SPP: "( มิถุนายน - งวดที่ 1) 75,396.7500 281,011.67 73,589.64 278,740.34 236,927.64 -1,807.1100 - 2,271.33 -2.40%"
 *  - TC : "1 33,400.0000 91,467.42 34,791.8477 123,390.76 92,542.90 1,391.8477 31,923.34 4.17%" (เดือนที่ในปีสัญญา)
 */
export function parseCompRows(lines: string[]): CompRow[] {
  const start = lines.findIndex((l) => /ตารางเปรียบเทียบ/.test(fixThai(l)));
  if (start < 0) return [];
  const out: CompRow[] = [];
  for (const raw of lines.slice(start + 1)) {
    const l = fixThai(raw).replace(/-\s+(?=\d)/g, "-");
    if (/^รวม/.test(l)) break;
    let index: number | null = null;
    let rel = false;
    let rest = l;
    const m1 = /^\(\s*\S+\s*-\s*งวดที่\s*(\d+)\s*\)\s*(.*)$/.exec(l);
    const m2 = /^(\d{1,2})\s+(.*)$/.exec(l);
    if (m1) [index, rest] = [+m1[1], m1[2]];
    else if (m2 && +m2[1] >= 1 && +m2[1] <= 12) [index, rest, rel] = [+m2[1], m2[2], true];
    if (index === null) continue;
    const nums = rest.match(/-?[\d,]+\.\d+%?/g) ?? [];
    if (nums.length < 8) continue; // แถวที่มีแต่ประมาณการ
    const v = nums.map((x) => x.replace(/[,%]/g, ""));
    out.push({ index, ...(rel ? { rel } : {}), fKwh: v[0], fBaht: v[1], kwh: v[2], base: v[3], amount: v[4], dKwh: v[5], dBaht: v[6], pct: v[7] });
  }
  return out;
}

export function parseBillDocument(text: string, meters: MeterRef[]): BillDocResult {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const warnings: string[] = [];

  // ช่วงเวลาที่อ่านหน่วย
  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;
  for (const l of lines) {
    const m = /(\d{1,2}\/\d{1,2}\/25\d\d)\s*-\s*(\d{1,2}\/\d{1,2}\/25\d\d)/.exec(l);
    if (m) {
      rangeStart = beDateToIso(m[1]);
      rangeEnd = beDateToIso(m[2]);
      break;
    }
  }

  // แบ่งบล็อกเครื่องวัด: บรรทัดที่มีเลข 9 หลัก (หมายเลขเครื่องวัด) ตามด้วยแถว RATE A/B/C
  type Block = { header: string | null; rows: { raw: string; toks: string[] }[]; total: string[] | null };
  const blocks: Block[] = [];
  let cur: Block | null = null;
  const strictRateRow = (l: string) => /(RATE|PATE)\s*[A-C8®R]?\b|RATE[A-C8R]/i.test(l) && /PEAK|PEAX|HOL|OFF/i.test(l);
  // คำว่า RATE A/B/C หาย (ข้อความ PDF ตกคำ): ยังเป็นแถวเลขอ่านหน่วยถ้ามีเลข 4 ทศนิยมพอดี 3 ค่า (ล่าสุด/ครั้งก่อน/หน่วย) — ตารางคำนวณมีเรท/เงิน (ทศนิยม 2 ตำแหน่ง) จึงไม่เข้าเงื่อนไขนี้
  const looseRateRow = (l: string) => /PEAK|PEAX|HOLIDAY|HOLDAY|\bOFF\b|^kWh\b/i.test(l) && (l.match(/\d[\d,]*\.\d{4}(?!\d)/g) ?? []).length === 3 && (l.match(/\d[\d,]*\.\d{1,3}(?!\d)|\d[\d,]*\.\d{5,}/g) ?? []).length === 0;
  const isRateRow = (l: string) => strictRateRow(l) || looseRateRow(l);
  for (const l of lines) {
    const num9 = /\b(\d{9})\b/.exec(l);
    if (num9 && !isRateRow(l) && !/,\s*\d{9}/.test(l)) {
      cur = { header: num9[1], rows: [], total: null };
      blocks.push(cur);
      continue;
    }
    if (isRateRow(l)) {
      if (!cur || cur.rows.length >= 3) {
        cur = { header: null, rows: [], total: null };
        blocks.push(cur);
      }
      cur.rows.push({ raw: l, toks: rowTokens(l) });
      continue;
    }
    if (cur && cur.rows.length === 3 && !cur.total) {
      const toks = rowTokens(l);
      if (toks.length >= 2) cur.total = toks.length === 3 ? toks : [toks[0], "", toks[1]];
    }
  }
  const meterBlocks = blocks.filter((b) => b.rows.length >= 1);
  if (!meterBlocks.length) warnings.push("ไม่พบตารางเลขอ่านมิเตอร์ในภาพ");

  // จับคู่บล็อกกับมิเตอร์ในระบบ: คะแนนจาก "ครั้งก่อน" ที่ตรงกับระบบ (หลักฐานแรงสุด) + เลขเครื่องวัด + ลำดับ
  const scoreOf = (b: Block, bi: number, m: MeterRef, mi: number) => {
    let prevHits = 0;
    if (m.previous)
      b.rows.forEach((r, i) => {
        const pv = D(m.previous![TOUS[i]]);
        if (pv.isZero()) return;
        const p = candidates(r.toks[1]);
        const l = candidates(r.toks[0]);
        const k = candidates(r.toks[2]);
        const hit = p.some((x) => x.minus(pv).abs().lt(0.00005)) || l.some((x) => k.some((y) => x.minus(y).minus(pv).abs().lt(0.00005)));
        if (hit) prevHits++;
      });
    const num = b.header === m.meterNo ? 3 : b.header ? Math.max(0, 2 - hamming(b.header, m.meterNo)) : 0;
    return { total: prevHits * 10 + num + (bi === mi ? 0.5 : 0), prevHits, num };
  };
  const pairs: { bi: number; mi: number; sc: ReturnType<typeof scoreOf> }[] = [];
  meterBlocks.forEach((b, bi) => meters.forEach((m, mi) => pairs.push({ bi, mi, sc: scoreOf(b, bi, m, mi) })));
  pairs.sort((a, b) => b.sc.total - a.sc.total);
  const used = new Set<string>();
  const usedB = new Set<number>();
  const assign: { block: Block; meter: MeterRef; by: MeterResult["matchedBy"]; bi: number }[] = [];
  for (const pr of pairs) {
    const m = meters[pr.mi];
    if (usedB.has(pr.bi) || used.has(m.meterNo)) continue;
    used.add(m.meterNo);
    usedB.add(pr.bi);
    assign.push({ block: meterBlocks[pr.bi], meter: m, bi: pr.bi, by: pr.sc.prevHits > 0 ? "previous" : pr.sc.num > 0 ? "number" : "order" });
  }
  assign.sort((a, b) => a.bi - b.bi);

  const meterResults: MeterResult[] = assign.map(({ block, meter, by }) => {
    const rows = TOUS.map((tou, i) => {
      const r = block.rows[i];
      const prev = meter.previous ? D(meter.previous[tou]) : null;
      const hint = meter.lastKwh ? D(meter.lastKwh[tou]) : null;
      return r ? resolveRow(tou, r.raw, r.toks, prev, hint) : { tou, raw: "", latest: null, docLatest: null, docPrevious: null, docKwh: null, rawLatest: null, rawPrevious: null, rawKwh: null, docSelfConsistent: false, status: "unreadable" as RowStatus, note: "ไม่พบแถวนี้ในภาพ" };
    });
    // แถวรวมของเครื่อง: ใช้ตัดสินแถวที่ "ไม่มั่นใจ" (มีทางเลือก) — ผ่านแบบเดียว → ยืนยัน
    if (block.total) {
      const tot = candidates(block.total[0]);
      const ok = (sum: Decimal) => tot.some((x) => x.minus(sum).abs().lt(0.00005)) || suffixMatch(block.total![0], sum);
      const choices = rows.map((r) => (r.latest ? [r.latest, ...(r.status === "uncertain" ? r.alternatives ?? [] : [])] : []));
      if (choices.every((c) => c.length) && choices.some((c) => c.length > 1)) {
        const combos: string[][] = [[]];
        for (const c of choices) combos.splice(0, combos.length, ...combos.flatMap((x) => c.map((v) => [...x, v])));
        const good = combos.filter((cb) => ok(cb.reduce((a, v) => a.plus(v), D(0))));
        if (good.length === 1)
          good[0].forEach((v, i) => {
            if (rows[i].status === "uncertain" && rows[i].alternatives) rows[i] = { ...rows[i], latest: v, status: "ok", note: "ยืนยันด้วยแถวรวมของเครื่องวัด ✓" };
          });
      }
    }
    // ตรวจแถวรวมของเครื่อง: Σ ล่าสุด = รวมล่าสุด
    let totalCheck: MeterResult["totalCheck"] = "none";
    if (block.total && rows.every((r) => r.latest)) {
      const sumL = rows.reduce((a, r) => a.plus(r.latest!), D(0));
      const c = candidates(block.total[0]);
      totalCheck = c.some((x) => x.minus(sumL).abs().lt(0.00005)) || suffixMatch(block.total[0], sumL) ? "ok" : "fail";
    }
    let total: DocTotal | null = null;
    if (block.total) {
      const [tL, tP, tK] = block.total;
      const L = candidates(tL), P = tP ? candidates(tP) : [], K = candidates(tK);
      let pick: [Decimal | undefined, Decimal | undefined, Decimal | undefined] = [L[0], P[0], K[0]];
      let selfConsistent = false;
      for (const l of L) for (const p of P) for (const k of K) if (!selfConsistent && l.minus(p).minus(k).abs().lt(0.00005)) { pick = [l, p, k]; selfConsistent = true; }
      total = {
        latest: pick[0] ? s4(pick[0]) : null,
        previous: pick[1] ? s4(pick[1]) : null,
        kwh: pick[2] ? s4(pick[2]) : null,
        rawLatest: tL || null,
        rawPrevious: tP || null,
        rawKwh: tK || null,
        selfConsistent,
      };
    }
    return { meterNo: meter.meterNo, headerRead: block.header, matchedBy: by, rows, totalCheck, total };
  });
  const missing = meters.filter((m) => !used.has(m.meterNo)).map((m) => m.meterNo);
  if (missing.length) warnings.push(`ไม่พบข้อมูลของมิเตอร์ ${missing.join(", ")} ในภาพ`);

  // ตารางคำนวณ: kWh / เรทฐาน / เรทหลังส่วนลด / เงิน
  const T0 = (): Record<Tk, string | null> => ({ on: null, off: null, hol: null });
  const calc: DocCalc = {
    kwh: T0(), amount: T0(), baseRate: T0(), paidRate: T0(), total: null, pea: null, company: null, totalCheck: "none",
    raw: { kwh: T0(), amount: T0(), baseRate: T0(), paidRate: T0(), total: null, pea: null, company: null },
  };
  const lastRateIdx = lines.reduce((a, l, i) => (isRateRow(l) ? i : a), -1);
  const after = lines.slice(lastRateIdx + 1);
  let calcRow = 0;
  for (let i = 0; i < after.length; i++) {
    const l = after[i];
    // "HOLIDAY" มักถูกอ่านเป็น HOLDAY / HOUDAY / HOLDWY
    if (calcRow < 3 && /PEAK|PEAX|HOL|HOU[DI]|LIDAY/i.test(l)) {
      const tou: Tk = /OFF/i.test(l) ? "off" : /HOL|HOU[DI]|LIDAY/i.test(l) ? "hol" : "on";
      const m = /(?:PEAK|PEAX|HOLIDAY|HOLDAY|HOUDAY|HOLDWY|HOL\w*)\s*(.*)$/i.exec(l);
      const toks = numTokens(m ? m[1] : l);
      const tKw = toks[0], tAm = toks.length >= 2 ? toks[toks.length - 1] : undefined;
      const mid = toks.slice(1, -1);
      const [tBase, tPaid] = mid.length === 2 ? mid : [undefined, undefined];
      const kw = candidates(tKw)[0];
      const am = money(tAm);
      const br = rateOf(tBase), pr = rateOf(tPaid);
      if (kw) calc.kwh[tou] = s4(kw);
      if (am) calc.amount[tou] = am.toFixed(2);
      if (br) calc.baseRate[tou] = br.toFixed(4);
      if (pr) calc.paidRate[tou] = pr.toFixed(4);
      calc.raw.kwh[tou] = tKw ?? null;
      calc.raw.amount[tou] = tAm ?? null;
      calc.raw.baseRate[tou] = tBase ?? null;
      calc.raw.paidRate[tou] = tPaid ?? null;
      calcRow++;
      continue;
    }
    if (calcRow >= 3) {
      const ms = l.match(/\d{1,3}(?:,\d{3})+\.\d{2}\b|\d+\.\d{2}\b/g);
      if (!ms) continue;
      const tok = ms[ms.length - 1];
      const v = money(tok)!;
      if (!calc.total) [calc.total, calc.raw.total] = [v.toFixed(2), tok];
      else if (!calc.pea) [calc.pea, calc.raw.pea] = [v.toFixed(2), tok];
      else if (!calc.company) [calc.company, calc.raw.company] = [v.toFixed(2), tok];
    }
  }
  // ยอดหน่วยรวมแต่ละอัตราในตารางคำนวณ: Σ (ล่าสุด − ครั้งก่อน) ทุกเครื่อง ต้องเท่ากัน → ใช้ตัดสินแถวที่ยังไม่มั่นใจ
  for (const [ti, tou] of TOUS.entries()) {
    const target = calc.kwh[tou];
    if (!target) continue;
    const items = meterResults.map((m) => {
      const ref = meters.find((x) => x.meterNo === m.meterNo)!;
      const prev = ref.previous ? D(ref.previous[tou]) : D(0);
      const r = m.rows[ti];
      const opts = r.latest ? [r.latest, ...(r.status === "uncertain" ? r.alternatives ?? [] : [])] : [];
      return { m, r, prev, opts };
    });
    if (items.some((x) => !x.opts.length) || !items.some((x) => x.opts.length > 1) || items.filter((x) => x.opts.length > 1).length > 8) continue;
    let combos: string[][] = [[]];
    for (const it of items) combos = combos.flatMap((cb) => it.opts.map((v) => [...cb, v]));
    const good = combos.filter((cb) => cb.reduce((a, v, i) => a.plus(D(v).minus(items[i].prev)), D(0)).minus(target).abs().lt(0.00005));
    if (good.length === 1)
      good[0].forEach((v, i) => {
        const it = items[i];
        if (it.r.status === "uncertain" && it.r.alternatives) it.m.rows[ti] = { ...it.r, latest: v, status: "ok", note: "ยืนยันด้วยหน่วยรวมในตารางคำนวณ ✓" };
      });
  }
  if (calc.total && TOUS.every((t) => calc.amount[t])) {
    const s = TOUS.reduce((a, t) => a.plus(calc.amount[t]!), D(0));
    calc.totalCheck = s.eq(calc.total) ? "ok" : "fail";
  }

  const header = parseHeader(lines);
  return { rangeStart, rangeEnd, readDate: rangeEnd ? addDayIso(rangeEnd) : null, meters: meterResults, calc, header, compRows: parseCompRows(lines), warnings };
}
