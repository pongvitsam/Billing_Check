/** หน้าใบสรุปรายเดือน — n คือรหัสหน้า (คงเดิมตามที่บันทึกใน hiddenReportPages) ส่วนลำดับแสดงตามตำแหน่งในอาร์เรย์นี้: ข้อมูลเลขอ่านมิเตอร์สะสม (n=4) อยู่หน้าหลังสุด — โครงการปิดบางหน้าได้ ให้จำนวน/ลำดับหน้าตรงกับไฟล์ที่ได้รับ */
export const REPORT_PAGES = [
  { n: 1, label: "หนังสือยืนยันค่าจัดการพลังงาน (สำหรับ กฟภ.)", detail: false },
  { n: 2, label: "สรุปค่าจัดการพลังงาน (สำหรับผู้รับบริการ)", detail: false },
  { n: 3, label: "ใบสรุปรายละเอียด — ภาพรวม/รหัสหมายเหตุ", detail: true },
  { n: 5, label: "รายละเอียดตามเครื่องวัดพลังงาน (แยกรายมิเตอร์)", detail: true },
  { n: 6, label: "สถิติรายเดือน + ย้อนหลัง", detail: true },
  { n: 7, label: "ตารางเปรียบเทียบประมาณการ", detail: true },
  { n: 4, label: "ข้อมูลเลขอ่านมิเตอร์สะสม (ภาพโปรแกรม CEWE)", detail: true },
] as const;

export type MeterLayout = "per_meter" | "combined";

/** หน้าที่แสดง + เลขหน้าใหม่ (เลขหน้าในไฟล์ / เลขหน้า "x/y" ของชุดใบสรุปรายละเอียด) */
export function visiblePages(hidden: readonly number[] | null | undefined) {
  const hide = new Set(hidden ?? []);
  const shown = REPORT_PAGES.filter((p) => !hide.has(p.n));
  const detail = shown.filter((p) => p.detail);
  return {
    pages: shown.map((p, i) => ({
      ...p,
      no: i + 1,
      sub: p.detail ? detail.findIndex((d) => d.n === p.n) + 1 : undefined,
    })),
    total: shown.length,
    detailTotal: detail.length,
    has: (n: number) => !hide.has(n),
  };
}
