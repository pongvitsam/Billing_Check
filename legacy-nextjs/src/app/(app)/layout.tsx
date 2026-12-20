import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { logout } from "../login/actions";
import { NavLinks } from "@/components/NavLinks";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const userBox = (
    <div className="text-sm">
      <div className="font-medium">{user.displayName}</div>
      <div className="text-xs text-muted">{isAdmin ? "ผู้ดูแลระบบ" : user.role === "VIEWER" ? "Viewer (ดูอย่างเดียว)" : "ผู้ใช้งาน"} · {user.username}</div>
      <div className="mt-2 flex gap-3">
        <Link href="/account" className="text-xs text-brand hover:underline">เปลี่ยนรหัสผ่าน</Link>
        <form action={logout}>
          <button className="text-xs text-bad hover:underline">ออกจากระบบ</button>
        </form>
      </div>
    </div>
  );
  return (
    <div className="lg:flex lg:min-h-screen">
      {/* จอเล็ก: แถบบน + เมนูพับ */}
      <header className="no-print sticky top-0 z-20 border-b border-line bg-white lg:hidden">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
            <span className="font-bold text-brand">Billing Check</span>
            <span className="btn px-3 py-1 text-sm">เมนู</span>
          </summary>
          <div className="max-h-[75vh] overflow-y-auto border-t border-line">
            <NavLinks isAdmin={isAdmin} />
            <div className="border-t border-line p-4">{userBox}</div>
          </div>
        </details>
      </header>

      {/* จอใหญ่: แถบข้าง */}
      <aside className="no-print sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-line bg-white lg:flex">
        <Link href="/" className="border-b border-line px-4 py-4">
          <div className="text-lg font-bold text-brand">Billing Check</div>
          <div className="text-xs text-muted">ตรวจค่าจัดการพลังงาน</div>
        </Link>
        <NavLinks isAdmin={isAdmin} />
        <div className="mt-auto border-t border-line p-4">{userBox}</div>
      </aside>
      <main className="min-w-0 flex-1 p-4 lg:p-6">{children}</main>
    </div>
  );
}
