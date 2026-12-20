"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { audit, requireAdmin, requireUser } from "@/lib/auth";
import { LETTERHEAD_KEYS, MAX_LOGO_BYTES } from "@/lib/letterhead";
import type { ActionResult } from "@/components/ActionForm";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveUser(_: ActionResult, f: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = s(f, "id");
  const username = s(f, "username").toLowerCase();
  const password = s(f, "password");
  const department = s(f, "department");
  const roleIn = s(f, "role");
  const role = roleIn === "ADMIN" ? "ADMIN" : roleIn === "VIEWER" ? "VIEWER" : "USER";
  const active = f.get("active") === "1";
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return { ok: false, errors: ["ชื่อผู้ใช้ 3-32 ตัว (a-z 0-9 . _ -)"] };
  if (!id && !password) return { ok: false, errors: ["กรุณากรอกรหัสผ่าน"] };
  if (id === admin.userId && (role !== "ADMIN" || !active)) return { ok: false, errors: ["ไม่สามารถลดสิทธิ์/ปิดบัญชีของตัวเองได้"] };
  const data = {
    username,
    displayName: s(f, "displayName") || username,
    role: role as "ADMIN" | "USER" | "VIEWER",
    department,
    active,
    ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
  };
  const dup = await prisma.user.findFirst({ where: { username, NOT: id ? { id } : undefined } });
  if (dup) return { ok: false, errors: ["ชื่อผู้ใช้ซ้ำ"] };
  const u = id ? await prisma.user.update({ where: { id }, data }) : await prisma.user.create({ data: { ...data, passwordHash: data.passwordHash! } });
  await audit(admin, "user", u.id, id ? "update" : "create", `${id ? "แก้ไข" : "เพิ่ม"}ผู้ใช้ ${username} (${role})${password ? " + ตั้งรหัสผ่าน" : ""}`);
  revalidatePath("/users");
  return { ok: true, message: "บันทึกผู้ใช้แล้ว" };
}

export async function changeOwnPassword(_: ActionResult, f: FormData): Promise<ActionResult> {
  const me = await requireUser();
  const u = await prisma.user.findUniqueOrThrow({ where: { id: me.userId } });
  if (!(await bcrypt.compare(s(f, "current"), u.passwordHash))) return { ok: false, errors: ["รหัสผ่านปัจจุบันไม่ถูกต้อง"] };
  const pw = s(f, "password");
  if (!pw) return { ok: false, errors: ["กรุณากรอกรหัสผ่านใหม่"] };
  if (pw !== s(f, "confirm")) return { ok: false, errors: ["ยืนยันรหัสผ่านไม่ตรงกัน"] };
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(pw, 10) } });
  await audit(me, "user", u.id, "password", "เปลี่ยนรหัสผ่านตัวเอง");
  return { ok: true, message: "เปลี่ยนรหัสผ่านแล้ว" };
}

export async function saveSettings(_: ActionResult, f: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const low = Number(s(f, "anomaly_low_pct"));
  const high = Number(s(f, "anomaly_high_pct"));
  if (!(low >= 0 && low < 100 && high > 100)) return { ok: false, errors: ["เกณฑ์ต่ำต้อง 0-99 และเกณฑ์สูงต้องมากกว่า 100"] };
  for (const [key, value] of [["anomaly_low_pct", String(low)], ["anomaly_high_pct", String(high)]])
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  await audit(admin, "settings", "anomaly", "update", `เกณฑ์ค่าผิดปกติ ต่ำกว่า ${low}% / สูงกว่า ${high}%`);
  revalidatePath("/", "layout");
  return { ok: true, message: "บันทึกแล้ว" };
}

export async function saveSunHours(_: ActionResult, f: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const v = Number(s(f, "peak_sun_hours"));
  if (!(v > 0 && v <= 24)) return { ok: false, errors: ["ชั่วโมงแดดต่อวันต้องมากกว่า 0 และไม่เกิน 24"] };
  await prisma.setting.upsert({ where: { key: "peak_sun_hours" }, update: { value: String(v) }, create: { key: "peak_sun_hours", value: String(v) } });
  await audit(admin, "settings", "peak_sun_hours", "update", `ชั่วโมงแดดต่อวัน ${v} ชม.`);
  revalidatePath("/", "layout");
  return { ok: true, message: "บันทึกแล้ว" };
}

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** หัวกระดาษใบสรุป: ข้อมูลบริษัท + โลโก้ (อัปโหลดใหม่ / ลบ) */
export async function saveLetterhead(_: ActionResult, f: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const errors: string[] = [];
  const put = (key: string, value: string) => prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  const logos: [string, string, string][] = [
    [LETTERHEAD_KEYS.company, "logoCompany", "โลโก้บริษัท"],
    [LETTERHEAD_KEYS.pea, "logoPea", "โลโก้ กฟภ."],
  ];
  const updates: [string, string][] = [[LETTERHEAD_KEYS.info, String(f.get("companyInfo") ?? "").trim()]];
  for (const [key, field, label] of logos) {
    if (f.get(`${field}_remove`) === "1") updates.push([key, ""]);
    const file = f.get(field);
    if (file instanceof File && file.size > 0) {
      if (!LOGO_TYPES.includes(file.type)) errors.push(`${label}: ต้องเป็นไฟล์ PNG / JPG / WEBP`);
      else if (file.size > MAX_LOGO_BYTES) errors.push(`${label}: ไฟล์ใหญ่เกิน ${MAX_LOGO_BYTES / 1024} KB`);
      else updates.push([key, `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`]);
    }
  }
  if (errors.length) return { ok: false, errors };
  for (const [k, v] of updates) await put(k, v);
  await audit(admin, "settings", "letterhead", "update", "แก้หัวกระดาษใบสรุป (ข้อมูลบริษัท/โลโก้)");
  revalidatePath("/", "layout");
  return { ok: true, message: "บันทึกหัวกระดาษแล้ว" };
}
