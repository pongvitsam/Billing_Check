/**
 * ตรวจเอกสารบริษัททุกส่วนเทียบกับที่โปรแกรมคำนวณ
 *
 * แนวคิด: ใช้ "เลขอ่านล่าสุด" จากภาพเป็นข้อมูลตั้งต้น (+ "ครั้งก่อน" จากระบบ) → โปรแกรมคำนวณทุกอย่างเอง
 * แล้วเทียบกับตัวเลขที่พิมพ์ในเอกสารทีละช่อง:
 *  - ok         ตรง
 *  - mismatch   ไม่ตรง และค่าในเอกสารน่าจะอ่านถูก (ตัวเลขในเอกสารสอดคล้องกันเอง หรือรูปแบบตัวเลขสมบูรณ์) → เอกสารน่าจะผิด
 *  - uncertain  ไม่ตรง แต่อาจเป็นการอ่านภาพผิด (ต่าง 1 หลัก, ตกเลขนำหน้า, อ่านเลขล่าสุดไม่ชัด) → ดูภาพ
 *  - unreadable อ่านค่านี้จากภาพไม่ได้
 * หลักสำคัญ: เอกสารที่ถูกต้องต้องไม่ถูกบอกว่า "ไม่ตรง" เพราะ OCR อ่านพลาด
 */
import { D, round } from "../calc/decimal";
import { periodOfReadDate } from "../calc/period";
import { normDigits, type BillDocResult, type Tk } from "./billDocument";
import type { PageExtras } from "./extraPages";
import { TH_MONTHS_FULL } from "../calc/period";
import type { HeaderValues } from "../billHeader";

export type CheckStatus = "ok" | "mismatch" | "uncertain" | "unreadable";
type T3<V> = Record<Tk, V>;

export interface CheckItem {
  id: string;
  group: string;
  label: string;
  doc: string | null;
  prog: string | null;
  /** ทศนิยมสำหรับแสดง (4 = หน่วย/เลขอ่าน/เรท, 2 = เงิน) */
  dp: number;
  status: CheckStatus;
  note: string;
  /** หน่วยต่างจากงวดก่อนเกิน ±50% */
  anomaly?: string;
}

/** สถานะของเลขล่าสุดในฟอร์ม: ok = อ่านจากภาพได้ชัด, manual = ผู้ใช้กรอก/แก้เอง */
export type LatestState = "ok" | "uncertain" | "unreadable" | "manual";

export interface ProgramMeter {
  meterNo: string;
  name: string;
  previous: T3<string> | null;
  latest: T3<string | null>;
  kwh: T3<string> | null;
  latestState: T3<LatestState>;
  lastKwh?: T3<string> | null;
  /** งวดแรกของมิเตอร์: ครั้งก่อนอ่านจากเอกสาร (ไม่มีงวดก่อนในระบบให้เทียบ) */
  firstReading?: boolean;
  previousState?: T3<LatestState>;
  /** งวดที่ดึงเลขครั้งก่อนมา (งวดถัด ๆ ไป) */
  previousFrom?: string | null;
}

export interface ProgramSide {
  period: string;
  /** วันเริ่มช่วงอ่านหน่วยที่ระบบคาด (YYYY-MM-DD) */
  rangeStart: string | null;
  meters: ProgramMeter[];
  siteKwh: T3<string> | null;
  baseRate: T3<string> | null;
  paidRate: T3<string> | null;
  amountLines: T3<string> | null;
  amount: string | null;
  pea: string | null;
  company: string | null;
  share: { pea: string; company: string } | null;
  /** หัวตารางที่ใช้จริงของงวด (อัตโนมัติ + ที่ผู้ตรวจแก้) */
  header?: HeaderValues;
  /** ตารางเปรียบเทียบของปีสัญญานี้ตามที่ระบบคำนวณ (งวดปัจจุบันใช้ค่าจากฟอร์ม) */
  yearRows?: ProgCompRow[];
  /** เลขที่สัญญา กฟภ.–ผู้รับบริการ (หน้า "สำหรับผู้รับบริการ") */
  customerContractNo?: string;
  /** สถานที่ที่หน้าแรกของเอกสารเป็น "ยอดรวมหลายเครื่องวัด" (ไม่แสดงรายเครื่อง): เครื่องวัดเสมือนรวมทุกเครื่อง ใช้เทียบกับแถวรวมของหน้าแรก (รายเครื่องยังใช้กับหน้าตารางเครื่องวัด) */
  aggMeter?: ProgramMeter;
  /** วันที่อ่านหน่วยในฟอร์ม (YYYY-MM-DD) */
  readDate?: string | null;
  /** สถิติรายเดือนของปีปฏิทินของงวดนี้ (งวดปัจจุบันใช้ค่าจากฟอร์ม) */
  monthStats?: { yearCE: number; rows: ProgStatRow[] };
  /** สถิติย้อนหลังรายปีปฏิทิน */
  yearHist?: ProgYearRow[];
}

export interface ProgStatRow {
  month: number;
  has: boolean;
  kwh: T3<string> | null;
  rate: T3<string> | null;
  lines: T3<string> | null;
  total: string | null;
  amount: string | null;
}
export interface ProgYearRow {
  yearBE: number;
  count: number;
  max: string | null;
  min: string | null;
  kwh: string | null;
  amount: string | null;
}

export interface ProgCompRow {
  index: number;
  label: string;
  fKwh: string | null;
  fBaht: string | null;
  kwh: string | null;
  base: string | null;
  amount: string | null;
  dKwh: string | null;
  dBaht: string | null;
  pct: string | null;
}

