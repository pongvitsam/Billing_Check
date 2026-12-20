"use client";

import { useMemo, useState } from "react";
import { D, Decimal, round } from "@/lib/calc/decimal";
import { checkTable, defaultColumnMap, parseForecastText, type ColumnMap, type ParsedTable } from "@/lib/ocr/forecastTable";

export type ForecastRowInput = { kwh: string; savings: string; fee: string; agency: string };
export type ForecastBasis = "fee" | "savings";
const EMPTY: ForecastRowInput = { kwh: "", savings: "", fee: "", agency: "" };
const COL_LABEL: Record<keyof ColumnMap, string> = {
  kwh: "หน่วย/ปี *",
  savings: "ค่าผลประหยัด/ปี",
  feeMonth: "ค่าจัดการ/เดือน",
  feeYear: "ค่าจัดการ/ปี",
  feeCum: "ชำระสะสม",
  agency: "ผลประหยัดหน่วยงาน/ปี",
};

const num = (s: string): Decimal | null => {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  try {
    const d = D(t);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
};
const f0 = (d: Decimal | null, dp = 0) => (d ? Number(d.toFixed(dp)).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }) : "");

/**
 * ตารางประเมินค่าจัดการพลังงานรายปี (20/25 ปี) — กรอกเอง หรืออัปโหลดภาพให้ OCR อ่าน
 * ส่งค่าในฟอร์มชื่อ fy_kwh_N, fy_savings_N, fy_fee_N, fy_agency_N
 * บาทประมาณการ = คอลัมน์ตาม basis (fee = ค่าจัดการ/ปี, savings = ค่าผลประหยัด/ปี) ÷ 12
 * รายเดือน / สะสม / แถวรวม คำนวณอัตโนมัติ
 */
