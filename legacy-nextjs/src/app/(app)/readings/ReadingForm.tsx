"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { saveReadings, setVerified, type SaveResult } from "./actions";
import { BillActions } from "./BillActions";
import { PasteBillImage, type ApplyPayload, type ApplySummary } from "./PasteBillImage";
import { BillCheckPanel } from "./BillCheckPanel";
import { BillHeaderTable } from "./BillHeaderTable";
import type { HeaderOverrides, HeaderValues } from "@/lib/billHeader";
import type { BillDocResult, RowStatus } from "@/lib/ocr/billDocument";
import { verifyBill, type LatestState, type ProgCompRow, type ProgramSide, type ProgStatRow, type ProgYearRow } from "@/lib/ocr/verifyBill";
import type { ReadingFormProps, TouS } from "@/lib/serialize";
import { computeMeterUsage, computeSitePeriod, METER_STATUS_LABEL, TOU_KEYS, TOU_LABEL, touNullable, type Tou, type TouKey } from "@/lib/calc/billing";
import { D } from "@/lib/calc/decimal";
import { addDays, dateSlashTH } from "@/lib/calc/period";
import { baht, kwh, pct } from "@/lib/format";
import { ThaiDateInput } from "@/components/ThaiDateInput";
import { Help } from "@/components/Help";

type MeterState = {
  latest: TouS;
  reset: boolean;
  oldFinal: TouS;
  newStart: TouS;
  prevOv: boolean;
  prev: TouS;
  /** งวดแรกของมิเตอร์: เลขครั้งก่อน (= ค่าเริ่มต้นมิเตอร์) กรอกจากเอกสารได้ */
  init: TouS;
  note: string;
  remove: boolean;
  /** มิเตอร์มีปัญหา: ไม่มีเลขอ่าน กรอกหน่วยเดือนนี้เอง */
  problem: boolean;
  manual: TouS;
};
const E: TouS = { on: "", off: "", hol: "" };
const clean = (s: string) => s.replace(/,/g, "").trim();
/** งวดแรกของมิเตอร์ = ยังไม่มีเลขอ่านงวดก่อนในระบบ (ครั้งก่อนมาจากค่าเริ่มต้นมิเตอร์) */
const isFirstReading = (m: { previousPeriod: string | null; previousSource: string | null }) => !m.previousPeriod && m.previousSource !== "override";
const toTou = (t: TouS) => {
  try {
    const v = touNullable(clean(t.on), clean(t.off), clean(t.hol));
    return v && TOU_KEYS.every((k) => v[k].isFinite()) ? v : null;
  } catch {
    return null;
  }
};

