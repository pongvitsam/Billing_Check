"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { audit, canEditDepartment, requireWriter } from "@/lib/auth";
import { parseWorkbook, validateRows, type ImportRow, type PreviewRow } from "@/lib/importer";

export type PreviewState = { ok: boolean; errors?: string[]; rows?: PreviewRow[]; fileName?: string; message?: string } | undefined;

export async function previewImport(_: PreviewState, f: FormData): Promise<PreviewState> {
  const user = await requireWriter();
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, errors: ["เลือกไฟล์ .xlsx"] };
  if (file.size > 10 * 1024 * 1024) return { ok: false, errors: ["ไฟล์ใหญ่เกิน 10MB"] };
  try {
    const rows = await parseWorkbook(await file.arrayBuffer());
    if (!rows.length) return { ok: false, errors: ["ไม่พบข้อมูลในชีตแรก (แถวที่ 2 เป็นต้นไป)"] };
    if (rows.length > 5000) return { ok: false, errors: ["นำเข้าได้ครั้งละไม่เกิน 5,000 แถว"] };
    return { ok: true, rows: await validateRows(rows, { canOverrideLock: (dept) => canEditDepartment(user, dept) }), fileName: file.name };
  } catch (e) {
    return { ok: false, errors: [`อ่านไฟล์ไม่ได้: ${(e as Error).message}`] };
  }
}

/** บันทึกเฉพาะแถวที่ผ่านการตรวจ (ตรวจซ้ำฝั่งเซิร์ฟเวอร์ก่อนเขียน) */
export async function commitImport(rowsJson: string, allowOverwrite: boolean, fileName: string): Promise<PreviewState> {
  const user = await requireWriter();
  const input: ImportRow[] = JSON.parse(rowsJson);
  const checked = await validateRows(input, { canOverrideLock: (dept) => canEditDepartment(user, dept) });
  const good = checked.filter((r) => r.status === "ok" || (r.status === "warn" && allowOverwrite));
  if (!good.length) return { ok: false, errors: ["ไม่มีแถวที่บันทึกได้"], rows: checked, fileName };

  const meters = await prisma.meter.findMany({ where: { meterNo: { in: [...new Set(good.map((r) => r.meterNo))] } } });
  const byNo = new Map(meters.map((m) => [m.meterNo, m]));
  const billDone = new Set<string>();
  await prisma.$transaction(async (tx) => {
    for (const r of good) {
      const m = byNo.get(r.meterNo)!;
      const data = { onPeak: r.on, offPeak: r.off, holiday: r.hol, updatedBy: user.username, note: `นำเข้าจาก ${fileName}` };
      await tx.reading.upsert({
        where: { meterId_period: { meterId: m.id, period: r.period } },
        update: data,
        create: { ...data, meterId: m.id, period: r.period, createdBy: user.username },
      });
      const key = `${m.siteId}|${r.period}`;
      if (billDone.has(key)) continue;
      billDone.add(key);
      const bill = {
        ...(r.readDate ? { readDate: new Date(r.readDate + "T00:00:00Z") } : {}),
        ...(r.docNo ? { companyDocNo: r.docNo } : {}),
        ...(r.companyKwh ? { companyKwh: r.companyKwh } : {}),
        ...(r.companyAmount ? { companyAmount: r.companyAmount } : {}),
        updatedBy: user.username,
      };
      await tx.bill.upsert({ where: { siteId_period: { siteId: m.siteId, period: r.period } }, update: bill, create: { siteId: m.siteId, period: r.period, ...bill } });
    }
  });
  await audit(user, "import", fileName, "commit", `นำเข้าเลขอ่าน ${good.length} แถว จาก ${fileName}`, null, good.map((r) => ({ meterNo: r.meterNo, period: r.period, on: r.on, off: r.off, hol: r.hol, overwrite: r.overwrite })));
  revalidatePath("/", "layout");
  return { ok: true, message: `บันทึกแล้ว ${good.length} แถว (ข้าม ${checked.length - good.length} แถว)`, rows: await validateRows(input, { canOverrideLock: (dept) => canEditDepartment(user, dept) }), fileName };
}
