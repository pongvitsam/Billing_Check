import type { BillDocResult } from "./billDocument";
import { periodLabelTH, periodOfReadDate, type Period } from "@/lib/calc/period";

export interface WrongPeriod {
  docPeriod: Period | null;
  docPeriodNo: string | null;
  message: string;
}

/**
 * ตรวจว่าเอกสารที่วางเป็นของงวดที่กำลังตรวจหรือไม่ (กันวางไฟล์ผิดเดือน)
 *  - เดือนของเอกสาร = เดือนของ (วันที่อ่านหน่วย − 1 วัน) จากช่วงเวลาที่อ่านหน่วยในเอกสาร
 *  - งวดที่ n/N: เชื่อเมื่ออ่านจาก PDF ที่มีข้อความ (ภาพ OCR อาจอ่านเลขงวดพลาด)
 * คืน null = ตรงงวด (หรือข้อมูลไม่พอจะบอกได้)
 */
export function checkDocPeriod(doc: BillDocResult, period: Period, periodNo: string): WrongPeriod | null {
  const docPeriod = doc.readDate ? periodOfReadDate(new Date(doc.readDate + "T00:00:00Z")) : null;
  const docN = doc.header.periodNo?.split("/")[0] ?? null;
  const expN = periodNo.split("/")[0];
  const monthWrong = !!docPeriod && docPeriod !== period;
  const noWrong = !!doc.exact && !!docN && docN !== expN;
  if (!monthWrong && !noWrong) return null;
  const docTxt = [docPeriod ? periodLabelTH(docPeriod, true) : null, doc.header.periodNo ? `งวด ${doc.header.periodNo}` : null].filter(Boolean).join(" · ");
  return {
    docPeriod,
    docPeriodNo: doc.header.periodNo ?? null,
    message: `เอกสารนี้เป็นของ ${docTxt || "งวดอื่น"} แต่กำลังตรวจ ${periodLabelTH(period, true)} · งวด ${periodNo}`,
  };
}
