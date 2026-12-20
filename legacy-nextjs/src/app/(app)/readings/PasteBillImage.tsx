"use client";

import { useState } from "react";
import { fixThai, parseBillDocument, type BillDocResult, type MeterRef, type RowStatus, type Tk } from "@/lib/ocr/billDocument";
import { hasExtras, parsePageExtras, type DocPage } from "@/lib/ocr/extraPages";
import { mergeResults } from "@/lib/ocr/mergeResults";
import { checkDocPeriod, type WrongPeriod } from "@/lib/ocr/docPeriod";

const TOU: Tk[] = ["on", "off", "hol"];
import { loadImage, removeGridAndScale } from "@/lib/ocr/preprocess";
import { D } from "@/lib/calc/decimal";
import { isPdf, readPdfPages } from "@/lib/ocr/pdfPages";

/** ผลการเติมฟอร์ม: เติมช่องว่างกี่ช่อง และช่องที่ต่างจากเอกสารแต่ไม่ได้แก้ให้ */
export interface ApplySummary {
  filled: number;
  kept: string[];
}

export interface ApplyPayload {
  latest: Record<string, Partial<Record<Tk, string>>>; // meterId → ค่า
  /** งวดแรกของมิเตอร์: เลขครั้งก่อนตามเอกสาร (meterId → ค่า) */
  init: Record<string, Partial<Record<Tk, string>>>;
  flags: Record<string, RowStatus>; // `${meterId}_${tou}` → สถานะ
  readDate: string | null;
  companyKwh: string | null;
  companyAmount: string | null;
  /** เลขที่เอกสารบริษัท (อ่านได้จาก PDF) */
  docNo: string | null;
  /** วันที่ออกเอกสาร YYYY-MM-DD (อ่านได้จาก PDF) */
  issueDate: string | null;
  /** ผลอ่านเอกสารทั้งหน้า (ใช้ตรวจเทียบกับที่โปรแกรมคำนวณ) */
  doc: BillDocResult;
}


