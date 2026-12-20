import type { Tou } from "./calc/billing";
import type { SiteEval } from "./service";
import { inputDate } from "./format";

export type TouS = { on: string; off: string; hol: string };
export const touS = (t: Tou | null): TouS | null => (t ? { on: t.on.toString(), off: t.off.toString(), hol: t.hol.toString() } : null);

/** ข้อมูลที่ส่งให้ฟอร์มกรอกเลขมิเตอร์ (client) */
export function readingFormProps(ev: SiteEval, thresholds: { lowPct: string; highPct: string }, vatPct: string, kwp: string | null = null, sunHours = 4) {
  return {
    period: ev.period,
    index: ev.index,
    totalPeriods: ev.totalPeriods,
    readDate: inputDate(ev.bill?.readDate ?? null),
    defaultReadDate: inputDate(ev.readDate),
    rangeStart: inputDate(ev.range.start),
    /** ขนาดติดตั้ง kWp (จริง ถ้าไม่มีใช้ตามสัญญา) ใช้เตือนเมื่อผลิตได้ต่ำกว่า kWp × 4 ชม. × จำนวนวัน */
    kwp,
    /** ชั่วโมงแดดต่อวันที่ใช้คำนวณค่าผลิตปกติ (ตั้งค่าโดยแอดมิน) */
    sunHours,
    meters: ev.meters.map((m) => ({
      meterId: m.meterId,
      meterNo: m.meterNo,
      name: m.name,
      active: m.active,
      hasReading: !!m.readingId,
      latest: touS(m.latest),
      previous: touS(m.previous),
      naturalPrevious: touS(m.naturalPrevious),
      previousSource: m.previousSource,
      previousPeriod: m.previousPeriod,
      gapMonths: m.gapMonths,
      isReset: m.isReset,
      isProblem: m.isProblem,
      previousEstimated: m.previousEstimated,
      usageKwh: touS(m.usage.kwh),
      oldFinal: touS(m.oldFinal),
      newStart: touS(m.newStart),
      note: m.note,
      updatedBy: m.updatedBy,
      updatedAt: m.updatedAt?.toISOString() ?? null,
    })),
    baseRate: touS(ev.baseRate),
    paidRate: touS(ev.paidRate),
    share: ev.share ? { pea: ev.share.pea.toString(), company: ev.share.company.toString() } : null,
    forecast: ev.forecast ? { kwh: ev.forecast.kwh?.toString() ?? null, baht: ev.forecast.baht?.toString() ?? null } : null,
    thresholds,
    vatPct,
    bill: {
      companyDocNo: ev.bill?.companyDocNo ?? "",
      issueDate: ev.bill?.issueDate ? ev.bill.issueDate.toISOString().slice(0, 10) : "",
      companyKwh: ev.bill?.companyKwh?.toString() ?? "",
      companyAmount: ev.bill?.companyAmount?.toString() ?? "",
      anomalyConfirmed: !!ev.bill?.anomalyConfirmed,
      anomalyNote: ev.bill?.anomalyNote ?? "",
      note: ev.bill?.note ?? "",
      verified: !!ev.bill?.verified,
      verifiedBy: ev.bill?.verifiedBy ?? "",
      verifiedAt: ev.bill?.verifiedAt?.toISOString() ?? null,
    },
    warnings: ev.warnings,
  };
}
export type ReadingFormProps = ReturnType<typeof readingFormProps>;
