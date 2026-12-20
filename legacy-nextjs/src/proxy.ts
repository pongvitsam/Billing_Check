import { NextResponse, type NextRequest } from "next/server";
import { decryptSession, SESSION_COOKIE } from "@/lib/session";

/** ทุกหน้าต้องล็อกอิน ยกเว้น /login */
export default async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const session = await decryptSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (path === "/login") {
    if (session) return NextResponse.redirect(new URL("/", req.nextUrl));
    return NextResponse.next();
  }
  if (!session) {
    const url = new URL("/login", req.nextUrl);
    if (path !== "/") url.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
