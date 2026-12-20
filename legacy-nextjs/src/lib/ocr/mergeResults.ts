import type { BillDocResult, RowStatus, Tk } from "./billDocument";

const RANK: Record<RowStatus, number> = { ok: 3, mismatch: 2, uncertain: 1, unreadable: 0 };
const TOU: Tk[] = ["on", "off", "hol"];

/** OCR หลายรอบ (ตั้งค่าภาพต่างกัน) แล้วเลือกผลที่ยืนยันได้ดีที่สุดของแต่ละค่า */
export function mergeResults(results: BillDocResult[]): BillDocResult {
  const best = structuredClone(results[0]);
  for (const r of results.slice(1)) {
    best.rangeStart ??= r.rangeStart;
    best.rangeEnd ??= r.rangeEnd;
    best.readDate ??= r.readDate;
    for (const k of ["contractNo", "periodNo", "contractMonths", "tariff", "peaPct", "coPct", "contractYears", "serviceStart", "feeMonth", "readDateText", "docNo", "issueDate"] as const) best.header[k] ??= r.header[k] ?? null;
    if (!best.header.meterNos.length) best.header.meterNos = r.header.meterNos;
    for (const row of r.compRows ?? []) if (!(best.compRows ?? []).some((x) => x.index === row.index && !!x.rel === !!row.rel)) (best.compRows ??= []).push(row);
    for (const m of r.meters) {
      const bm = best.meters.find((x) => x.meterNo === m.meterNo);
      if (!bm) {
        best.meters.push(m);
        continue;
      }
      m.rows.forEach((row, i) => {
        if (RANK[row.status] > RANK[bm.rows[i].status]) bm.rows[i] = row;
      });
      if (m.total && (!bm.total || (!bm.total.selfConsistent && m.total.selfConsistent))) bm.total = m.total;
    }
    // ค่าในตารางคำนวณ: เอาค่าจากรอบที่อ่านได้ (คู่กับข้อความดิบของรอบนั้น)
    for (const t of TOU)
      for (const f of ["kwh", "amount", "baseRate", "paidRate"] as const)
        if (best.calc[f][t] === null && r.calc[f][t] !== null) {
          best.calc[f][t] = r.calc[f][t];
          best.calc.raw[f][t] = r.calc.raw[f][t];
        }
    if (best.calc.totalCheck !== "ok" && r.calc.totalCheck === "ok") {
      best.calc.total = r.calc.total;
      best.calc.raw.total = r.calc.raw.total;
      best.calc.totalCheck = "ok";
    }
    for (const f of ["total", "pea", "company"] as const)
      if (best.calc[f] === null && r.calc[f] !== null) {
        best.calc[f] = r.calc[f];
        best.calc.raw[f] = r.calc.raw[f];
      }
  }
  best.warnings = results.every((r) => r.warnings.length) ? results[0].warnings : [];
  return best;
}
