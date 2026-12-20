/**
 * หัวตารางเอกสาร "สรุปค่าจัดการพลังงาน" (รูปแบบตายตัวตามเอกสารบริษัท)
 *
 * ค่าทุกช่องสร้างอัตโนมัติทุกเดือนจากข้อมูลโครงการ/สถานที่/งวด
 * ผู้ตรวจแก้รายช่องได้เฉพาะงวดที่มีปัญหา (เก็บใน bill.headerOverrides) — งวดถัดไปกลับเป็นค่าอัตโนมัติเอง
 * ไฟล์นี้ใช้ได้ทั้งฝั่งเซิร์ฟเวอร์และเบราว์เซอร์ (ไม่ import prisma)
 */
import { dateTH, periodLabelTH } from "./calc/period";

export const HEADER_FIELDS = [
  { key: "projectName", label: "ชื่อโครงการ" },
  { key: "contractNo", label: "เลขที่สัญญา" },
  { key: "contractLife", label: "อายุสัญญา" },
  { key: "serviceStart", label: "วันที่เริ่มให้บริการ" },
  { key: "feeMonth", label: "ค่าจัดการพลังงานเดือน" },
  { key: "periodNo", label: "งวดการจ่ายเงินที่" },
  { key: "tariffType", label: "ประเภทอัตรา" },
  { key: "readDate", label: "วันที่อ่านหน่วย" },
  { key: "shareRatio", label: "อัตราส่วนแบ่งค่าจัดการพลังงาน" },
  { key: "meterNos", label: "หมายเลขเครื่องวัด" },
] as const;
export type HeaderKey = (typeof HEADER_FIELDS)[number]["key"];
export type HeaderValues = Record<HeaderKey, string>;
export type HeaderOverrides = Partial<Record<HeaderKey, string>>;

export interface HeaderSource {
  projectFullName: string;
  projectName: string;
  contractNo: string;
  lifeYears: number;
  serviceStart: Date;
  period: string;
  index: number;
  totalPeriods: number;
  tariffType: string;
  readDate: Date | null;
  share: { pea: string; company: string } | null;
  meterNos: string[];
}

export const shareRatioText = (pea: string, company: string) => `การไฟฟ้าส่วนภูมิภาค : ${pea}% บริษัท : ${company}%`;
export const readDateText = (d: Date | null) => (d ? dateTH(d, true) : "-");

/** ค่าอัตโนมัติของงวด */
export function autoHeader(s: HeaderSource): HeaderValues {
  return {
    projectName: s.projectFullName || s.projectName,
    contractNo: s.contractNo || "-",
    contractLife: `${s.lifeYears} ปี ( ${s.lifeYears * 12} เดือน )`,
    serviceStart: dateTH(s.serviceStart, true),
    feeMonth: periodLabelTH(s.period, true),
    periodNo: `${s.index}/${s.totalPeriods}`,
    tariffType: s.tariffType || "-",
    readDate: readDateText(s.readDate),
    shareRatio: s.share ? shareRatioText(s.share.pea, s.share.company) : "-",
    meterNos: s.meterNos.join(", ") || "-",
  };
}

/** อ่านค่าที่แก้ไว้จาก JSON ในฐานข้อมูล (กันค่าแปลก ๆ) */
export function parseOverrides(json: unknown): HeaderOverrides {
  const out: HeaderOverrides = {};
  if (!json || typeof json !== "object") return out;
  for (const f of HEADER_FIELDS) {
    const v = (json as Record<string, unknown>)[f.key];
    if (typeof v === "string" && v.trim()) out[f.key] = v;
  }
  return out;
}

export const effectiveHeader = (auto: HeaderValues, ov: HeaderOverrides): HeaderValues =>
  Object.fromEntries(HEADER_FIELDS.map((f) => [f.key, ov[f.key] ?? auto[f.key]])) as HeaderValues;
