/**
 * จุดเข้าของชุด OCR ฝั่งเบราว์เซอร์ (รวมเป็นไฟล์เดียวด้วย tools/build-ocr.mjs → window.BillOCR)
 * ใช้ตรรกะเดียวกับระบบเดิม (src/lib/ocr/*) ส่วน UI อยู่ใน assets/static/readings.js
 * ห้ามแก้ผลลัพธ์ที่ build แล้วด้วยมือ — แก้ไฟล์นี้หรือ src/lib/ocr แล้วรัน: (ใน legacy-nextjs ต้อง npm install ก่อน) node tools/build-ocr.mjs
 */
import { fixThai, parseBillDocument, type BillDocResult, type MeterRef, type RowStatus, type Tk } from "../../legacy-nextjs/src/lib/ocr/billDocument";
import { hasExtras, parsePageExtras, type DocPage } from "../../legacy-nextjs/src/lib/ocr/extraPages";
import { mergeResults } from "../../legacy-nextjs/src/lib/ocr/mergeResults";
import { checkDocPeriod, type WrongPeriod } from "../../legacy-nextjs/src/lib/ocr/docPeriod";
import { loadImage, removeGridAndScale } from "../../legacy-nextjs/src/lib/ocr/preprocess";
import { isPdf, readPdfPages } from "../../legacy-nextjs/src/lib/ocr/pdfPages";
import { countChecks, showValue, verifyBill, type CheckItem, type ProgramSide } from "../../legacy-nextjs/src/lib/ocr/verifyBill";
import { D } from "../../legacy-nextjs/src/lib/calc/decimal";

const TOU: Tk[] = ["on", "off", "hol"];
const AGG_NO = "รวม";

/** เครื่องวัดที่ใช้จับคู่กับตารางในเอกสาร: ปกติคือทุกเครื่อง; โหมดยอดรวม = เครื่องวัดเสมือนเครื่องเดียว (ครั้งก่อน/หน่วยงวดก่อน = ผลรวมทุกเครื่อง) */
function effMeters(cfg: ReadCfg): MeterCfg[] {
  if (!cfg.aggregate || !cfg.meters.length) return cfg.meters;
  const sum = (f: (m: MeterCfg) => Record<Tk, string> | null | undefined): Record<Tk, string> | null => {
    if (cfg.meters.some((m) => !f(m))) return null;
    const o = {} as Record<Tk, string>;
    for (const t of TOU) o[t] = cfg.meters.reduce((a, m) => a.plus(f(m)![t] || "0"), D(0)).toFixed(4);
    return o;
  };
  const first = cfg.meters.every((m) => m.firstReading);
  return [{ meterId: "*", meterNo: AGG_NO, name: `รวม ${cfg.meters.length} เครื่อง`, firstReading: first, previous: first ? null : sum((m) => m.previous), lastKwh: sum((m) => m.lastKwh) }];
}

export interface MeterCfg extends MeterRef {
  meterId: string;
  name: string;
  firstReading: boolean;
}
export interface ReadCfg {
  meters: MeterCfg[];
  /** หน้าแรกของเอกสารเป็นยอดรวมหลายเครื่องวัด (ไม่แสดงรายเครื่อง) → อ่านเป็นเครื่องวัดเสมือน "รวม" */
  aggregate?: boolean;
  period: string;
  periodNo: string;
  /** ที่อยู่โฟลเดอร์ไฟล์ OCR เช่น /static/ocr */
  base: string;
}
export interface ReadOutcome {
  res: BillDocResult;
  source: string;
  wrong: WrongPeriod | null;
}
export interface ApplyPayload {
  latest: Record<string, Partial<Record<Tk, string>>>;
  init: Record<string, Partial<Record<Tk, string>>>;
  flags: Record<string, RowStatus>;
  readDate: string | null;
  companyKwh: string | null;
  companyAmount: string | null;
  docNo: string | null;
  issueDate: string | null;
  doc: BillDocResult;
}

