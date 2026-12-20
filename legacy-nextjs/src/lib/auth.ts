import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { decryptSession, SESSION_COOKIE, type SessionPayload } from "./session";
import { prisma } from "./prisma";

export async function getSession(): Promise<SessionPayload | null> {
  const c = (await cookies()).get(SESSION_COOKIE)?.value;
  const s = await decryptSession(c);
  if (!s) return null;
  // ตรวจว่าผู้ใช้ยังใช้งานอยู่ และใช้สิทธิ์ล่าสุดจากฐานข้อมูล
  const u = await prisma.user.findUnique({ where: { id: s.userId } });
  if (!u || !u.active) return null;
  return { userId: u.id, username: u.username, displayName: u.displayName, role: u.role, department: u.department };
}

export async function requireUser(): Promise<SessionPayload> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

/** รายชื่อแผนกที่มีอยู่แล้ว (จากผู้ใช้และโครงการ) ไว้ให้เลือกใน dropdown */
export async function listDepartments(): Promise<string[]> {
  const [u, p] = await Promise.all([
    prisma.user.findMany({ distinct: ["department"], select: { department: true } }),
    prisma.project.findMany({ distinct: ["department"], select: { department: true } }),
  ]);
  return [...new Set([...u, ...p].map((x) => x.department.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "th"));
}

/** ผู้ที่มีสิทธิ์เขียน/แก้ข้อมูล — บัญชี Viewer (ดูอย่างเดียว) ถูกปฏิเสธ */
export async function requireWriter(): Promise<SessionPayload> {
  const s = await requireUser();
  if (s.role === "VIEWER") throw new Error("บัญชี Viewer ดูข้อมูลได้อย่างเดียว ไม่สามารถแก้ไขได้");
  return s;
}

export async function requireAdmin(): Promise<SessionPayload> {
  const s = await requireUser();
  if (s.role !== "ADMIN") throw new Error("ต้องเป็นผู้ดูแลระบบ (ADMIN) เท่านั้น");
  return s;
}

/** แอดมินแก้ได้ทุกโครงการ · ผู้ใช้แก้ได้เฉพาะโครงการที่แผนกตรงกัน (แผนกว่าง = ไม่ตรงกับใคร) */
export function canEditDepartment(s: SessionPayload | null, projectDepartment: string): boolean {
  if (!s || s.role === "VIEWER") return false;
  if (s.role === "ADMIN") return true;
  const d = (s.department ?? "").trim();
  return d !== "" && d === projectDepartment.trim();
}

export async function canEditProjectId(s: SessionPayload | null, projectId: string): Promise<boolean> {
  if (!s || s.role === "VIEWER") return false;
  if (s.role === "ADMIN") return true;
  const p = await prisma.project.findUnique({ where: { id: projectId }, select: { department: true } });
  return !!p && canEditDepartment(s, p.department);
}

export async function requireProjectEditor(projectId: string): Promise<SessionPayload> {
  const s = await requireWriter();
  if (!(await canEditProjectId(s, projectId))) throw new Error("ไม่มีสิทธิ์แก้ไขโครงการนี้ (ต้องเป็นแอดมินหรืออยู่แผนกเดียวกับโครงการ)");
  return s;
}

export async function requireSiteEditor(siteId: string): Promise<SessionPayload> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { projectId: true } });
  if (!site) throw new Error("ไม่พบสถานที่");
  return requireProjectEditor(site.projectId);
}

export async function audit(
  s: SessionPayload | null,
  entity: string,
  entityId: string,
  action: string,
  detail: string,
  oldValue?: unknown,
  newValue?: unknown,
) {
  await prisma.auditLog.create({
    data: {
      userId: s?.userId ?? null,
      username: s?.username ?? "system",
      entity,
      entityId,
      action,
      detail,
      oldValue: oldValue === undefined ? undefined : JSON.parse(JSON.stringify(oldValue)),
      newValue: newValue === undefined ? undefined : JSON.parse(JSON.stringify(newValue)),
    },
  });
}