/** ระยะแก้ไข (Levenshtein) สำหรับข้อความสั้น */
function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** เทียบช่องหัวตาราง: ตรง / ใกล้เคียง (อาจอ่านภาพพลาด) / ไม่ตรง (เฉพาะเมื่อค่าในภาพรูปแบบสมบูรณ์) */
function judgeText(doc: string | null, prog: string | null, wellFormed: boolean, exact = false, show?: [string | null, string | null]): { status: CheckStatus; note: string } {
  if (prog === null) return { status: "uncertain", note: "ไม่มีค่าในระบบ" };
  if (doc === null) return { status: "unreadable", note: exact ? "ไม่พบช่องนี้ในเอกสาร" : "อ่านช่องนี้จากภาพไม่ได้ — ดูภาพ" };
  if (doc === prog) return { status: "ok", note: "" };
  // PDF ที่มีข้อความ: อ่านตรงจากไฟล์ ไม่มีการอ่านพลาด → ต่างกัน = ไม่ตรงจริง
  if (exact) return { status: "mismatch", note: `เอกสาร (PDF) เป็น "${show?.[0] ?? doc}" แต่หัวตารางในระบบเป็น "${show?.[1] ?? prog}" — ถ้างวดนี้ต้องเป็นค่าในเอกสาร ให้กด "แก้ไข" ที่หัวตาราง หรือแก้ข้อมูลโครงการ` };
  const close = looksLikeOcrSlip(doc, prog) || lev(doc, prog) <= 2;
  if (close || !wellFormed) return { status: "uncertain", note: `ภาพอ่านได้ "${doc}" แต่หัวตารางในระบบเป็น "${prog}" — อาจเป็นการอ่านภาพพลาด ดูภาพ: ถ้าในภาพเป็นค่านี้จริง แสดงว่าเอกสารผิด` };
  return { status: "mismatch", note: `เอกสารเป็น "${doc}" แต่หัวตารางในระบบเป็น "${prog}" — ถ้างวดนี้ต้องเป็นค่าในเอกสาร ให้กด "แก้ไข" ที่หัวตาราง` };
}
const alnum = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "");

const TOUS: Tk[] = ["on", "off", "hol"];
const TOU_LBL: T3<string> = { on: "A On Peak", off: "B Off Peak", hol: "C Holiday" };

// ---------------------------------------------------------------- ตัวช่วยตัดสิน

/** ต่างกันแบบที่ OCR อ่านพลาดบ่อย: ต่าง 1 หลัก, ตก/เกินเลขนำหน้าหรือท้าย, ขาด/เกิน 1 หลัก */
export function looksLikeOcrSlip(a: string, b: string): boolean {
  if (a === b) return false;
  if (a.length === b.length) return [...a].filter((c, i) => c !== b[i]).length <= 1;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (l.endsWith(s) || l.startsWith(s)) return true;
  if (l.length - s.length === 1) for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return true;
  return false;
}

const WELL_FORMED: Record<number, RegExp> = {
  4: /^\d{1,3}(,\d{3})*\.\d{4}$/,
  2: /^\d{1,3}(,\d{3})*\.\d{2}$/,
};
const RATE_FORMED = /^\d\.\d{4}$/;

const fmt = (v: string, dp: number) => {
  const [i, f] = D(v).toFixed(dp).split(".");
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
};

interface JudgeIn {
  raw: string | null | undefined;
  doc: string | null;
  prog: string | null;
  dp: number;
  rate?: boolean;
  /** ตัวเลขในเอกสารยืนยันกันเอง (เช่น ผลรวมตรง) → ค่าที่อ่านได้เชื่อถือได้ */
  confirmed?: boolean;
  /** เลขล่าสุดที่ใช้คำนวณบางตัวยังไม่มั่นใจ */
  shaky?: boolean;
  /** ระบบไม่ได้คำนวณ แต่เป็นค่าที่ต้องเท่ากับ (เช่น ครั้งก่อนในระบบ) */
  what?: string;
}

function judge(j: JudgeIn): { status: CheckStatus; note: string } {
  if (j.prog === null) return { status: "uncertain", note: "ระบบคำนวณค่านี้ไม่ได้ (ข้อมูลในระบบหรือเลขล่าสุดยังไม่ครบ)" };
  if (j.doc === null) return { status: "unreadable", note: j.raw ? `อ่านจากภาพได้ "${j.raw}" แปลงเป็นตัวเลขไม่ได้ — ดูภาพ` : "อ่านค่านี้จากภาพไม่ได้ — ดูภาพ" };
  const d = D(j.doc), p = D(j.prog);
  if (d.toFixed(j.dp) === p.toFixed(j.dp)) return { status: "ok", note: "" };
  const diff = d.minus(p);
  const diffTxt = `${diff.isNegative() ? "" : "+"}${fmt(diff.toString(), j.dp)}`;
  if (j.shaky) return { status: "uncertain", note: `ต่าง ${diffTxt} แต่เลขล่าสุดบางตัวยังอ่านไม่ชัด — แก้เลขล่าสุดให้ถูกก่อน ผลตรวจจะคำนวณใหม่` };
  if (j.confirmed) return { status: "mismatch", note: `ต่าง ${diffTxt} — ตัวเลขในเอกสารสอดคล้องกันเอง จึงน่าจะอ่านถูก → เอกสารน่าจะผิด` };
  const dd = d.toFixed(j.dp).replace(".", ""), pd = p.toFixed(j.dp).replace(".", "");
  if ((j.raw ?? "").includes("?") || looksLikeOcrSlip(dd, pd))
    return { status: "uncertain", note: `ต่าง ${diffTxt} — อาจเป็นการอ่านภาพพลาด (ต่าง 1 หลัก/อ่านไม่ครบ) ดูภาพ: ถ้าในภาพเป็น ${fmt(j.doc, j.dp)} จริง แสดงว่าเอกสารผิด` };
  const formed = j.rate ? RATE_FORMED : WELL_FORMED[j.dp];
  if (j.raw && formed?.test(j.raw.trim())) return { status: "mismatch", note: `ต่าง ${diffTxt}${j.what ? ` — ${j.what}` : ""}` };
  return { status: "uncertain", note: `ต่าง ${diffTxt} แต่ตัวเลขในภาพอ่านได้ไม่ชัด ("${j.raw ?? ""}") — ดูภาพ` };
}

const eqDp = (a: string | null, b: string | null, dp: number) => a !== null && b !== null && D(a).toFixed(dp) === D(b).toFixed(dp);
const r2 = (v: ReturnType<typeof D>) => round(v, 2); // ROUND_HALF_UP แบบเดียวกับโมดูลคำนวณ

// ---------------------------------------------------------------- ตรวจทุกส่วน

/**
 * ตรวจเอกสาร: PDF ที่มีข้อความ → ตรวจทุกหน้าแยกกัน (ทุกตัวเลขที่พิมพ์ในแต่ละหน้า)
 * ภาพ/PDF สแกน → ตรวจจากผลรวมของทุกรอบที่อ่าน
 */