export function ReadingForm(
  p: ReadingFormProps & {
    siteId: string;
    isAdmin: boolean;
    /** แก้/ปลดล็อกงวดที่ตรวจแล้วได้: แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ */
    canUnlock: boolean;
    /** บัญชี Viewer: ดูอย่างเดียว */
    readOnly: boolean;
    cancelled: { auditId: string; at: string; by: string; detail: string } | null;
    hasBill: boolean;
    /** หน่วยงวดก่อนต่อมิเตอร์ (ใช้ตรวจค่าผิดปกติตอนอ่านภาพ) */
    lastKwh: Record<string, TouS | null>;
    /** ตารางเปรียบเทียบของปีสัญญานี้ (ค่าในระบบ) ใช้ตรวจหน้าสุดท้ายของเอกสาร */
    yearRows: (ProgCompRow & { has: boolean })[];
    monthStats: { yearCE: number; rows: ProgStatRow[] };
    yearHist: ProgYearRow[];
    customerContractNo: string;
    /** หัวตารางเอกสาร: ค่าอัตโนมัติ + ที่แก้เฉพาะงวดนี้ */
    header: { auto: HeaderValues; overrides: HeaderOverrides; shortName?: string };
  },
) {
  const [state, action, pending] = useActionState<SaveResult | undefined, FormData>(saveReadings, undefined);
  const [vState, setVState] = useState<SaveResult | undefined>();
  const [vPending, startV] = useTransition();
  const locked = p.readOnly || (p.bill.verified && !p.canUnlock);
  /** แก้ "ครั้งก่อน": ผู้ดูแลเสมอ · ผู้ใช้ทั่วไปเมื่อครั้งก่อนเป็นค่าประมาณ (งวดก่อนมิเตอร์มีปัญหา) */
  const canOv = (m: { previousEstimated: boolean }) => p.isAdmin || m.previousEstimated;

  const [ms, setMs] = useState<Record<string, MeterState>>(() =>
    Object.fromEntries(
      p.meters.map((m) => [
        m.meterId,
        {
          latest: m.latest ?? E,
          reset: m.isReset,
          oldFinal: m.oldFinal ?? E,
          newStart: m.newStart ?? E,
          prevOv: m.previousSource === "override",
          prev: m.previous ?? E,
          init: (isFirstReading(m) ? (m.naturalPrevious ?? m.previous) : null) ?? E,
          note: m.note,
          remove: false,
          problem: m.isProblem,
          manual: (m.isProblem ? m.usageKwh : null) ?? E,
        },
      ]),
    ),
  );
  const [readDate, setReadDate] = useState(p.readDate || p.defaultReadDate);
  const [company, setCompany] = useState({ docNo: p.bill.companyDocNo, issueDate: p.bill.issueDate, kwh: p.bill.companyKwh, amount: p.bill.companyAmount });
  // ผลตรวจจากการอ่านภาพ: meterId_tou → สถานะ (ใช้ไฮไลต์ช่องที่ต้องตรวจ)
  const [ocrFlags, setOcrFlags] = useState<Record<string, RowStatus>>({});
  // ผลอ่านเอกสารทั้งหน้า: ใช้ตรวจเทียบกับที่โปรแกรมคำนวณ (คำนวณใหม่ทุกครั้งที่แก้ฟอร์ม)
  const [ocrDoc, setOcrDoc] = useState<BillDocResult | null>(null);
  /**
   * เติมค่าจากเอกสาร: เติมเฉพาะช่องที่ยังว่าง — ช่องที่มีค่าอยู่แล้วและต่างจากเอกสาร ห้ามแก้ให้อัตโนมัติ
   * ให้แจ้งไว้ (ผลตรวจจะขึ้น "ไม่ตรง") เพื่อให้ผู้ใช้ตรวจสอบและแก้เอง
   */
  const applyOcr = (a: ApplyPayload): ApplySummary => {
    setOcrDoc(a.doc);
    const kept: string[] = [];
    let filled = 0;
    const same = (x: string, y: string) => {
      try {
        return D(x).eq(D(y));
      } catch {
        return x.trim() === y.trim();
      }
    };
    const next = { ...ms };
    const flags = { ...a.flags };
    const fill = (meterId: string, field: "latest" | "init", vals: Partial<Record<TouKey, string | undefined>>, what: string) => {
      const cur = next[meterId];
      if (!cur) return;
      const meterNo = p.meters.find((m) => m.meterId === meterId)?.meterNo ?? "";
      const upd = { ...cur[field] };
      for (const [k, v] of Object.entries(vals) as [TouKey, string | undefined][]) {
        if (!v) continue;
        const now = upd[k] ?? "";
        if (!now.trim()) {
          upd[k] = v;
          filled++;
        } else if (!same(now, v)) {
          kept.push(`${meterNo} ${TOU_LABEL[k]} ${what}: ในฟอร์ม ${now} · เอกสาร ${v}`);
          flags[`${meterId}_${k}${field === "init" ? "_init" : ""}`] = "mismatch";
        }
      }
      next[meterId] = { ...cur, [field]: upd };
    };
    for (const [meterId, vals] of Object.entries(a.latest)) fill(meterId, "latest", vals, "เลขล่าสุด");
    for (const [meterId, vals] of Object.entries(a.init)) fill(meterId, "init", vals, "เลขครั้งก่อน");
    setMs(next);
    setOcrFlags(flags);
    // วันที่อ่านหน่วย: เติมเมื่อยังไม่ได้บันทึก/แก้เอง (ค่าตั้งต้นเป็นแค่ค่าคาด)
    if (a.readDate && a.readDate !== readDate) {
      if (!p.readDate && readDate === p.defaultReadDate) {
        setReadDate(a.readDate);
        filled++;
      } else kept.push(`วันที่อ่านหน่วย: ในฟอร์ม ${readDate} · เอกสาร ${a.readDate}`);
    }
    const c = { ...company };
    const fillC = (k: "docNo" | "issueDate" | "kwh" | "amount", v: string | null, label: string) => {
      if (!v) return;
      if (!c[k].trim()) {
        c[k] = v;
        filled++;
      } else if (!same(c[k], v)) kept.push(`${label}: ในฟอร์ม ${c[k]} · เอกสาร ${v}`);
    };
    fillC("docNo", a.docNo, "เลขที่เอกสาร");
    fillC("issueDate", a.issueDate, "วันที่ออกเอกสาร");
    fillC("kwh", a.companyKwh, "หน่วยตามเอกสารบริษัท");
    fillC("amount", a.companyAmount, "ค่าจัดการตามเอกสารบริษัท");
    setCompany(c);
    return { filled, kept };
  };
  const [anomalyConfirmed, setAnomalyConfirmed] = useState(p.bill.anomalyConfirmed);

  const upd = (id: string, patch: Partial<MeterState>) => setMs((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  const updTou = (id: string, field: "latest" | "oldFinal" | "newStart" | "prev" | "init" | "manual", k: TouKey, v: string) => {
    setMs((s) => ({ ...s, [id]: { ...s[id], [field]: { ...s[id][field], [k]: v } } }));
    // แก้เลขล่าสุดเอง = ผู้ใช้ตรวจกับภาพแล้ว → ไม่ใช่ค่า "ไม่มั่นใจ" จากการอ่านภาพอีกต่อไป
    const key = field === "latest" ? `${id}_${k}` : field === "init" ? `${id}_${k}_init` : null;
    if (key)
      setOcrFlags((f) => {
        if (!f[key]) return f;
        const n = { ...f };
        delete n[key];
        return n;
      });
  };

  // คำนวณสดฝั่งเบราว์เซอร์ด้วยโมดูลเดียวกับเซิร์ฟเวอร์
  const preview = useMemo(() => {
    const meters = p.meters.map((m) => {
      const s = ms[m.meterId];
      const previous =
        s.prevOv && canOv(m) ? toTou(s.prev) : isFirstReading(m) ? toTou(s.init) : toTou(canOv(m) ? (m.naturalPrevious ?? E) : (m.previous ?? E));
      const manual = s.problem ? toTou(s.manual) : null;
      const latest = s.remove
        ? null
        : s.problem
          ? previous && manual
            ? { on: previous.on.plus(manual.on), off: previous.off.plus(manual.off), hol: previous.hol.plus(manual.hol) }
            : null
          : toTou(s.latest);
      const usage = computeMeterUsage({
        active: m.active,
        latest,
        previous,
        reset: s.reset && !s.problem ? { oldFinal: toTou(s.oldFinal), newStart: toTou(s.newStart) } : null,
      });
      return { meterId: m.meterId, meterNo: m.meterNo, usage, previous };
    });
    const tt = (t: TouS | null) => (t ? toTou(t) : null);
    const res = computeSitePeriod({
      meters,
      baseRate: tt(p.baseRate),
      paidRate: tt(p.paidRate),
      share: p.share ? { pea: D(p.share.pea), company: D(p.share.company) } : null,
      vatPct: D(p.vatPct),
      forecast: p.forecast ? { kwh: p.forecast.kwh ? D(p.forecast.kwh) : null, baht: p.forecast.baht ? D(p.forecast.baht) : null } : null,
      thresholds: { lowPct: D(p.thresholds.lowPct), highPct: D(p.thresholds.highPct) },
      anomalyConfirmed,
      company: {
        kwh: clean(company.kwh) ? safeD(company.kwh) : null,
        amount: clean(company.amount) ? safeD(company.amount) : null,
      },
    });
    return { meters, res };
  }, [ms, p, anomalyConfirmed, company]);

  const r = preview.res;

  // ตรวจเอกสารทุกส่วน: เลขล่าสุด (ภาพ/ที่แก้) + ครั้งก่อนในระบบ → โปรแกรมคำนวณ → เทียบกับตัวเลขในเอกสาร
  const checks = useMemo(() => {
    if (!ocrDoc) return null;
    const s4 = (t: Tou | null) => (t ? { on: t.on.toFixed(4), off: t.off.toFixed(4), hol: t.hol.toFixed(4) } : null);
    const res = preview.res;
    const prog: ProgramSide = {
      period: p.period,
      rangeStart: p.rangeStart || null,
      meters: preview.meters
        .filter((pm) => p.meters.find((m) => m.meterId === pm.meterId)?.active)
        .map((pm) => {
          const s = ms[pm.meterId];
          const val = (k: TouKey) => {
            const v = clean(s.latest[k]);
            return v && Number.isFinite(Number(v)) ? v : null;
          };
          const state = (k: TouKey, suffix = ""): LatestState => {
            const f = ocrFlags[`${pm.meterId}_${k}${suffix}`];
            return !f ? "manual" : f === "ok" || f === "mismatch" ? "ok" : f;
          };
          const pmeta = p.meters.find((m) => m.meterId === pm.meterId)!;
          const first = isFirstReading(pmeta) && !(s.prevOv && canOv(pmeta));
          return {
            firstReading: first,
            previousFrom: pmeta.previousPeriod,
            previousState: first ? { on: state("on", "_init"), off: state("off", "_init"), hol: state("hol", "_init") } : undefined,
            meterNo: pm.meterNo,
            name: p.meters.find((m) => m.meterId === pm.meterId)?.name ?? "",
            previous: s4(pm.previous),
            latest: { on: val("on"), off: val("off"), hol: val("hol") },
            kwh: s4(pm.usage.kwh),
            latestState: { on: state("on"), off: state("off"), hol: state("hol") },
            lastKwh: p.lastKwh[pm.meterId] ?? null,
          };
        }),
      siteKwh: res.metersComplete ? s4(res.kwh) : null,
      baseRate: p.baseRate,
      paidRate: p.paidRate,
      amountLines: res.amountLines ? { on: res.amountLines.on.toFixed(2), off: res.amountLines.off.toFixed(2), hol: res.amountLines.hol.toFixed(2) } : null,
      amount: res.amount?.toFixed(2) ?? null,
      pea: res.peaShare?.toFixed(2) ?? null,
      company: res.companyShare?.toFixed(2) ?? null,
      share: p.share ? { pea: p.share.pea, company: p.share.company } : null,
      header: { ...p.header.auto, ...p.header.overrides },
      // งวดปัจจุบันใช้ค่าที่ฟอร์มคำนวณ (ยังไม่บันทึกก็ตรวจได้) งวดอื่นใช้ค่าที่บันทึกในระบบ
      yearRows: p.yearRows.map((r) =>
        r.index !== p.index
          ? r.has ? r : { ...r, kwh: null, base: null, amount: null, dKwh: null, dBaht: null, pct: null }
          : res.complete
            ? {
                ...r,
                kwh: res.totalKwh.toFixed(4),
                base: res.baseAmount?.toFixed(2) ?? null,
                amount: res.amount?.toFixed(2) ?? null,
                dKwh: res.diffKwh?.toFixed(4) ?? null,
                dBaht: res.diffBaht?.toFixed(2) ?? null,
                pct: res.diffPct?.toFixed(2) ?? null,
              }
            : { ...r, kwh: null, base: null, amount: null, dKwh: null, dBaht: null, pct: null },
      ),
      customerContractNo: p.customerContractNo,
      readDate: readDate || null,
    };
    // สถิติรายเดือน: เดือนของงวดนี้ใช้ค่าที่ฟอร์มคำนวณ แล้วคำนวณแถวปีนี้ของสถิติรายปีใหม่
    const [py, pm] = p.period.split("-").map(Number);
    const t4 = (t: Tou | null) => (t ? { on: t.on.toString(), off: t.off.toString(), hol: t.hol.toString() } : null);
    const rows = p.monthStats.rows.map((r) =>
      p.monthStats.yearCE !== py || r.month !== pm
        ? r
        : res.complete
          ? { month: r.month, has: true, kwh: t4(res.kwh), rate: p.paidRate, lines: t4(res.amountLines), total: res.totalKwh.toString(), amount: res.amount?.toFixed(2) ?? null }
          : { month: r.month, has: false, kwh: null, rate: null, lines: null, total: null, amount: null },
    );
    prog.monthStats = { yearCE: p.monthStats.yearCE, rows };
    const has = rows.filter((r) => r.has && r.total);
    const tot = has.map((r) => D(r.total!));
    prog.yearHist = p.yearHist.map((h) =>
      h.yearBE !== p.monthStats.yearCE + 543
        ? h
        : {
            yearBE: h.yearBE,
            count: has.length,
            max: tot.length ? tot.reduce((a, b) => (b.gt(a) ? b : a)).toString() : null,
            min: tot.length ? tot.reduce((a, b) => (b.lt(a) ? b : a)).toString() : null,
            kwh: has.length ? tot.reduce((a, b) => a.plus(b), D(0)).toString() : null,
            amount: has.length ? has.reduce((a, r) => a.plus(r.amount ?? 0), D(0)).toFixed(2) : null,
          },
    );
    return verifyBill(ocrDoc, prog);
  }, [ocrDoc, preview, ms, ocrFlags, p, readDate]);

  const rangeEnd = readDate ? addDays(new Date(readDate + "T00:00:00Z"), -1) : null;

  // เตือนผลิตได้ต่ำกว่าปกติ: ปกติ ≥ kWp ติดตั้ง × ชม.แดด/วัน (ตั้งค่า, เริ่มต้น 4) × จำนวนวันในรอบ
  const lowProd = (() => {
    const kwp = p.kwp ? D(p.kwp) : null;
    if (!kwp || kwp.lte(0) || !p.rangeStart || !rangeEnd || !r.metersComplete) return null;
    const days = Math.round((rangeEnd.getTime() - new Date(p.rangeStart + "T00:00:00Z").getTime()) / 86400000) + 1;
    if (days <= 0) return null;
    const expected = kwp.times(p.sunHours).times(days);
    if (r.totalKwh.gte(expected)) return null;
    return { expected, days, kwp, pct: r.totalKwh.div(expected).times(100) };
  })();

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="siteId" value={p.siteId} />
      <input type="hidden" name="period" value={p.period} />

      {p.readOnly && <div className="rounded-md border border-slate-300 bg-slate-50 p-3 text-sm">บัญชี Viewer — ดูข้อมูลได้อย่างเดียว แก้ไขไม่ได้</div>}
      {p.bill.verified && (
        <div className="rounded-md border border-violet-300 bg-violet-50 p-3 text-sm text-violet-900">
          งวดนี้ตรวจแล้วโดย {p.bill.verifiedBy} {p.bill.verifiedAt ? `เมื่อ ${new Date(p.bill.verifiedAt).toLocaleString("th-TH")}` : ""}
          {locked && !p.readOnly ? " — ล็อกการแก้ไข (ติดต่อแอดมินหรือผู้ใช้แผนกเดียวกับโครงการเพื่อปลดล็อก)" : " — แอดมินและผู้ใช้แผนกเดียวกับโครงการแก้ไขได้ (บันทึก audit log)"}
        </div>
      )}

      {!locked && (
        <PasteBillImage
          disabled={locked}
          period={p.period}
          periodNo={p.header.overrides.periodNo ?? p.header.auto.periodNo}
          onApply={applyOcr}
          meters={p.meters
            .filter((m) => m.active)
            .map((m) => ({
              meterId: m.meterId,
              meterNo: m.meterNo,
              name: m.name,
              firstReading: isFirstReading(m),
              previous: (canOv(m) ? m.naturalPrevious : m.previous) ?? null,
              lastKwh: p.lastKwh[m.meterId] ?? null,
            }))}
        />
      )}
      {checks && <BillCheckPanel items={checks} onClose={() => setOcrDoc(null)} />}

      <BillHeaderTable siteId={p.siteId} period={p.period} auto={p.header.auto} overrides={p.header.overrides} shortName={p.header.shortName} readDate={readDate} locked={locked} />

      {/* ข้อมูลงวด */}
      <section className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label className="lbl">วันที่อ่านหน่วย</label>
          <ThaiDateInput name="readDate" value={readDate} onChange={setReadDate} disabled={locked} />
        </div>
        <div>
          <label className="lbl">ช่วงเวลาที่อ่านหน่วย (อัตโนมัติ)</label>
          <div className="inp bg-gray-50">
            {dateSlashTH(new Date(p.rangeStart + "T00:00:00Z"))} – {rangeEnd ? dateSlashTH(rangeEnd) : "-"}
          </div>
        </div>
        <div>
          <label className="lbl">เลขที่เอกสารบริษัท (ไม่บังคับ)</label>
          <input name="companyDocNo" className="inp" value={company.docNo} onChange={(e) => setCompany({ ...company, docNo: e.target.value })} disabled={locked} placeholder="เช่น TCEMS007/010-2026" />
        </div>
        <div>
          <label className="lbl">วันที่ออกเอกสาร (ไม่บังคับ · ว่าง = ใช้วันที่อ่านหน่วย)</label>
          <ThaiDateInput name="issueDate" value={company.issueDate} onChange={(v) => setCompany((c) => ({ ...c, issueDate: v }))} disabled={locked} />
        </div>
        {/* ซ่อนช่องกรอก แต่ยังส่งค่าที่ OCR/ข้อมูลเดิมไว้ เพื่อให้การเทียบยอดกับเอกสารบริษัททำงานต่อ */}
        <input type="hidden" name="companyKwh" value={company.kwh} />
        <input type="hidden" name="companyAmount" value={company.amount} />
      </section>

      {/* มิเตอร์ */}
      <section className="card overflow-x-auto p-4">
        <h2 className="mb-2 font-semibold">รายละเอียดการจัดการพลังงานไฟฟ้า — จำนวนเครื่องวัด {p.meters.filter((m) => m.active).length} เครื่อง</h2>
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-36">เครื่องวัด</th>
              <th>TOU Period</th>
              <th>เลขอ่านครั้งก่อน (อัตโนมัติ)<Help k="previous" /></th>
              <th>เลขอ่านครั้งล่าสุด (กรอก)</th>
              <th>หน่วยเดือนนี้ (kWh)<Help k="usedKwh" /></th>
            </tr>
          </thead>
          <tbody>
            {p.meters.map((m, mi) => {
              const s = ms[m.meterId];
              const pv = preview.meters[mi];
              const u = pv.usage;
              const disabled = locked || !m.active || s.remove;
              return [
                ...TOU_KEYS.map((k, ki) => (
                  <tr key={m.meterId + k} className={!m.active ? "opacity-50" : ""}>
                    {ki === 0 && (
                      <td rowSpan={4} className="align-top">
                        <div className="font-semibold">{m.meterNo}</div>
                        {m.name && <div className="text-xs">{m.name}</div>}
                        {!m.active && <div className="text-xs text-muted">ไม่ใช้งานในงวดนี้</div>}
                        {m.active && (
                          <div className="mt-1 space-y-1 text-xs">
                            <div className={u.status === "ok" ? "text-ok" : u.status === "missing" ? "text-muted" : "text-bad"}>
                              {METER_STATUS_LABEL[u.status]}
                            </div>
                            <div className="text-muted">
                              ครั้งก่อนจาก: {m.previousSource === "reading" ? `งวด ${m.previousPeriod} (ดึงอัตโนมัติ)` : m.previousSource === "override" ? "ผู้ดูแลแก้ไข" : "งวดแรก — กรอกตามเอกสาร (เป็นค่าเริ่มต้นมิเตอร์)"}
                            </div>
                            {m.gapMonths > 0 && <div className="text-warn">เว้นการอ่าน {m.gapMonths} เดือน</div>}
                            {m.previousEstimated && <div className="text-warn">ครั้งก่อนเป็นค่าประมาณ (งวดก่อนมิเตอร์มีปัญหา)</div>}
                            <label className="flex items-center gap-1 font-semibold text-orange-700">
                              <input type="checkbox" name={`m_${m.meterId}_problem`} value="1" checked={s.problem} onChange={(e) => upd(m.meterId, { problem: e.target.checked, ...(e.target.checked ? { reset: false } : {}) })} disabled={disabled} />
                              มิเตอร์มีปัญหา
                            </label>
                            {s.problem && <div className="text-orange-700">กรอกหน่วยเดือนนี้เอง และระบุสาเหตุในช่อง “หมายเหตุงวด” ด้านล่าง</div>}
                            <label className="flex items-center gap-1">
                              <input type="checkbox" name={`m_${m.meterId}_reset`} value="1" checked={s.reset} onChange={(e) => upd(m.meterId, { reset: e.target.checked })} disabled={disabled || s.problem} />
                              เปลี่ยนมิเตอร์/รีเซ็ตเลข
                            </label>
                            {canOv(m) && (
                              <label className="flex items-center gap-1">
                                <input type="checkbox" name={`m_${m.meterId}_prevov`} value="1" checked={s.prevOv} onChange={(e) => upd(m.meterId, { prevOv: e.target.checked })} disabled={disabled} />
                                {p.isAdmin ? "แก้ครั้งก่อน (ผู้ดูแล)" : "แก้ครั้งก่อน (ใส่เลขหน้าเครื่องจริง)"}
                              </label>
                            )}
                            {m.hasReading && !locked && (
                              <label className="flex items-center gap-1 text-bad">
                                <input type="checkbox" name={`m_${m.meterId}_remove`} value="1" checked={s.remove} onChange={(e) => upd(m.meterId, { remove: e.target.checked })} />
                                ลบเลขอ่านงวดนี้
                              </label>
                            )}
                            {m.updatedBy && <div className="text-muted">แก้ล่าสุด: {m.updatedBy}</div>}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="whitespace-nowrap">{TOU_LABEL[k]}</td>
                    <td className="w-48">
                      {s.prevOv && canOv(m) ? (
                        <input name={`m_${m.meterId}_prev_${k}`} className="inp num border-amber-400" value={s.prev[k]} onChange={(e) => updTou(m.meterId, "prev", k, e.target.value)} />
                      ) : isFirstReading(m) && m.active ? (
                        <input
                          name={`m_${m.meterId}_init_${k}`}
                          className={`inp num ${ocrFlags[`${m.meterId}_${k}_init`] === "uncertain" || ocrFlags[`${m.meterId}_${k}_init`] === "unreadable" ? "border-amber-400 bg-amber-50" : ocrFlags[`${m.meterId}_${k}_init`] ? "border-green-400" : ""}`}
                          title="งวดแรก: เลขครั้งก่อนตามเอกสาร (บันทึกเป็นค่าเริ่มต้นมิเตอร์)"
                          inputMode="decimal"
                          value={s.init[k]}
                          onChange={(e) => updTou(m.meterId, "init", k, e.target.value)}
                          disabled={disabled}
                          placeholder="ครั้งก่อนตามเอกสาร"
                        />
                      ) : (
                        <div className="num px-2">{pv.previous ? kwh(pv.previous[k]) : "-"}</div>
                      )}
                    </td>
                    <td className="w-48">
                      {s.problem ? <div className="px-2 text-center text-xs text-orange-700">— ไม่มีเลขอ่าน —</div> : <input
                        name={`m_${m.meterId}_latest_${k}`}
                        className={`inp num ${u.negativeKeys.includes(k) ? "border-red-500 bg-red-50" : ocrFlags[`${m.meterId}_${k}`] === "uncertain" || ocrFlags[`${m.meterId}_${k}`] === "unreadable" ? "border-amber-400 bg-amber-50" : ocrFlags[`${m.meterId}_${k}`] === "ok" || ocrFlags[`${m.meterId}_${k}`] === "mismatch" ? "border-green-400" : ""}`}
                        title={ocrFlags[`${m.meterId}_${k}`] ? `จากการอ่านภาพ: ${{ ok: "อ่านได้ชัด", mismatch: "อ่านได้ชัด (แต่เลขครั้งก่อนในเอกสารไม่ตรงกับระบบ — ดูผลตรวจ)", uncertain: "ไม่มั่นใจ — ดูภาพแล้วแก้", unreadable: "อ่านไม่ได้ — กรอกเอง" }[ocrFlags[`${m.meterId}_${k}`]]}` : undefined}
                        inputMode="decimal"
                        value={s.latest[k]}
                        onChange={(e) => updTou(m.meterId, "latest", k, e.target.value)}
                        disabled={disabled}
                        placeholder={m.active ? "กรอกเลขสะสม" : ""}
                      />}
                    </td>
                    <td className="num">
                      {s.problem ? (
                        <input name={`m_${m.meterId}_manual_${k}`} className="inp num border-orange-400 bg-orange-50" inputMode="decimal" value={s.manual[k]} onChange={(e) => updTou(m.meterId, "manual", k, e.target.value)} disabled={disabled} placeholder="กรอกหน่วย (kWh)" />
                      ) : u.kwh ? kwh(u.kwh[k]) : "-"}
                    </td>
                  </tr>
                )),
                <tr key={m.meterId + "t"} className="total border-b-2 border-b-gray-300">
                  <td className="text-center">รวม</td>
                  <td className="num">{pv.previous ? kwh(pv.previous.on.plus(pv.previous.off).plus(pv.previous.hol)) : "-"}</td>
                  <td className="num">{s.problem ? "-" : toTou(s.latest) ? kwh(toTou(s.latest)!.on.plus(toTou(s.latest)!.off).plus(toTou(s.latest)!.hol)) : "-"}</td>
                  <td className="num">{u.kwh ? kwh(u.kwh.on.plus(u.kwh.off).plus(u.kwh.hol)) : "-"}</td>
                </tr>,
                s.reset && (
                  <tr key={m.meterId + "r"}>
                    <td colSpan={5} className="bg-amber-50">
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(["oldFinal", "newStart"] as const).map((f) => (
                          <div key={f}>
                            <div className="lbl">{f === "oldFinal" ? "เลขสุดท้ายของมิเตอร์เก่า (บังคับ)" : "เลขเริ่มของมิเตอร์ใหม่ (ว่าง = 0)"}</div>
                            <div className="flex gap-1">
                              {TOU_KEYS.map((k) => (
                                <input key={k} name={`m_${m.meterId}_${f.toLowerCase()}_${k}`} className="inp num" placeholder={k.toUpperCase()} value={s[f][k]} onChange={(e) => updTou(m.meterId, f, k, e.target.value)} disabled={disabled} />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </section>

      {/* ผลคำนวณ */}
      <section className="card overflow-x-auto p-4">
        <h2 className="mb-2 font-semibold">รายการคำนวณค่าจัดการพลังงาน (คำนวณอัตโนมัติ)</h2>
        <table className="tbl">
          <thead>
            <tr>
              <th>TOU Rate</th>
              <th>ปริมาณพลังงานไฟฟ้า (หน่วย)</th>
              <th>อัตราค่าไฟฟ้าปกติ<Help k="baseRate" /></th>
              <th>หักส่วนลด {r.discountPct ? pct(r.discountPct.on, 0) : ""}<Help k="paidRate" /></th>
              <th>ก่อนส่วนลด (บาท)<Help k="baseLine" /></th>
              <th>รวมเป็นเงิน (บาท) *ไม่รวม VAT<Help k="amountLine" /></th>
            </tr>
          </thead>
          <tbody>
            {TOU_KEYS.map((k) => (
              <tr key={k}>
                <td>{TOU_LABEL[k]}</td>
                <td className="num">{kwh(r.kwh[k])}</td>
                <td className="num">{p.baseRate ? p.baseRate[k] : "-"}</td>
                <td className="num">{p.paidRate ? p.paidRate[k] : "-"}</td>
                <td className="num">{baht(r.baseLines?.[k])}</td>
                <td className="num">{baht(r.amountLines?.[k])}</td>
              </tr>
            ))}
            <tr className="total">
              <td>รวม</td>
              <td className="num">{kwh(r.totalKwh)}</td>
              <td colSpan={2}></td>
              <td className="num">{baht(r.baseAmount)}</td>
              <td className="num">{baht(r.amount)}</td>
            </tr>
            <tr>
              <td colSpan={5}>ส่วนแบ่งค่าจัดการพลังงานให้ กฟภ. {p.share ? `${p.share.pea}%` : ""}<Help k="peaShare" /></td>
              <td className="num font-semibold">{baht(r.peaShare)}</td>
            </tr>
            <tr>
              <td colSpan={5}>ส่วนแบ่งค่าจัดการพลังงานให้บริษัทฯ {p.share ? `${p.share.company}%` : ""} (= ค่าจัดการ − ส่วน กฟภ.)<Help k="companyShare" /></td>
              <td className="num font-semibold">{baht(r.companyShare)}</td>
            </tr>
            {D(p.vatPct).gt(0) && (
              <>
                <tr className="text-muted">
                  <td colSpan={5}>ภาษีมูลค่าเพิ่ม {p.vatPct.replace(/\.0+$/, "")}% (ของค่าจัดการพลังงาน)<Help k="vat" /></td>
                  <td className="num">{baht(r.vat)}</td>
                </tr>
                <tr className="text-muted">
                  <td colSpan={5}>ค่าจัดการพลังงานรวมภาษีมูลค่าเพิ่ม<Help k="amountInclVat" /></td>
                  <td className="num">{baht(r.amountInclVat)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <table className="tbl">
            <thead>
              <tr>
                <th></th>
                <th>หน่วย/เดือน</th>
                <th>บาท/เดือน (ก่อนส่วนลด)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>ประมาณการ (ข้อเสนอโครงการ)<Help k="forecastMonth" /></td>
                <td className="num">{kwh(p.forecast?.kwh)}</td>
                <td className="num">{baht(p.forecast?.baht)}</td>
              </tr>
              <tr>
                <td>ผลิตได้จริง<Help k="actual" /></td>
                <td className="num">{r.metersComplete ? kwh(r.totalKwh) : "-"}</td>
                <td className="num">{baht(r.baseAmount)}</td>
              </tr>
              <tr className="total">
                <td>ส่วนต่าง ({pct(r.diffPct)})<Help k="diff" /></td>
                <td className="num">{kwh(r.diffKwh)}</td>
                <td className="num">{baht(r.diffBaht)}</td>
              </tr>
            </tbody>
          </table>
          <div className="space-y-2 text-sm">
            {r.companyCheck && (
              <div className={`rounded-md border p-3 ${r.companyCheck.amountMatch === false || r.companyCheck.kwhMatch === false ? "border-red-300 bg-red-50" : "border-green-300 bg-green-50"}`}>
                <div className="font-semibold">เทียบกับเอกสารบริษัท<Help k="companyCheck" /></div>
                {r.companyCheck.kwhMatch !== null && <div>หน่วยรวม: {r.companyCheck.kwhMatch ? "✓ ตรงกัน" : `✗ ต่าง ${kwh(r.companyCheck.kwhDiff)} หน่วย`}</div>}
                {r.companyCheck.amountMatch !== null && <div>ค่าจัดการ: {r.companyCheck.amountMatch ? "✓ ตรงกัน" : `✗ บริษัทเรียกเก็บต่าง ${baht(r.companyCheck.amountDiff)} บาท`}</div>}
              </div>
            )}
            {r.issues.length > 0 && (
              <ul className="space-y-1">
                {r.issues.map((i, idx) => (
                  <li key={idx} className={i.blocking ? "text-bad" : "text-warn"}>• {i.message}</li>
                ))}
              </ul>
            )}
            {lowProd && (
              <div className="rounded-md border border-orange-400 bg-orange-50 p-3 text-orange-900">
                <div className="font-semibold">⚠ ผลิตได้ต่ำกว่าปกติ — ควรติดตามและหาสาเหตุก่อนยืนยัน</div>
                <div>
                  ผลิตได้ {kwh(r.totalKwh)} หน่วย ต่ำกว่าค่าปกติ {kwh(lowProd.expected)} หน่วย ({pct(lowProd.pct)})
                  — คำนวณจาก {lowProd.kwp.toString()} kWp × {p.sunHours} ชม. × {lowProd.days} วัน
                </div>
                <div className="text-xs">ตรวจสาเหตุ เช่น มิเตอร์/อินเวอร์เตอร์ขัดข้อง ระบบหยุดซ่อม เมฆมากฝนตกต่อเนื่อง หรือเลขอ่านผิด แล้วบันทึกไว้ในช่อง “หมายเหตุงวด”</div>
              </div>
            )}
            {p.warnings.map((w, i) => (
              <div key={i} className="text-warn">• {w}</div>
            ))}
            {r.anomaly && (
              <div className="rounded-md border border-orange-300 bg-orange-50 p-3">
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" name="anomalyConfirmed" value="1" checked={anomalyConfirmed} onChange={(e) => setAnomalyConfirmed(e.target.checked)} disabled={locked} />
                  ยืนยันว่าค่าหน่วย{r.anomaly === "low" ? "ต่ำ" : "สูง"}ผิดปกตินี้ถูกต้อง
                </label>
                <input name="anomalyNote" className="inp mt-2" placeholder="เหตุผล (เช่น ระบบหยุดซ่อม)" defaultValue={p.bill.anomalyNote} disabled={locked} />
              </div>
            )}
            {!r.anomaly && anomalyConfirmed && <input type="hidden" name="anomalyConfirmed" value="1" />}
            {r.complete && r.issues.length === 0 && <div className="text-ok">✓ ข้อมูลครบ คำนวณได้</div>}
          </div>
        </div>
        <div className="mt-3">
          <label className="lbl">หมายเหตุงวด</label>
          <textarea name="billNote" className="inp" rows={2} defaultValue={p.bill.note} disabled={locked} />
        </div>
      </section>

      <div className="no-print sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-line bg-background/95 py-3">
        <button className="btn btn-primary" disabled={pending || locked}>{pending ? "กำลังบันทึก..." : "บันทึก"}</button>
        {!p.bill.verified ? (
          <button type="button" className="btn" disabled={vPending || !r.complete || p.readOnly} title={r.complete ? "" : "ต้องบันทึกให้ครบก่อน"} onClick={() => startV(async () => setVState(await setVerified(p.siteId, p.period, true)))}>
            ✓ ตรวจแล้ว (ล็อก)
          </button>
        ) : (
          p.canUnlock && (
            <button type="button" className="btn btn-danger" disabled={vPending} onClick={() => startV(async () => setVState(await setVerified(p.siteId, p.period, false)))}>
              ปลดล็อก
            </button>
          )
        )}
        {!p.readOnly && <BillActions
          siteId={p.siteId}
          period={p.period}
          isAdmin={p.canUnlock}
          verified={p.bill.verified}
          hasData={p.hasBill || p.meters.some((m) => m.hasReading)}
          cancelled={p.cancelled}
        />}
        {[state, vState].map((st, i) =>
          st ? (
            <div key={i} className={st.ok ? "text-sm text-ok" : "text-sm text-bad"}>
              {st.message}
              {st.errors?.map((e, j) => <div key={j}>• {e}</div>)}
            </div>
          ) : null,
        )}
      </div>
    </form>
  );
}

function safeD(s: string) {
  try {
    return D(clean(s));
  } catch {
    return null;
  }
}
