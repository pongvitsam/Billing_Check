import { jwtVerify, SignJWT } from "jose";

export type SessionRole = "ADMIN" | "USER" | "VIEWER";
export interface SessionPayload {
  userId: string;
  username: string;
  displayName: string;
  role: SessionRole;
  /** แผนก (ไม่เก็บใน cookie — อ่านจากฐานข้อมูลทุกครั้งใน getSession) */
  department?: string;
}

export const SESSION_COOKIE = "bc_session";
const MAX_AGE_SEC = 60 * 60 * 12;

function key() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("ต้องตั้งค่า AUTH_SECRET (อย่างน้อย 32 ตัวอักษร) ในไฟล์ .env");
  return new TextEncoder().encode(s);
}

export async function encryptSession(p: SessionPayload): Promise<string> {
  return new SignJWT({ ...p })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SEC}s`)
    .sign(key());
}

export async function decryptSession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

export const SESSION_MAX_AGE = MAX_AGE_SEC;