export function verifyBill(doc: BillDocResult, prog: ProgramSide): CheckItem[] {
  const core: ProgramSide = prog.aggMeter ? { ...prog, meters: [prog.aggMeter] } : prog;
  if (!doc.pages?.length) return verifyCore(doc, core);
  const out: CheckItem[] = [];
  for (const pg of doc.pages) {
    const tag = `หน้า ${pg.pageNo}`;
    if (pg.image) {
      out.push({ id: `p${pg.pageNo}-image`, group: tag, label: "หน้านี้เป็นภาพ (ไม่มีข้อความในไฟล์)", doc: null, prog: null, dp: 0, status: "uncertain", note: "เช่น ภาพหน้าจอโปรแกรมอ่านมิเตอร์ — ระบบอ่านตัวเลขจากภาพในไฟล์ PDF ไม่ได้ ตรวจด้วยตา" });
      continue;
    }
    const d = pg.doc;
    if (d && (d.meters.length || d.calc.total || d.header.periodNo || d.compRows?.length)) {
      const pp: ProgramSide = pg.customer && core.header ? { ...core, header: { ...core.header, contractNo: core.customerContractNo || "-" } } : core;
      // ตรวจเฉพาะค่าที่พิมพ์ในหน้านั้น (ค่าที่หน้านั้นไม่มี ไม่นับ)
      for (const it of verifyCore({ ...d, exact: doc.exact }, pp))
        if (it.doc !== null) out.push({ ...it, id: `p${pg.pageNo}-${it.id}`, group: `${tag} · ${it.group}${pg.customer && it.id === "hdr-contractNo" ? " (สำหรับผู้รับบริการ)" : ""}` });
    }
    if (pg.extras) out.push(...verifyExtras(pg.extras, prog, tag, pg.pageNo));
  }
  return out;
}

// ---------------------------------------------------------------- หน้าอื่น ๆ (สถิติ / ตารางมิเตอร์ / รหัสมิเตอร์ / ภาพประกอบ)

const sumS = (vals: (string | null | undefined)[]) => (vals.some((v) => v == null) ? null : vals.reduce((a, v) => a.plus(v!), D(0)).toString());
const normNo = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