/** แปลงผลอ่านเอกสาร → ค่าที่จะเติมลงฟอร์ม */
function toApply(res: BillDocResult, meters: MeterCfg[]): ApplyPayload {
  const latest: ApplyPayload["latest"] = {};
  const init: ApplyPayload["init"] = {};
  const flags: ApplyPayload["flags"] = {};
  for (const m of res.meters) {
    const ref = meters.find((x) => x.meterNo === m.meterNo);
    if (!ref) continue;
    latest[ref.meterId] = {};
    if (ref.firstReading) init[ref.meterId] = {};
    for (const r of m.rows) {
      if (r.latest) latest[ref.meterId][r.tou] = r.latest;
      flags[`${ref.meterId}_${r.tou}`] = r.status;
      if (ref.firstReading) {
        if (r.docPrevious) init[ref.meterId][r.tou] = r.docPrevious;
        flags[`${ref.meterId}_${r.tou}_init`] = r.docSelfConsistent ? "ok" : r.docPrevious ? "uncertain" : "unreadable";
      }
    }
  }
  const kw = TOU.every((t) => res.calc.kwh[t]) ? TOU.reduce((a, t) => a.plus(res.calc.kwh[t]!), D(0)).toFixed(4) : null;
  return {
    latest,
    init,
    flags,
    readDate: res.readDate,
    companyKwh: kw,
    companyAmount: res.calc.totalCheck === "ok" ? res.calc.total : null,
    docNo: res.header.docNo ?? null,
    issueDate: res.header.issueDate ?? null,
    doc: res,
  };
}

type Progress = (msg: string, frac: number) => void;

/** OCR ภาพหนึ่งภาพ หลายรอบ (ตั้งค่าภาพต่างกัน) */
async function ocrImage(file: Blob, cfg: ReadCfg, onProgress: Progress, label = ""): Promise<BillDocResult[]> {
  const img = await loadImage(file);
  const { createWorker, PSM } = await import("tesseract.js");
  const origin = location.origin;
  let cur = "";
  const worker = await createWorker("eng", 1, {
    workerPath: `${origin}${cfg.base}/worker.min.js`,
    corePath: `${origin}${cfg.base}/core`,
    langPath: `${origin}${cfg.base}/lang`,
    gzip: true,
    logger: (m: { status: string; progress: number }) => m.status === "recognizing text" && onProgress(cur, m.progress),
  });
  const refs = () => effMeters(cfg).map((m) => (m.firstReading ? { ...m, previous: null, lastKwh: null } : m));
  const passes: [string, number, string][] = [
    ["รอบที่ 1", img.width < 1400 ? 2 : 1, PSM.SINGLE_BLOCK],
    ["รอบที่ 2", img.width < 1400 ? 2 : 1, PSM.SINGLE_COLUMN],
    ["รอบที่ 3", img.width < 1400 ? 3 : 1.5, PSM.SINGLE_BLOCK],
  ];
  const results: BillDocResult[] = [];
  try {
    for (const [pass, scale, psm] of passes) {
      cur = `กำลังอ่านตัวเลข${label} (${pass})...`;
      onProgress(cur, 0);
      await worker.setParameters({ tessedit_pageseg_mode: psm as never, preserve_interword_spaces: "1" });
      const { data } = await worker.recognize(removeGridAndScale(img, scale));
      results.push(parseBillDocument(data.text, refs()));
      const merged = mergeResults(results);
      if (merged.meters.length === effMeters(cfg).length && merged.meters.every((m) => m.rows.every((r) => r.status === "ok"))) break;
    }
  } finally {
    await worker.terminate();
  }
  return results;
}