export function PasteBillImage({
  meters,
  onApply,
  disabled,
  period,
  periodNo,
}: {
  meters: (MeterRef & { meterId: string; name: string; firstReading: boolean })[];
  onApply: (p: ApplyPayload) => ApplySummary;
  disabled?: boolean;
  /** งวดที่กำลังตรวจ (YYYY-MM) และเลขงวด n/N — ใช้กันวางเอกสารผิดเดือน */
  period: string;
  periodNo: string;
}) {
  const [state, setState] = useState<{ status: "idle" | "busy" | "done" | "error" | "wrong"; msg?: string; progress?: number; res?: BillDocResult; sum?: ApplySummary; wrong?: WrongPeriod }>({ status: "idle" });
  function apply(res: BillDocResult): ApplySummary {
    const latest: ApplyPayload["latest"] = {};
    const init: ApplyPayload["init"] = {};
    const flags: ApplyPayload["flags"] = {};
    for (const m of res.meters) {
      const ref = meters.find((x) => x.meterNo === m.meterNo)!;
      latest[ref.meterId] = {};
      if (ref.firstReading) init[ref.meterId] = {};
      for (const r of m.rows) {
        if (r.latest) latest[ref.meterId][r.tou] = r.latest;
        flags[`${ref.meterId}_${r.tou}`] = r.status;
        // งวดแรก: อ่านเลขครั้งก่อนจากเอกสารด้วย (งวดถัดไปดึงจากระบบอัตโนมัติ)
        if (ref.firstReading) {
          if (r.docPrevious) init[ref.meterId][r.tou] = r.docPrevious;
          flags[`${ref.meterId}_${r.tou}_init`] = r.docSelfConsistent ? "ok" : r.docPrevious ? "uncertain" : "unreadable";
        }
      }
    }
    const kw = TOU.every((t) => res.calc.kwh[t]) ? TOU.reduce((a, t) => a.plus(res.calc.kwh[t]!), D(0)).toFixed(4) : null;
    return onApply({ latest, init, flags, readDate: res.readDate, companyKwh: kw, companyAmount: res.calc.totalCheck === "ok" ? res.calc.total : null, docNo: res.header.docNo ?? null, issueDate: res.header.issueDate ?? null, doc: res });
  }

  // งวดแรก: ยังไม่มีเลขงวดก่อนในระบบ → ไม่ใช้ค่าเริ่มต้นมิเตอร์บังคับ ให้อ่านเลขครั้งก่อนจากเอกสาร
  const refs = () => meters.map((m) => (m.firstReading ? { ...m, previous: null, lastKwh: null } : m));

  /** OCR ภาพหนึ่งภาพ หลายรอบ (ตั้งค่าภาพต่างกัน) */
  async function ocrImage(file: Blob, label = ""): Promise<BillDocResult[]> {
    const img = await loadImage(file);
    const { createWorker, PSM } = await import("tesseract.js");
    const worker = await createWorker("eng", 1, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract/core",
      langPath: "/tesseract/lang",
      gzip: true,
      logger: (m) => m.status === "recognizing text" && setState((s) => ({ ...s, progress: m.progress })),
    });
    const passes: [string, number, string][] = [
      ["รอบที่ 1", img.width < 1400 ? 2 : 1, PSM.SINGLE_BLOCK],
      ["รอบที่ 2", img.width < 1400 ? 2 : 1, PSM.SINGLE_COLUMN],
      ["รอบที่ 3", img.width < 1400 ? 3 : 1.5, PSM.SINGLE_BLOCK],
    ];
    const results: BillDocResult[] = [];
    try {
      for (const [pass, scale, psm] of passes) {
        setState((s) => ({ ...s, msg: `กำลังอ่านตัวเลข${label} (${pass})...`, progress: 0 }));
        await worker.setParameters({ tessedit_pageseg_mode: psm as never, preserve_interword_spaces: "1" });
        const { data } = await worker.recognize(removeGridAndScale(img, scale));
        results.push(parseBillDocument(data.text, refs()));
        const merged = mergeResults(results);
        if (merged.meters.length === meters.length && merged.meters.every((m) => m.rows.every((r) => r.status === "ok"))) break;
      }
    } finally {
      await worker.terminate();
    }
    return results;
  }

  async function run(file: File) {
    setState({ status: "busy", msg: isPdf(file) ? "กำลังเปิดไฟล์ PDF..." : "กำลังเตรียมภาพ...", progress: 0 });
    try {
      let results: BillDocResult[] = [];
      let docPages: DocPage[] | null = null;
      let source = "ภาพ";
      if (isPdf(file)) {
        // PDF: หน้าที่มีข้อความ อ่านตรงจากไฟล์ (แม่นทุกตัว) · หน้าสแกน ใช้ OCR
        const pages = await readPdfPages(file, (d, t) => setState((s) => ({ ...s, msg: `กำลังอ่าน PDF หน้า ${d}/${t}...`, progress: d / t })));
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
          // หน้าที่มีแต่หัวกระดาษ (ตัวเลขอยู่ในภาพ เช่น หน้าจอ CEWE) → ให้ตรวจด้วยตา
          if (!content && !hasExtras(extras)) docPages.push({ pageNo: p.pageNo, image: true });
          else docPages.push({ pageNo: p.pageNo, doc: r, extras: hasExtras(extras) ? extras : undefined, customer: /หรับผู้รับบริการ/.test(fixThai(p.text)) });
        }
        // ไม่มีข้อความเลย (PDF สแกน) → OCR ทุกหน้าที่เป็นภาพ
        if (!results.some((r) => r.meters.length)) {
          docPages = null;
          for (const p of pages.filter((x) => x.image)) results.push(...(await ocrImage(p.image!, ` หน้า ${p.pageNo}`)));
        }
        source = textPages.length ? `PDF ${pages.length} หน้า (อ่านข้อความในไฟล์${pages.length > textPages.length ? ` + OCR ${pages.length - textPages.length} หน้าสแกน` : ""})` : `PDF สแกน ${pages.length} หน้า (OCR)`;
      } else {
        results = await ocrImage(file);
      }
      if (!results.length) throw new Error("ไม่พบข้อมูลบิลในไฟล์");
      const res = mergeResults(results);
      if (docPages) res.pages = docPages;
      if (!res.meters.length) throw new Error("ไม่พบตารางเลขอ่านมิเตอร์ในไฟล์ — ใช้หน้าที่มีตาราง \"รายละเอียดการจัดการพลังงานไฟฟ้าภาพรวม\"");
      // วางเอกสารผิดเดือน → ไม่เติมค่าลงฟอร์ม ให้ผู้ใช้ตัดสินใจเอง
      const wrong = checkDocPeriod(res, period, periodNo);
      if (wrong) {
        setState({ status: "wrong", res, msg: source, wrong });
        return;
      }
      const sum = apply(res);
      setState({ status: "done", res, msg: source, sum });
    } catch (e) {
      setState({ status: "error", msg: (e as Error).message });
    }
  }

  return (
    <section className="no-print card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">วางไฟล์ PDF / ภาพเอกสารบริษัท (อ่าน → คำนวณ → ตรวจทุกส่วน)</h2>
        <label className={`btn ${disabled ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
          เลือกไฟล์ภาพ / PDF
          <input type="file" accept="image/*,application/pdf,.pdf" className="hidden" disabled={disabled || state.status === "busy"} onChange={(e) => e.target.files?.[0] && run(e.target.files[0])} />
        </label>
        <div
          tabIndex={0}
          onPaste={(e) => {
            const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/") || isPdf(x));
            if (f && !disabled) {
              e.preventDefault();
              run(f);
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/") || isPdf(x));
            if (f && !disabled) run(f);
          }}
          className="flex-1 cursor-text rounded-md border-2 border-dashed border-brand/40 bg-brand-soft/30 px-4 py-3 text-center text-sm text-muted outline-none focus:border-brand"
        >
          คลิกที่นี่แล้วกด <b>Ctrl+V</b> เพื่อวางภาพ หรือ<b>ลากไฟล์ PDF</b> / ภาพ ที่บริษัทส่งมาวาง
        </div>
      </div>
      <p className="text-xs text-muted">PDF จากบริษัทอ่านข้อความในไฟล์ได้ตรงทุกตัว (แนะนำ) · อ่านเลขล่าสุดจากเอกสาร → โปรแกรมคำนวณส่วนอื่นเอง → ตรวจเทียบกับเอกสารทุกส่วน · อ่านในเบราว์เซอร์ ไม่ส่งภาพออกนอกเครื่อง · ภาพยิ่งชัด ยิ่งอ่านแม่น (แคปตอนซูมเอกสาร 125–150%) · แก้ไฟล์แล้ววางภาพใหม่ได้ทุกเมื่อ</p>

      {state.status === "busy" && (
        <div className="text-sm">
          {state.msg} {Math.round((state.progress ?? 0) * 100)}%
          <div className="mt-1 h-1.5 w-64 overflow-hidden rounded bg-gray-200"><div className="h-full bg-brand" style={{ width: `${(state.progress ?? 0) * 100}%` }} /></div>
        </div>
      )}
      {state.status === "error" && <div className="text-sm text-bad">{state.msg}</div>}

      {state.status === "wrong" && state.res && state.wrong && (
        <div className="space-y-2 rounded border-2 border-bad bg-bad/5 p-3 text-sm">
          <div className="font-semibold text-bad">⚠ วางเอกสารผิดเดือน? — {state.wrong.message}</div>
          <div>ยังไม่ได้เติมค่าใด ๆ ลงฟอร์ม · ถ้าวางไฟล์ผิด ให้เลือกงวดให้ตรงกับเอกสาร หรือวางไฟล์ของเดือนนี้ใหม่</div>
          <div className="flex flex-wrap gap-2">
            {state.wrong.docPeriod && (
              <a className="btn btn-primary" href={`?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(typeof window !== "undefined" ? window.location.search : "")), period: state.wrong.docPeriod })}`}>
                ไปงวดของเอกสาร
              </a>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                const sum = apply(state.res!);
                setState({ status: "done", res: state.res, msg: state.msg, sum });
              }}
            >
              ตรวจกับงวดนี้อยู่ดี (เอกสารอาจพิมพ์เดือนผิด)
            </button>
          </div>
        </div>
      )}
      {state.status === "done" && state.res && (
        <div className="space-y-1 text-sm">
          <div className="text-ok">
            อ่านเสร็จ{state.msg ? ` (${state.msg})` : ""} — เติมค่าลงช่องที่ยังว่าง {state.sum?.filled ?? 0} ช่อง (ยังไม่บันทึก) · ผลตรวจทุกส่วนอยู่ด้านล่าง
          </div>
          {!!state.sum?.kept.length && (
            <div className="rounded border border-bad/40 bg-bad/5 p-2">
              <div className="font-semibold text-bad">ค่าในฟอร์มต่างจากเอกสาร {state.sum.kept.length} ช่อง — โปรแกรมไม่ได้แก้ให้ ตรวจสอบแล้วแก้เองถ้าต้องการ</div>
              <ul className="mt-1 list-disc pl-5">
                {state.sum.kept.map((k, i) => <li key={i}>{k}</li>)}
              </ul>
            </div>
          )}
          {state.res.warnings.map((w, i) => <div key={i} className="text-warn">• {w}</div>)}
        </div>
      )}
    </section>
  );
}