function verifyExtras(e: PageExtras, prog: ProgramSide, tag: string, n: number): CheckItem[] {
  const out: CheckItem[] = [];
  const cmp = (id: string, group: string, label: string, docV: string | null, progV: string | null, dp: number, extra = "") => {
    const base = { id: `p${n}-${id}`, group: `${tag} · ${group}`, label, doc: docV, prog: progV, dp };
    if (docV === null) return out.push({ ...base, status: "mismatch", note: `ในระบบมีค่านี้ แต่เอกสารเว้นว่าง${extra ? ` — ${extra}` : ""}` });
    if (progV === null) return out.push({ ...base, status: "uncertain", note: "ในระบบยังไม่มีค่านี้ (ข้อมูลยังไม่ครบ) — ตรวจไม่ได้" });
    if (D(docV).toFixed(dp) === D(progV).toFixed(dp)) return out.push({ ...base, status: "ok", note: extra });
    const diff = D(docV).minus(progV);
    out.push({ ...base, status: "mismatch", note: `ต่าง ${diff.isNegative() ? "" : "+"}${fmt(diff.toString(), dp)}${extra ? ` — ${extra}` : ""}` });
  };
  const dateItem = (id: string, group: string, label: string, docV: string | null, progV: string | null | undefined) => {
    if (!docV) return;
    out.push({
      id: `p${n}-${id}`, group: `${tag} · ${group}`, label, doc: docV, prog: progV ?? null, dp: 0,
      ...(progV ? (docV === progV ? { status: "ok" as const, note: "" } : { status: "mismatch" as const, note: "วันที่ไม่ตรงกับข้อมูลงวดในระบบ" }) : { status: "uncertain" as const, note: "ยังไม่ได้กรอกวันที่อ่านหน่วยในฟอร์ม" }),
    });
  };
  const RL: Record<Tk, string> = { on: "Rate A", off: "Rate B", hol: "Rate C" };
  const KEYS: Tk[] = ["on", "off", "hol"];
  const meterOf = (no: string) => prog.meters.find((m) => normNo(m.meterNo) === normNo(no)) ?? null;

  // ---- สถิติรายเดือน
  if ((e.stats || e.statTotal) && prog.monthStats) {
    const g = "สถิติรายเดือน";
    const ms = prog.monthStats;
    if (e.statYearBE && e.statYearBE !== ms.yearCE + 543)
      out.push({ id: `p${n}-stat-year`, group: `${tag} · ${g}`, label: "ปีของตาราง", doc: String(e.statYearBE), prog: String(ms.yearCE + 543), dp: 0, status: "mismatch", note: "ปีของตารางสถิติไม่ตรงกับปีของงวดนี้" });
    else {
      for (let m = 1; m <= 12; m++) {
        const d = e.stats?.find((r) => r.month === m);
        const p = ms.rows.find((r) => r.month === m);
        const ml = TH_MONTHS_FULL[m - 1];
        if (!d && !p?.has) continue;
        if (d && !p?.has) {
          out.push({ id: `p${n}-stat-${m}`, group: `${tag} · ${g}`, label: `${ml} · ทั้งแถว`, doc: d.amount, prog: null, dp: 2, status: "mismatch", note: "เอกสารมีข้อมูลเดือนนี้ แต่ในระบบไม่มี" });
          continue;
        }
        for (const k of KEYS) {
          cmp(`stat-${m}-kwh-${k}`, g, `${ml} · ${RL[k]} หน่วย`, d?.kwh[k] ?? null, p!.kwh?.[k] ?? null, 4);
          // คอลัมน์ "บาท": SPP พิมพ์อัตราหลังส่วนลด, TC พิมพ์ยอดเงิน → รับได้ทั้งสองแบบ
          const dv = d?.baht[k] ?? null;
          if (dv !== null && p!.rate && D(dv).toFixed(4) === D(p!.rate[k]).toFixed(4)) cmp(`stat-${m}-baht-${k}`, g, `${ml} · ${RL[k]} บาท`, dv, p!.rate[k], 4, "อัตราหลังหักส่วนลด (บาท/หน่วย)");
          else cmp(`stat-${m}-baht-${k}`, g, `${ml} · ${RL[k]} บาท`, dv, p!.lines?.[k] ?? null, 2);
        }
        cmp(`stat-${m}-total`, g, `${ml} · รวมหน่วย`, d?.total ?? null, p!.total, 4);
        cmp(`stat-${m}-amount`, g, `${ml} · ค่าจัดการ (บาท)`, d?.amount ?? null, p!.amount, 2);
      }
      if (e.statTotal) {
        const has = ms.rows.filter((r) => r.has);
        const t = e.statTotal;
        for (const k of KEYS) {
          cmp(`stat-sum-kwh-${k}`, g, `รวม · ${RL[k]} หน่วย`, t.kwh[k], sumS(has.map((r) => r.kwh?.[k])), 4);
          if (t.baht) cmp(`stat-sum-baht-${k}`, g, `รวม · ${RL[k]} บาท`, t.baht[k], sumS(has.map((r) => r.lines?.[k])), 2);
        }
        cmp("stat-sum-total", g, "รวม · รวมหน่วย", t.total, sumS(has.map((r) => r.total)), 4);
        cmp("stat-sum-amount", g, "รวม · ค่าจัดการ (บาท)", t.amount, sumS(has.map((r) => r.amount)), 2);
      }
    }
  }

  // ---- ย้อนหลัง 10 ปี
  if (e.years && prog.yearHist) {
    const g = "สถิติย้อนหลังรายปี";
    for (const p of prog.yearHist) {
      const d = e.years.find((y) => y.yearBE === p.yearBE);
      if (!d && !p.count) continue;
      if (d && !p.count) {
        out.push({ id: `p${n}-year-${p.yearBE}`, group: `${tag} · ${g}`, label: `ปี ${p.yearBE} · ทั้งแถว`, doc: d.kwh, prog: null, dp: 4, status: "mismatch", note: "เอกสารมีข้อมูลปีนี้ แต่ในระบบไม่มี" });
        continue;
      }
      cmp(`year-${p.yearBE}-max`, g, `ปี ${p.yearBE} · หน่วยสูงสุด`, d?.max ?? null, p.max, 4);
      cmp(`year-${p.yearBE}-min`, g, `ปี ${p.yearBE} · หน่วยต่ำสุด`, d?.min ?? null, p.min, 4);
      cmp(`year-${p.yearBE}-kwh`, g, `ปี ${p.yearBE} · รวมหน่วย`, d?.kwh ?? null, p.kwh, 4);
      cmp(`year-${p.yearBE}-amount`, g, `ปี ${p.yearBE} · รวมค่าจัดการ (บาท)`, d?.amount ?? null, p.amount, 2);
    }
    for (const d of e.years.filter((y) => !prog.yearHist!.some((p) => p.yearBE === y.yearBE)))
      out.push({ id: `p${n}-year-${d.yearBE}`, group: `${tag} · ${g}`, label: `ปี ${d.yearBE} · ทั้งแถว`, doc: d.kwh, prog: null, dp: 4, status: "mismatch", note: "เอกสารมีข้อมูลปีนี้ แต่ในระบบไม่มี" });
  }

  // ---- ตารางตามเครื่องวัด (TC)
  if (e.meterTable) {
    const g = "ตารางตามเครื่องวัด";
    for (const r of e.meterTable) {
      const pm = meterOf(r.meterNo);
      if (!pm) {
        out.push({ id: `p${n}-mt-${r.meterNo}`, group: `${tag} · ${g}`, label: `เครื่องวัด ${r.meterNo}`, doc: r.meterNo, prog: null, dp: 0, status: "mismatch", note: "ไม่มีเครื่องวัดหมายเลขนี้ในสถานที่" });
        continue;
      }
      for (const k of KEYS) {
        cmp(`mt-${r.meterNo}-l-${k}`, g, `${r.meterNo} · ${RL[k]} ครั้งล่าสุด`, r.latest[k], pm.latest[k], 4);
        cmp(`mt-${r.meterNo}-p-${k}`, g, `${r.meterNo} · ${RL[k]} ครั้งก่อน`, r.previous[k], pm.previous?.[k] ?? null, 4);
      }
      cmp(`mt-${r.meterNo}-total`, g, `${r.meterNo} · หน่วยไฟฟ้ารวม`, r.total, pm.kwh ? sumS([pm.kwh.on, pm.kwh.off, pm.kwh.hol]) : null, 4);
    }
    if (e.meterTableSum) {
      const s = e.meterTableSum;
      for (const k of KEYS) {
        cmp(`mt-sum-l-${k}`, g, `รวม · ${RL[k]} ครั้งล่าสุด`, s.latest[k], sumS(prog.meters.map((m) => m.latest[k])), 4);
        cmp(`mt-sum-p-${k}`, g, `รวม · ${RL[k]} ครั้งก่อน`, s.previous[k], sumS(prog.meters.map((m) => m.previous?.[k])), 4);
      }
      cmp("mt-sum-total", g, "รวม · หน่วยไฟฟ้ารวม", s.total, prog.siteKwh ? sumS([prog.siteKwh.on, prog.siteKwh.off, prog.siteKwh.hol]) : null, 4);
    }
  }

  // ---- รหัสมิเตอร์ 095/111/010/020/030 (TC)
  if (e.meterCodes) {
    const g = "ตารางรหัสมิเตอร์";
    const c = e.meterCodes;
    const pm = prog.meters.length === 1 ? prog.meters[0] : null;
    dateItem("code-095-prev", g, "095 วันที่ Reset ครั้งก่อน", c.prevDate, prog.rangeStart);
    dateItem("code-095-last", g, "095 วันที่ Reset ครั้งสุดท้าย", c.lastDate, prog.readDate);
    if (!pm) out.push({ id: `p${n}-code-meter`, group: `${tag} · ${g}`, label: "รหัส 111/010/020/030", doc: null, prog: null, dp: 0, status: "uncertain", note: "สถานที่มีหลายเครื่องวัด — ระบุไม่ได้ว่าตารางนี้เป็นของเครื่องใด ตรวจด้วยตา" });
    else {
      const code: [string, string, Tk | null][] = [["111", "kWh รวม", null], ["010", "Rate A", "on"], ["020", "Rate B", "off"], ["030", "Rate C", "hol"]];
      for (const [cd, label, k] of code) {
        const v = c.codes[cd];
        if (!v) continue;
        const prevP = k ? pm.previous?.[k] ?? null : pm.previous ? sumS([pm.previous.on, pm.previous.off, pm.previous.hol]) : null;
        const lastP = k ? pm.latest[k] : sumS([pm.latest.on, pm.latest.off, pm.latest.hol]);
        cmp(`code-${cd}-prev`, g, `${cd} ${label} ครั้งก่อน`, v.prev, prevP, 4);
        cmp(`code-${cd}-last`, g, `${cd} ${label} ครั้งสุดท้าย`, v.last, lastP, 4);
      }
    }
  }

  // ---- ภาพประกอบการอ่านหน่วย (SPP)
  if (e.photos) {
    const g = "ภาพประกอบการอ่านหน่วย";
    if (e.photoPeriod)
      out.push({ id: `p${n}-photo-month`, group: `${tag} · ${g}`, label: "ประจำเดือน", doc: e.photoPeriod, prog: prog.period, dp: 0, ...(e.photoPeriod === prog.period ? { status: "ok" as const, note: "" } : { status: "mismatch" as const, note: "เดือนในหน้าภาพประกอบไม่ตรงกับงวดนี้" }) });
    for (const ph of e.photos) {
      const pm = meterOf(ph.meterNo);
      if (!pm) {
        out.push({ id: `p${n}-ph-${ph.meterNo}`, group: `${tag} · ${g}`, label: `เครื่องวัด ${ph.meterNo || "?"}`, doc: ph.meterNo || null, prog: null, dp: 0, status: "mismatch", note: "ไม่มีเครื่องวัดหมายเลขนี้ในสถานที่" });
        continue;
      }
      dateItem(`ph-${ph.meterNo}-date`, g, `${ph.meterNo} · วันที่`, ph.date, prog.readDate);
      for (const k of KEYS) cmp(`ph-${ph.meterNo}-${k}`, g, `${ph.meterNo} · ${RL[k]}`, ph.latest[k], pm.latest[k], 4);
      const sum = sumS([pm.latest.on, pm.latest.off, pm.latest.hol]);
      const base = { id: `p${n}-ph-${ph.meterNo}-total`, group: `${tag} · ${g}`, label: `${ph.meterNo} · kWh Total`, doc: ph.total, prog: sum, dp: 4 };
      if (sum === null) out.push({ ...base, status: "uncertain", note: "เลขล่าสุดในฟอร์มยังไม่ครบ" });
      else {
        const diff = D(ph.total).minus(sum);
        if (diff.isZero()) out.push({ ...base, status: "ok", note: "" });
        else if (diff.abs().lt(0.1)) out.push({ ...base, status: "uncertain", note: `ทะเบียน kWh Total ของมิเตอร์ต่างจาก A+B+C ${fmt(diff.toString(), 4)} (มิเตอร์บันทึกทะเบียนรวมแยกต่างหาก ปัดเศษต่างกันได้) — ไม่ใช้คิดเงิน` });
        else out.push({ ...base, status: "mismatch", note: `ต่างจาก A+B+C ${fmt(diff.toString(), 4)}` });
      }
    }
  }
  return out;
}