/** อ่านไฟล์ PDF/ภาพของบริษัท → ผลอ่านเอกสารรวมทุกหน้า (ไม่ส่งไฟล์ออกนอกเครื่อง) */
async function readFile(file: File, cfg: ReadCfg, onProgress: Progress): Promise<ReadOutcome> {
  const refs = () => effMeters(cfg).map((m) => (m.firstReading ? { ...m, previous: null, lastKwh: null } : m));
  onProgress(isPdf(file) ? "กำลังเปิดไฟล์ PDF..." : "กำลังเตรียมภาพ...", 0);
  let results: BillDocResult[] = [];
  let docPages: DocPage[] | null = null;
  let source = "ภาพ";
  if (isPdf(file)) {
    // ตำแหน่ง pdf.worker ถูกแทนที่ตอน build (ดู tools/build-ocr.mjs) ให้ชี้ /static/ocr/pdf.worker.min.mjs
    const pages = await readPdfPages(file, (d, t) => onProgress(`กำลังอ่าน PDF หน้า ${d}/${t}...`, d / t));
    const textPages = pages.filter((p) => p.text);
    docPages = [];
    for (const p of pages) {
      if (!p.text) {
        docPages.push({ pageNo: p.pageNo, image: true });
        continue;
      }
      const r = { ...parseBillDocument(p.text, refs()), exact: true };
      const extras = parsePageExtras(p.text);
      const content = !!(r.meters.length || r.calc.total || r.header.periodNo || r.compRows?.length);
      if (content) results.push(r);
      if (!content && !hasExtras(extras)) docPages.push({ pageNo: p.pageNo, image: true });
      else docPages.push({ pageNo: p.pageNo, doc: r, extras: hasExtras(extras) ? extras : undefined, customer: /หรับผู้รับบริการ/.test(fixThai(p.text)) });
    }
    if (!results.some((r) => r.meters.length)) {
      docPages = null;
      for (const p of pages.filter((x) => x.image)) results.push(...(await ocrImage(p.image!, cfg, onProgress, ` หน้า ${p.pageNo}`)));
    }
    source = textPages.length
      ? `PDF ${pages.length} หน้า (อ่านข้อความในไฟล์${pages.length > textPages.length ? ` + OCR ${pages.length - textPages.length} หน้าสแกน` : ""})`
      : `PDF สแกน ${pages.length} หน้า (OCR)`;
  } else {
    results = await ocrImage(file, cfg, onProgress);
  }
  if (!results.length) throw new Error("ไม่พบข้อมูลบิลในไฟล์");
  const res = mergeResults(results);
  if (docPages) res.pages = docPages;
  if (!res.meters.length) throw new Error('ไม่พบตารางเลขอ่านมิเตอร์ในไฟล์ — ใช้หน้าที่มีตาราง "รายละเอียดการจัดการพลังงานไฟฟ้าภาพรวม"');
  return { res, source, wrong: checkDocPeriod(res, cfg.period, cfg.periodNo) };
}

function verify(doc: BillDocResult, prog: ProgramSide): CheckItem[] {
  return verifyBill(doc, prog);
}

/** อ่านตัวเลขในภาพตารางประเมิน (ภาพที่ครอปแล้ว) → ข้อความหลายรอบ (ภาพต้นฉบับ / ขาวดำ / ขยาย) ให้ฝั่งหน้าเว็บเลือกผลที่ได้แถวมากสุด */
async function readDigitTexts(
  file: Blob,
  cfg: { base: string },
  onProgress: (label: string, p: number) => void,
  enough: (text: string) => boolean,
): Promise<string[]> {
  const img = await loadImage(file);
  const { createWorker, PSM } = await import("tesseract.js");
  const origin = location.origin;
  let cur = "";
  const worker = await createWorker("eng", 1, {
    workerPath: `${origin}${cfg.base}/worker.min.js`,
    corePath: `${origin}${cfg.base}/core`,
    langPath: `${origin}${cfg.base}/lang`,
    gzip: true,
    logger: (m: { status: string; progress: number }) => m.status === "recognizing text" && onProgress(cur, m.progress),
  });
  const toCanvas = (scale: number, bw: boolean): HTMLCanvasElement => {
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const x = c.getContext("2d")!;
    x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, 0, c.width, c.height);
    if (bw) {
      const d = x.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) {
        const v = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2] < 170 ? 0 : 255;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      }
      x.putImageData(d, 0, 0);
    }
    return c;
  };
  const small = img.width < 1000;
  const variants: [string, () => Blob | HTMLCanvasElement][] = [
    ["ภาพต้นฉบับ", () => (small ? toCanvas(2, false) : file)],
    ["ภาพขาวดำ", () => toCanvas(small ? 2 : 1, true)],
    ["ภาพขยาย 1.5 เท่า", () => toCanvas(1.5, false)],
    ["ภาพขาวดำขยาย 2 เท่า", () => toCanvas(2, true)],
  ];
  const out: string[] = [];
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, tessedit_char_whitelist: "0123456789,. ", preserve_interword_spaces: "1" });
    for (const [label, make] of variants) {
      cur = `กำลังอ่านตัวเลข (${label})...`;
      onProgress(cur, 0);
      const { data } = await worker.recognize(make());
      out.push(data.text);
      if (enough(data.text)) break;
    }
  } finally {
    await worker.terminate();
  }
  return out;
}

const api = { readFile, toApply, verify, countChecks, showValue, isPdf, readDigitTexts };
(window as unknown as { BillOCR: typeof api }).BillOCR = api;
export type BillOCRApi = typeof api;
