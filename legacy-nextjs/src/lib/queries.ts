import "server-only";
import { prisma } from "./prisma";
import { currentPeriod } from "./service";
import { isValidPeriod, shiftPeriod } from "./calc/period";

export async function pickerProjects() {
  const projects = await prisma.project.findMany({
    orderBy: { code: "asc" },
    include: { sites: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, active: true } } },
  });
  return projects.map((p) => ({ id: p.id, name: p.name, sites: p.sites.map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (ปิดใช้งาน)` })) }));
}

/** อ่าน project/site/period จาก query string พร้อมค่าเริ่มต้น */
/** งวดล่าสุดที่มีข้อมูล (บิลหรือเลขอ่าน) ของสถานที่ / ทั้งโครงการ */
async function latestDataPeriod(where: { siteId?: string; projectId?: string }) {
  const siteWhere = where.siteId ? { id: where.siteId } : { projectId: where.projectId };
  const [b, r] = await Promise.all([
    prisma.bill.findFirst({ where: { site: siteWhere, OR: [{ readDate: { not: null } }, { companyAmount: { not: null } }] }, orderBy: { period: "desc" }, select: { period: true } }),
    prisma.reading.findFirst({ where: { meter: { site: siteWhere } }, orderBy: { period: "desc" }, select: { period: true } }),
  ]);
  const ps = [b?.period, r?.period].filter((x): x is string => !!x).sort();
  return ps.at(-1) ?? null;
}

/**
 * งวดเริ่มต้นเมื่อไม่ได้เลือกงวดใน URL
 *  - "next" (หน้ากรอกเลข): งวดถัดจากงวดล่าสุดที่มีข้อมูล · ยังไม่มีข้อมูล = งวดที่ 1 ของสถานที่ (เช่น เริ่ม 1 มิ.ย. → มิ.ย.)
 *  - "latest" (ใบสรุป/สรุป/ภาพรวม): งวดล่าสุดที่มีข้อมูล · ยังไม่มี = งวดที่ 1
 */
async function defaultPeriod(mode: "next" | "latest", projectId?: string, siteId?: string) {
  if (!projectId && !siteId) return currentPeriod();
  const last = await latestDataPeriod(siteId ? { siteId } : { projectId });
  const first = siteId
    ? (await prisma.site.findUnique({ where: { id: siteId }, select: { firstPeriod: true } }))?.firstPeriod
    : (await prisma.site.findFirst({ where: { projectId }, orderBy: { firstPeriod: "asc" }, select: { firstPeriod: true } }))?.firstPeriod;
  const now = currentPeriod();
  let p = last ? (mode === "next" ? shiftPeriod(last, 1) : last) : first ?? now;
  if (first && p < first) p = first;
  return p;
}

export async function resolveSelection(sp: Record<string, string | string[] | undefined>, mode: "next" | "latest" = "latest") {
  const projects = await pickerProjects();
  const q = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  let siteId = q("site");
  let projectId = q("project");
  if (siteId && !projectId) projectId = projects.find((p) => p.sites.some((s) => s.id === siteId))?.id;
  if (!projectId && projects.length) projectId = projects[0].id;
  const proj = projects.find((p) => p.id === projectId);
  if (siteId && !proj?.sites.some((s) => s.id === siteId)) siteId = undefined;
  // โครงการสถานที่เดียว (ไม่ใช่ nationwide) → เลือกสถานที่ให้เลย ไม่ต้องเลือกเอง
  if (!siteId && proj?.sites.length === 1) siteId = proj.sites[0].id;
  const p = q("period");
  const period = p && isValidPeriod(p) ? p : await defaultPeriod(mode, projectId, siteId);
  return { projects, projectId, siteId, period };
}