function verifyCore(doc: BillDocResult, prog: ProgramSide): CheckItem[] {
  const out: CheckItem[] = [];
  const push = (it: Omit<CheckItem, "status" | "note">, j: JudgeIn) => out.push({ ...it, ...judge(j) });

  // 1) งวด / ช่วงเวลาอ่านหน่วย
  if (doc.readDate) {
    const docPeriod = periodOfReadDate(new Date(doc.readDate + "T00:00:00Z"));
    out.push({
      id: "period", group: "ข้อมูลงวด", label: "งวดของเอกสาร (จากช่วงเวลาอ่านหน่วย)", doc: docPeriod, prog: prog.period, dp: 0,
      status: docPeriod === prog.period ? "ok" : "mismatch",
      note: docPeriod === prog.period ? "" : `เอกสารเป็นงวด ${docPeriod} แต่กำลังกรอกงวด ${prog.period} — เลือกงวดให้ถูก หรือวางภาพเอกสารของงวดนี้`,
    });
  } else {
    out.push({ id: "period", group: "ข้อมูลงวด", label: "ช่วงเวลาอ่านหน่วย", doc: null, prog: prog.period, dp: 0, status: "unreadable", note: "อ่านช่วงวันที่จากภาพไม่ได้ — กรอกวันที่อ่านหน่วยเอง" });
  }
  if (doc.rangeStart && prog.rangeStart)
    out.push({
      id: "rangeStart", group: "ข้อมูลงวด", label: "วันเริ่มช่วงอ่านหน่วย", doc: doc.rangeStart, prog: prog.rangeStart, dp: 0,
      status: doc.rangeStart === prog.rangeStart ? "ok" : "mismatch",
      note: doc.rangeStart === prog.rangeStart ? "" : "วันเริ่มในเอกสารไม่ต่อจากวันอ่านงวดก่อนในระบบ",
    });

  // 1b) หัวตาราง (ช่องที่อ่านได้: เลขสัญญา, งวด, อายุสัญญา, ประเภทอัตรา, ส่วนแบ่ง, หมายเลขเครื่องวัด)
  if (prog.header) {
    const h = prog.header, dh = doc.header;
    const g0 = "หัวตาราง";
    const add = (id: string, label: string, docV: string | null, progV: string | null, formed: boolean, docShow = docV, progShow = progV) =>
      out.push({ id: `hdr-${id}`, group: g0, label, doc: docShow, prog: progShow, dp: 0, ...judgeText(docV, progV, formed, doc.exact, [docShow, progShow]) });
    add("contractNo", "เลขที่สัญญา", dh.contractNo ? alnum(dh.contractNo) : null, h.contractNo === "-" ? null : alnum(h.contractNo), !!dh.contractNo && /\(.*\).*\/\d{4}$/.test(dh.contractNo), dh.contractNo, h.contractNo);
    {
      // งวด n/N: ถ้าอ่าน N (จำนวนงวดทั้งหมด) ได้ตรง แต่ n ต่าง → งวดในเอกสารผิด (ไม่ใช่แค่อ่านภาพพลาด)
      const pv = h.periodNo.replace(/\s/g, "");
      const [dn, dN] = (dh.periodNo ?? "").split("/");
      const [pn, pN] = pv.split("/");
      if (dh.periodNo && dN === pN && dn !== pn)
        out.push({ id: "hdr-periodNo", group: g0, label: "งวดการจ่ายเงินที่", doc: dh.periodNo, prog: pv, dp: 0, status: "mismatch", note: `เอกสารเป็นงวด ${dh.periodNo} แต่ระบบคำนวณได้ ${pv} — ถ้างวดนี้ต้องเป็นค่าในเอกสาร ให้กด "แก้ไข" ที่หัวตาราง` });
      else add("periodNo", "งวดการจ่ายเงินที่", dh.periodNo, pv, true);
    }
    const months = /\(\s*(\d+)/.exec(h.contractLife)?.[1] ?? null;
    if (dh.contractYears) add("contractYears", "อายุสัญญา (ปี)", dh.contractYears, /^(\d+)/.exec(h.contractLife)?.[1] ?? null, true);
    if (dh.contractMonths || !dh.contractYears) add("contractLife", "อายุสัญญา (เดือน)", dh.contractMonths, months, true);
    // ข้อความไทย (มีเฉพาะเมื่ออ่านจาก PDF) — ตัด "พ.ศ." และช่องว่างก่อนเทียบ
    const th = (v: string | null | undefined) => (v ? v.replace(/ำ/g, "า").replace(/พ\.\s*ศ\.?/g, "").replace(/\s+/g, "") : null);
    if (dh.serviceStart !== undefined && dh.serviceStart !== null) add("serviceStart", "วันที่เริ่มให้บริการ", th(dh.serviceStart), th(h.serviceStart), true, dh.serviceStart, h.serviceStart);
    if (dh.feeMonth) add("feeMonth", "ค่าจัดการพลังงานเดือน", th(dh.feeMonth), th(h.feeMonth), true, dh.feeMonth, h.feeMonth);
    if (dh.readDateText) add("readDate", "วันที่อ่านหน่วย", th(dh.readDateText), th(h.readDate), true, dh.readDateText, h.readDate);
    add("tariff", "ประเภทอัตรา", dh.tariff ? normDigits(dh.tariff) : null, h.tariffType === "-" ? null : normDigits(h.tariffType), !!dh.tariff && /^\d\.\d\.\d$/.test(dh.tariff.trim()), dh.tariff, h.tariffType);
    const pct = [...h.shareRatio.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => D(m[1]).toFixed(2));
    const dp = (v: string | null) => (v ? D(v).toFixed(2) : null);
    add("peaPct", "อัตราส่วนแบ่ง: การไฟฟ้าส่วนภูมิภาค (%)", dp(dh.peaPct), pct[0] ?? null, true);
    add("coPct", "อัตราส่วนแบ่ง: บริษัท (%)", dp(dh.coPct), pct[1] ?? null, true);
    // หมายเลขเครื่องวัด: เทียบเป็นชุด (เอกสารอาจเรียงต่างจากระบบ)
    const sys = h.meterNos.split(/[\s,]+/).filter((x) => /^[A-Za-z0-9-]{4,}$/.test(x));
    const got = dh.meterNos;
    let st: CheckStatus = "ok";
    const notes: string[] = [];
    if (!got.length) st = "unreadable";
    else {
      for (const no of sys)
        if (!got.includes(no)) {
          const near = got.find((g) => looksLikeOcrSlip(g, no));
          if (near) { notes.push(`${no} (ภาพอ่านได้ ${near})`); if (st === "ok") st = "uncertain"; }
          else { notes.push(`ไม่พบ ${no} ในภาพ`); if (st === "ok") st = "uncertain"; }
        }
      // เลขที่ไม่ใกล้เครื่องไหนเลย และเอกสารมีจำนวนเครื่องมากกว่าระบบ → เอกสารมีเครื่องเกิน
      const extra = got.filter((g) => !sys.includes(g) && !sys.some((no) => looksLikeOcrSlip(g, no)));
      for (const g of extra) notes.push(`เอกสารมี ${g} ที่ไม่มีในระบบ`);
      if (extra.length) st = got.length > sys.length ? "mismatch" : st === "ok" ? "uncertain" : st;
    }
    out.push({
      id: "hdr-meterNos", group: g0, label: "หมายเลขเครื่องวัด", doc: got.join(", ") || null, prog: h.meterNos, dp: 0, status: st,
      note: st === "unreadable" ? "อ่านรายการหมายเลขเครื่องวัดจากภาพไม่ได้" : notes.length ? notes.join(" · ") + (st === "uncertain" ? " — ดูภาพ" : "") : "ครบทุกเครื่อง (ลำดับในเอกสารอาจต่างจากระบบ)",
    });
  }

  // 2) รายเครื่องวัด
  const shakyTou: T3<boolean> = { on: false, off: false, hol: false };
  const weak = (s: LatestState | undefined) => s === "uncertain" || s === "unreadable";
  for (const pm of prog.meters) for (const t of TOUS) if (weak(pm.latestState[t]) || weak(pm.previousState?.[t]) || !pm.latest[t]) shakyTou[t] = true;
  const anyShaky = TOUS.some((t) => shakyTou[t]);

  for (const pm of prog.meters) {
    const g = `เครื่องวัด ${pm.meterNo}${pm.name ? ` ${pm.name}` : ""}`;
    const dm = doc.meters.find((m) => m.meterNo === pm.meterNo);
    if (!dm) {
      out.push({ id: `${pm.meterNo}-missing`, group: g, label: "ข้อมูลเครื่องวัดนี้ในเอกสาร", doc: null, prog: null, dp: 4, status: "unreadable", note: "ไม่พบเครื่องวัดนี้ในภาพ — กรอกเลขล่าสุดเอง" });
      continue;
    }
    const meterShaky = TOUS.some((t) => weak(pm.latestState[t]) || weak(pm.previousState?.[t]) || !pm.latest[t]);
    TOUS.forEach((t, i) => {
      const r = dm.rows[i];
      const prev = pm.previous?.[t] ?? null;
      if (pm.firstReading) {
        // งวดแรก: ไม่มีงวดก่อนในระบบ → ใช้เลขครั้งก่อนจากเอกสาร (บอกแค่ว่าอ่านชัดไหม)
        const ps = pm.previousState?.[t] ?? "manual";
        out.push({
          id: `${pm.meterNo}-${t}-prev`, group: g, label: `${TOU_LBL[t]} · ครั้งก่อน (งวดแรก: จากเอกสาร)`, doc: r?.docPrevious ?? null, prog: prev, dp: 4,
          status: !prev ? "unreadable" : ps === "manual" || ps === "ok" ? "ok" : ps,
          note: !prev
            ? "ยังไม่มีเลขครั้งก่อน — กรอกตามเอกสาร"
            : ps === "manual"
              ? r?.docPrevious && !eqDp(r.docPrevious, prev, 4) ? `ใช้ค่าที่กรอกเอง (ภาพอ่านได้ ${fmt(r.docPrevious, 4)})` : "งวดแรก: ใช้ค่าที่กรอก/ตรวจแล้ว เป็นค่าเริ่มต้นมิเตอร์"
              : ps === "ok"
                ? "งวดแรก: อ่านจากเอกสารได้ชัด (ล่าสุด − ครั้งก่อน = หน่วย) ใช้เป็นค่าเริ่มต้นมิเตอร์"
                : "งวดแรก: อ่านเลขครั้งก่อนจากภาพไม่ชัด — ดูภาพแล้วแก้ในช่องครั้งก่อน",
        });
      } else {
        // งวดถัดไป: ครั้งก่อนดึงจากเลขอ่านงวดก่อนในระบบอัตโนมัติ → เทียบกับเอกสาร
        push(
          { id: `${pm.meterNo}-${t}-prev`, group: g, label: `${TOU_LBL[t]} · ครั้งก่อน (ดึงจาก${pm.previousFrom ? `งวด ${pm.previousFrom}` : "ระบบ"})`, doc: r?.docPrevious ?? null, prog: prev, dp: 4 },
          { raw: r?.rawPrevious, doc: r?.docPrevious ?? null, prog: prev, dp: 4, confirmed: r?.docSelfConsistent, what: "เอกสารใช้เลขครั้งก่อนไม่ตรงกับเลขอ่านงวดก่อนในระบบ" },
        );
      }
      // ล่าสุด: ข้อมูลตั้งต้นที่โปรแกรมใช้คำนวณ
      const st = pm.latestState[t];
      const latest = pm.latest[t];
      out.push({
        id: `${pm.meterNo}-${t}-latest`, group: g, label: `${TOU_LBL[t]} · ล่าสุด (ใช้คำนวณ)`, doc: r?.docLatest ?? null, prog: latest, dp: 4,
        status: !latest ? "unreadable" : st === "manual" || st === "ok" ? "ok" : st,
        note: !latest
          ? "ยังไม่มีเลขล่าสุด — กรอกเอง"
          : st === "manual"
            ? r?.docLatest && !eqDp(r.docLatest, latest, 4) ? `ใช้ค่าที่กรอกเอง (ภาพอ่านได้ ${fmt(r.docLatest, 4)})` : "ใช้ค่าที่กรอก/ตรวจเองแล้ว"
            : st === "ok"
              ? "อ่านได้ชัด ยืนยันด้วยตัวเลขอื่นในเอกสารแล้ว"
              : `${r?.note ?? ""} — ดูภาพแล้วแก้ในช่องเลขล่าสุด`,
      });
      // หน่วย: เอกสาร vs ล่าสุด − ครั้งก่อน
      const used = pm.kwh?.[t] ?? null;
      let anomaly: string | undefined;
      const last = pm.lastKwh?.[t];
      if (used && last && !D(last).isZero()) {
        const ratio = D(used).div(last);
        if (ratio.lt(0.5) || ratio.gt(1.5)) anomaly = `หน่วย ${fmt(used, 2)} เทียบงวดก่อน ${fmt(last, 2)} (${ratio.times(100).toFixed(0)}%)`;
      }
      out.push({
        id: `${pm.meterNo}-${t}-kwh`, group: g, label: `${TOU_LBL[t]} · หน่วย (ล่าสุด − ครั้งก่อน)`, doc: r?.docKwh ?? null, prog: used, dp: 4, anomaly,
        ...judge({ raw: r?.rawKwh, doc: r?.docKwh ?? null, prog: used, dp: 4, confirmed: r?.docSelfConsistent, shaky: weak(st) || weak(pm.previousState?.[t]) }),
      });
    });
    // แถวรวมของเครื่องวัด
    const tot = dm.total;
    const sum = (f: (t: Tk) => string | null | undefined) => (TOUS.every((t) => f(t)) ? TOUS.reduce((a, t) => a.plus(f(t)!), D(0)).toFixed(4) : null);
    const sL = sum((t) => pm.latest[t]), sP = sum((t) => pm.previous?.[t]), sK = sum((t) => pm.kwh?.[t]);
    push(
      { id: `${pm.meterNo}-tot-latest`, group: g, label: "รวม · ล่าสุด", doc: tot?.latest ?? null, prog: sL, dp: 4 },
      { raw: tot?.rawLatest, doc: tot?.latest ?? null, prog: sL, dp: 4, confirmed: tot?.selfConsistent, shaky: meterShaky },
    );
    push(
      { id: `${pm.meterNo}-tot-prev`, group: g, label: "รวม · ครั้งก่อน", doc: tot?.previous ?? null, prog: sP, dp: 4 },
      { raw: tot?.rawPrevious, doc: tot?.previous ?? null, prog: sP, dp: 4, confirmed: tot?.selfConsistent, shaky: pm.firstReading && TOUS.some((t) => weak(pm.previousState?.[t])) },
    );
    push(
      { id: `${pm.meterNo}-tot-kwh`, group: g, label: "รวม · หน่วย", doc: tot?.kwh ?? null, prog: sK, dp: 4 },
      { raw: tot?.rawKwh, doc: tot?.kwh ?? null, prog: sK, dp: 4, confirmed: tot?.selfConsistent, shaky: meterShaky },
    );
  }
  const extra = doc.meters.filter((m) => !prog.meters.some((p) => p.meterNo === m.meterNo));
  for (const m of extra)
    out.push({ id: `${m.meterNo}-extra`, group: "เครื่องวัด", label: `เครื่องวัด ${m.headerRead ?? m.meterNo} ในเอกสาร`, doc: m.headerRead, prog: null, dp: 0, status: "mismatch", note: "เอกสารมีเครื่องวัดที่ไม่มีในระบบ" });

  // 3) ตารางคำนวณค่าจัดการพลังงาน (รวมทุกเครื่อง)
  const c = doc.calc;
  const g3 = "ตารางคำนวณค่าจัดการพลังงาน";
  for (const t of TOUS) {
    // ค่าจัดการ = ROUND(หน่วย × เรทหลังส่วนลด, 2) ในเอกสารเอง → ยืนยันว่าอ่าน หน่วย/เรท/เงิน ถูก
    const lineOk = c.kwh[t] !== null && c.paidRate[t] !== null && c.amount[t] !== null && r2(D(c.kwh[t]!).times(c.paidRate[t]!)).eq(c.amount[t]!);
    push(
      { id: `calc-${t}-kwh`, group: g3, label: `${TOU_LBL[t]} · หน่วยรวม`, doc: c.kwh[t], prog: prog.siteKwh?.[t] ?? null, dp: 4 },
      { raw: c.raw.kwh[t], doc: c.kwh[t], prog: prog.siteKwh?.[t] ?? null, dp: 4, confirmed: lineOk, shaky: shakyTou[t] },
    );
    push(
      { id: `calc-${t}-base`, group: g3, label: `${TOU_LBL[t]} · เรทค่าไฟฐาน`, doc: c.baseRate[t], prog: prog.baseRate?.[t] ?? null, dp: 4 },
      { raw: c.raw.baseRate[t], doc: c.baseRate[t], prog: prog.baseRate?.[t] ?? null, dp: 4, rate: true, what: "เรทฐานในเอกสารไม่ตรงกับที่ตั้งไว้ในโครงการ" },
    );
    push(
      { id: `calc-${t}-paid`, group: g3, label: `${TOU_LBL[t]} · เรทหลังส่วนลด`, doc: c.paidRate[t], prog: prog.paidRate?.[t] ?? null, dp: 4 },
      { raw: c.raw.paidRate[t], doc: c.paidRate[t], prog: prog.paidRate?.[t] ?? null, dp: 4, rate: true, confirmed: lineOk, what: "เรทหลังส่วนลดในเอกสารไม่ตรงกับสัญญา" },
    );
    push(
      { id: `calc-${t}-amount`, group: g3, label: `${TOU_LBL[t]} · ค่าจัดการ (บาท)`, doc: c.amount[t], prog: prog.amountLines?.[t] ?? null, dp: 2 },
      { raw: c.raw.amount[t], doc: c.amount[t], prog: prog.amountLines?.[t] ?? null, dp: 2, confirmed: lineOk, shaky: shakyTou[t] },
    );
  }
  // 4) ยอดรวมและส่วนแบ่ง
  const g4 = "ยอดรวมและส่วนแบ่ง";
  const totalOk = c.total !== null && TOUS.every((t) => c.amount[t] !== null) && TOUS.reduce((a, t) => a.plus(c.amount[t]!), D(0)).eq(c.total);
  push(
    { id: "total", group: g4, label: "ค่าจัดการพลังงานรวม (บาท)", doc: c.total, prog: prog.amount, dp: 2 },
    { raw: c.raw.total, doc: c.total, prog: prog.amount, dp: 2, confirmed: totalOk, shaky: anyShaky },
  );
  const sh = prog.share;
  const peaOk = !!sh && c.total !== null && c.pea !== null && r2(D(c.total).times(sh.pea).div(100)).eq(c.pea);
  push(
    { id: "pea", group: g4, label: `ส่วนของ กฟภ.${sh ? ` (${sh.pea}%)` : ""}`, doc: c.pea, prog: prog.pea, dp: 2 },
    { raw: c.raw.pea, doc: c.pea, prog: prog.pea, dp: 2, confirmed: peaOk, shaky: anyShaky },
  );
  const coOk =
    !!sh && c.total !== null && c.company !== null &&
    c.pea !== null && D(c.total).minus(c.pea).eq(c.company);
  push(
    { id: "company", group: g4, label: `ส่วนของบริษัท${sh ? ` (${sh.company}%)` : ""}`, doc: c.company, prog: prog.company, dp: 2 },
    { raw: c.raw.company, doc: c.company, prog: prog.company, dp: 2, confirmed: coOk, shaky: anyShaky },
  );

  // ---- ตารางเปรียบเทียบค่าพลังงานจริงกับประมาณการ (หน้าสุดท้าย) — ทุกเดือนที่เอกสารพิมพ์มา
  if (doc.compRows?.length && prog.yearRows) {
    const g7 = "ตารางเปรียบเทียบ (หน้าสุดท้าย)";
    type CK = "fKwh" | "fBaht" | "kwh" | "base" | "amount" | "dKwh" | "dBaht" | "pct";
    const cols: [CK, string, number][] = [
      ["fKwh", "ประมาณการ หน่วย", 4],
      ["fBaht", "ประมาณการ บาท", 2],
      ["kwh", "ผลิตได้จริง หน่วย", 4],
      ["base", "ผลิตได้จริง บาท/เดือน", 2],
      ["amount", "ภายหลังหักส่วนลด", 2],
      ["dKwh", "ส่วนต่าง หน่วย", 4],
      ["dBaht", "ส่วนต่าง บาท", 2],
      ["pct", "อัตราส่วนต่าง %", 2],
    ];
    for (const d of [...doc.compRows].sort((a, b) => a.index - b.index)) {
      // แบบ TC: เดือนที่ 1–12 ในปีสัญญา → จับคู่ตามลำดับในปี
      const p = d.rel ? prog.yearRows[d.index - 1] : prog.yearRows.find((x) => x.index === d.index);
      for (const [k, label, dp] of cols) {
        const pv = p ? p[k] : null;
        const item = { id: `comp-${d.index}-${k}`, group: g7, label: `${p?.label ?? `งวดที่ ${d.index}`} · ${label}`, doc: d[k], prog: pv, dp };
        if (!p) out.push({ ...item, status: "mismatch", note: "เอกสารมีแถวนี้ แต่ในระบบยังไม่มีข้อมูลงวดนี้" });
        else if (pv === null) out.push({ ...item, status: "uncertain", note: "ในระบบยังไม่มีข้อมูลงวดนี้ หรือข้อมูลยังไม่ครบ — ตรวจค่านี้ไม่ได้" });
        else if (D(d[k]).toFixed(dp) === D(pv).toFixed(dp)) out.push({ ...item, status: "ok", note: "" });
        else {
          const diff = D(d[k]).minus(pv);
          out.push({ ...item, status: "mismatch", note: `ต่าง ${diff.isNegative() ? "" : "+"}${fmt(diff.toString(), dp)}${k === "base" || k === "dBaht" ? " — ระบบคิดเงินทีละอัตรา ปัด 2 ตำแหน่งก่อนรวม" : ""}` });
        }
      }
    }
  }
  return out;
}

export function countChecks(items: CheckItem[]) {
  const n = { ok: 0, mismatch: 0, uncertain: 0, unreadable: 0, anomaly: 0 };
  for (const it of items) {
    n[it.status]++;
    if (it.anomaly) n.anomaly++;
  }
  return n;
}

/** แปลงค่าแสดงผล (ใช้ใน UI) */
export const showValue = (v: string | null, dp: number) => (v === null ? "-" : dp === 0 ? v : fmt(v, dp));
// export ไว้ให้ test ใช้
export { normDigits };
