"use server";

import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { encryptSession, SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/session";
import { audit } from "@/lib/auth";

export async function login(_prev: { error?: string } | undefined, form: FormData) {
  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  const u = await prisma.user.findUnique({ where: { username } });
  if (!u || !u.active || !(await bcrypt.compare(password, u.passwordHash))) {
    return { error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" };
  }
  const token = await encryptSession({ userId: u.id, username: u.username, displayName: u.displayName, role: u.role });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  await audit({ userId: u.id, username: u.username, displayName: u.displayName, role: u.role }, "user", u.id, "login", "เข้าสู่ระบบ");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