export function ForecastEditor({
  lifeYears,
  initial = [],
  disabled = false,
  yearLabels,
  basis = "fee",
}: {
  lifeYears: number;
  basis?: ForecastBasis;
  initial?: ForecastRowInput[];
  disabled?: boolean;
  /** ช่วงงวดของแต่ละปี (ถ้ารู้วันเริ่ม) */
  yearLabels?: string[];
}) {
  const [rows, setRows] = useState<ForecastRowInput[]>(() => Array.from({ length: lifeYears }, (_, i) => initial[i] ?? EMPTY));
  const [ocr, setOcr] = useState<{ status: "idle" | "busy" | "done" | "error"; progress: number; message?: string; table?: ParsedTable; map?: ColumnMap; rawText?: string }>({ status: "idle", progress: 0 });
  const [flagged, setFlagged] = useState<Set<number>>(new Set());

  const set = (i: number, k: keyof ForecastRowInput, v: string) => {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
    // แก้แถวแล้ว = ผู้ใช้ตรวจกับภาพแล้ว → เอาเครื่องหมาย ⚠ จาก OCR ออก (เหลือเฉพาะคำเตือนที่คำนวณได้)
    setFlagged((f) => (f.has(i + 1) ? new Set([...f].filter((n) => n !== i + 1)) : f));
  };

  // คำนวณสด
  const calc = useMemo(() => {
    const fees = rows.map((r) => num(r.fee));
    const cums = fees.map((_, i) => fees.slice(0, i + 1).reduce<Decimal>((a, f) => (f ? a.plus(f) : a), D(0)));
    const per = rows.map((r, i) => {
      const kwh = num(r.kwh);
      const baht = num(r.savings);
      const fee = fees[i];
      const agency = num(r.agency);
      const cum = cums[i];
      const used = basis === "fee" ? fee : baht;
      const issues: string[] = [];
      if ((kwh === null) !== (used === null)) issues.push(`กรอกให้ครบทั้งหน่วย/ปี และ${basis === "fee" ? "ค่าจัดการ/ปี" : "ค่าผลประหยัด/ปี"}`);
      if (baht && fee && agency && !baht.minus(fee).minus(agency).abs().lte(1)) issues.push(`ผลประหยัด − ค่าจัดการ ≠ ผลประหยัดหน่วยงาน (ต่าง ${f0(baht.minus(fee).minus(agency))})`);
      return { kwh, baht, fee, agency, cum: fee ? cum : null, kwhM: kwh ? round(kwh.div(12), 4) : null, bahtM: used ? round(used.div(12), 2) : null, used, feeM: fee ? round(fee.div(12), 2) : null, issues };
    });
    // สัดส่วนค่าจัดการ/ผลประหยัด ต้องคงที่ทุกปี
    const ratios = per.filter((p) => p.fee && p.baht && !p.baht.isZero()).map((p) => p.fee!.div(p.baht!));
    const med = ratios.length ? ratios.slice().sort((a, b) => a.cmp(b))[Math.floor(ratios.length / 2)] : null;
    for (const p of per) if (med && p.fee && p.baht && !p.baht.isZero() && p.fee.div(p.baht).minus(med).abs().gt(0.002)) p.issues.push("สัดส่วนค่าจัดการ/ผลประหยัด ผิดจากปีอื่น");
    const sum = (k: "kwh" | "baht" | "fee" | "agency") => per.reduce((a, p) => (p[k] ? a.plus(p[k]!) : a), D(0));
    const filled = per.filter((p) => p.kwh && p.used).length;
    return { per, total: { kwh: sum("kwh"), baht: sum("baht"), fee: sum("fee"), agency: sum("agency") }, filled, ratio: med };
  }, [rows, basis]);

  async function runOcr(file: File) {
    setOcr({ status: "busy", progress: 0, message: "กำลังโหลดตัวอ่านตัวเลข..." });
    try {
      const { createWorker, PSM } = await import("tesseract.js");
      const worker = await createWorker("eng", 1, {
        workerPath: "/tesseract/worker.min.js",
        corePath: "/tesseract/core",
        langPath: "/tesseract/lang",
        gzip: true,
        logger: (m) => m.status === "recognizing text" && setOcr((o) => ({ ...o, progress: m.progress })),
      });
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, tessedit_char_whitelist: "0123456789,. ", preserve_interword_spaces: "1" });
      // ภาพต้นฉบับอ่านได้ดีที่สุด — ถ้าได้แถวไม่ครบ ลองภาพที่ปรับแล้วและเลือกผลที่ได้แถวมากที่สุด
      const variants: [string, () => Promise<File | HTMLCanvasElement>][] = [
        ["ภาพต้นฉบับ", async () => file],
        ["ภาพขาวดำ", () => toCanvas(file, 1, true)],
        ["ภาพขยาย 1.5 เท่า", () => toCanvas(file, 1.5, false)],
      ];
      let best: { table: ParsedTable; text: string } | null = null;
      for (const [label, make] of variants) {
        setOcr((o) => ({ ...o, progress: 0, message: `กำลังอ่านตัวเลข (${label})...` }));
        const { data } = await worker.recognize(await make());
        const table = parseForecastText(data.text, lifeYears);
        if (!best || table.rows.length > best.table.rows.length) best = { table, text: data.text };
        if (table.rows.length >= lifeYears) break;
      }
      await worker.terminate();
      if (!best || !best.table.rows.length) throw new Error("ไม่พบแถวตัวเลขในภาพ — ลองครอปให้เหลือเฉพาะตาราง หรือใช้ภาพที่ชัดขึ้น");
      setOcr({ status: "done", progress: 1, table: best.table, map: defaultColumnMap(best.table.colCount), rawText: best.text });
    } catch (e) {
      setOcr({ status: "error", progress: 0, message: (e as Error).message });
    }
  }

  function applyOcr() {
    const { table, map } = ocr;
    if (!table || !map) return;
    const pick = (r: ParsedTable["rows"][number], i: number | null) => (i === null || !r.cols[i] ? "" : r.cols[i].toString());
    setRows((prev) => prev.map((row, i) => {
      const r = table.rows.find((x) => x.yearNo === i + 1);
      return r ? { kwh: pick(r, map.kwh), savings: pick(r, map.savings), fee: pick(r, map.feeYear), agency: pick(r, map.agency) } : row;
    }));
    setFlagged(new Set(checkTable(table, map, lifeYears).filter((c) => !c.ok && typeof c.yearNo === "number").map((c) => c.yearNo as number)));
    setOcr({ status: "idle", progress: 0, message: `เติมค่าจากภาพแล้ว ${table.rows.length} ปี — ตรวจแถวที่มีเครื่องหมาย ⚠ เทียบกับภาพอีกครั้งก่อนบันทึก` });
  }

  const checks = ocr.table && ocr.map ? checkTable(ocr.table, ocr.map, lifeYears) : [];

  return (
    <div className="space-y-3">
      {!disabled && (
        <div className="rounded-md border border-dashed border-brand/50 bg-brand-soft/40 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <label className="btn btn-primary cursor-pointer">
              อัปโหลดภาพตาราง (แคปหน้าจอ) ให้อ่านตัวเลขอัตโนมัติ
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && runOcr(e.target.files[0])} disabled={ocr.status === "busy"} />
            </label>
            <span className="text-xs text-muted">หรือวางภาพด้วย Ctrl+V ในช่องนี้ · อ่านในเบราว์เซอร์ ไม่ส่งภาพออกนอกเครื่อง</span>
            <input
              className="inp w-40 text-xs"
              placeholder="คลิกแล้ว Ctrl+V"
              onPaste={(e) => {
                const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
                if (f) {
                  e.preventDefault();
                  runOcr(f);
                }
              }}
              readOnly
            />
          </div>
          {ocr.status === "busy" && (
            <div className="mt-2">
              {ocr.message} {Math.round(ocr.progress * 100)}%
              <div className="mt-1 h-1.5 w-64 overflow-hidden rounded bg-gray-200"><div className="h-full bg-brand" style={{ width: `${ocr.progress * 100}%` }} /></div>
            </div>
          )}
          {ocr.status === "error" && <div className="mt-2 text-bad">{ocr.message}</div>}
          {ocr.status === "idle" && ocr.message && <div className="mt-2 text-ok">{ocr.message}</div>}
          {ocr.status === "done" && ocr.table && ocr.map && (
            <div className="mt-3 space-y-2">
              <div className="font-semibold">อ่านได้ {ocr.table.rows.length} ปี · {ocr.table.colCount} คอลัมน์ — เลือกว่าคอลัมน์ไหนคืออะไร</div>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(COL_LABEL) as (keyof ColumnMap)[]).map((k) => (
                  <label key={k} className="text-xs">
                    <span className="lbl">{COL_LABEL[k]}</span>
                    <select
                      className="inp"
                      value={ocr.map![k] ?? ""}
                      onChange={(e) => setOcr((o) => ({ ...o, map: { ...o.map!, [k]: e.target.value === "" ? null : Number(e.target.value) } as ColumnMap }))}
                    >
                      {k !== "kwh" && <option value="">— ไม่มี —</option>}
                      {Array.from({ length: ocr.table!.colCount }, (_, i) => (
                        <option key={i} value={i}>คอลัมน์ {i + 1} (ปี 1 = {ocr.table!.rows[0]?.cols[i]?.toString() ?? "-"})</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="max-h-60 overflow-auto">
                <table className="tbl text-xs">
                  <thead><tr><th>ปีที่</th>{Array.from({ length: ocr.table.colCount }, (_, i) => <th key={i}>คอลัมน์ {i + 1}</th>)}<th>ผลตรวจ</th></tr></thead>
                  <tbody>
                    {ocr.table.rows.map((r) => {
                      const c = checks.find((x) => x.yearNo === r.yearNo);
                      return (
                        <tr key={r.yearNo} className={c && !c.ok ? "bg-amber-50" : ""}>
                          <td className="text-center">{r.yearNo}</td>
                          {r.cols.map((v, i) => <td key={i} className="num">{f0(v, v.isInteger() ? 0 : 2)}</td>)}
                          <td>{c?.ok ? "✓" : `⚠ ${c?.message ?? ""}`}</td>
                        </tr>
                      );
                    })}
                    {ocr.table.totals && (
                      <tr className="total"><td>รวม</td><td colSpan={ocr.table.colCount}>{ocr.table.totals.map((v) => f0(v)).join(" · ")}</td><td>{checks.find((x) => x.yearNo === "รวม")?.message}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {ocr.rawText && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted">ข้อความที่อ่านได้จากภาพ (สำหรับตรวจ)</summary>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap bg-white p-2">{ocr.rawText}</pre>
                </details>
              )}
              <div className="flex gap-2">
                <button type="button" className="btn btn-primary" onClick={applyOcr}>ใช้ค่าชุดนี้เติมตาราง</button>
                <button type="button" className="btn" onClick={() => setOcr({ status: "idle", progress: 0 })}>ยกเลิก</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th rowSpan={2}>ปีที่</th>
              <th>พลังงานไฟฟ้าที่ผลิตได้ต่อปี *</th>
              <th className={basis === "savings" ? "bg-violet-50" : ""}>ค่าผลประหยัด{basis === "savings" ? " *" : ""}</th>
              <th colSpan={3}>ค่าจัดการพลังงาน (บาท)</th>
              <th>ผลประหยัดที่หน่วยงานได้รับ</th>
              <th colSpan={2} className="bg-violet-50">คำนวณอัตโนมัติ (ใช้เทียบรายเดือน)</th>
            </tr>
            <tr>
              <th>(หน่วย/ปี)</th>
              <th>(บาท/ปี)</th>
              <th>ต่อเดือน</th>
              <th className={basis === "fee" ? "bg-violet-50" : ""}>ต่อปี{basis === "fee" ? " *" : ""}</th>
              <th>ชำระสะสม</th>
              <th>(บาท/ปี)</th>
              <th className="bg-violet-50">หน่วย/เดือน</th>
              <th className="bg-violet-50">บาท/เดือน ({basis === "fee" ? "ค่าจัดการ" : "ผลประหยัด"} ÷ 12)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const p = calc.per[i];
              const warn = p.issues.length > 0 || flagged.has(i + 1);
              return (
                <tr key={i} className={warn ? "bg-amber-50" : ""} title={[...p.issues, flagged.has(i + 1) ? "OCR อาจอ่านผิดในแถวนี้ — เทียบกับภาพ" : ""].filter(Boolean).join(" · ")}>
                  <td className="text-center whitespace-nowrap">
                    {warn && "⚠ "}{i + 1}
                    {yearLabels?.[i] && <div className="text-[10px] text-muted">{yearLabels[i]}</div>}
                  </td>
                  {(["kwh", "savings"] as const).map((k) => (
                    <td key={k} className="w-36"><input name={`fy_${k}_${i + 1}`} className="inp num" value={r[k]} onChange={(e) => set(i, k, e.target.value)} disabled={disabled} inputMode="decimal" /></td>
                  ))}
                  <td className="num text-muted">{f0(p.feeM, 0)}</td>
                  <td className="w-32"><input name={`fy_fee_${i + 1}`} className="inp num" value={r.fee} onChange={(e) => set(i, "fee", e.target.value)} disabled={disabled} inputMode="decimal" /></td>
                  <td className="num text-muted">{f0(p.cum, 0)}</td>
                  <td className="w-32"><input name={`fy_agency_${i + 1}`} className="inp num" value={r.agency} onChange={(e) => set(i, "agency", e.target.value)} disabled={disabled} inputMode="decimal" /></td>
                  <td className="num bg-violet-50/50">{f0(p.kwhM, 4)}</td>
                  <td className="num bg-violet-50/50">{f0(p.bahtM, 2)}</td>
                </tr>
              );
            })}
            <tr className="total">
              <td className="text-center">รวม</td>
              <td className="num">{f0(calc.total.kwh)}</td>
              <td className="num">{f0(calc.total.baht)}</td>
              <td></td>
              <td className="num">{f0(calc.total.fee)}</td>
              <td></td>
              <td className="num">{f0(calc.total.agency)}</td>
              <td colSpan={2} className="text-center text-xs font-normal">กรอกแล้ว {calc.filled}/{lifeYears} ปี{calc.ratio ? ` · ค่าจัดการ = ${calc.ratio.times(100).toFixed(2)}% ของผลประหยัด` : ""}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">* ใช้คำนวณ: ประมาณการรายเดือน = หน่วย/ปี ÷ 12 และ {basis === "fee" ? "ค่าจัดการพลังงาน/ปี" : "ค่าผลประหยัด/ปี"} ÷ 12 (ตั้งค่าที่โครงการ) · คอลัมน์อื่นเก็บไว้อ้างอิงและใช้ตรวจความถูกต้อง</p>
    </div>
  );
}

/** ทางเลือกสำรองเมื่อภาพต้นฉบับอ่านได้ไม่ครบ: ปรับขนาด และ/หรือ แปลงเป็นขาวดำ */
async function toCanvas(file: File, scale: number, gray: boolean): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("เปิดไฟล์ภาพไม่ได้"));
      i.src = url;
    });
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, c.width, c.height);
    if (gray) {
      const d = ctx.getImageData(0, 0, c.width, c.height);
      for (let p = 0; p < d.data.length; p += 4) {
        const g = 0.299 * d.data[p] + 0.587 * d.data[p + 1] + 0.114 * d.data[p + 2];
        d.data[p] = d.data[p + 1] = d.data[p + 2] = g;
      }
      ctx.putImageData(d, 0, 0);
    }
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
