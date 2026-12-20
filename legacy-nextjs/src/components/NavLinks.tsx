"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "ภาพรวม", exact: true },
  { href: "/readings", label: "กรอกเลขมิเตอร์" },
  { href: "/report", label: "ใบสรุปรายเดือน" },
  { href: "/summary", label: "สรุปรายโครงการ" },
  { href: "/forecast", label: "ประมาณการ 20/25 ปี" },
  { href: "/projects", label: "โครงการ / สถานที่" },
  { href: "/import", label: "นำเข้า / ส่งออก Excel" },
];
const ADMIN = [
  { href: "/users", label: "ผู้ใช้งาน" },
  { href: "/audit", label: "ประวัติการแก้ไข" },
  { href: "/settings", label: "ตั้งค่า" },
];

export function NavLinks({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const item = (i: { href: string; label: string; exact?: boolean }) => {
    const active = i.exact ? path === i.href : path === i.href || path.startsWith(i.href + "/");
    return (
      <Link
        key={i.href}
        href={i.href}
        className={`block rounded-md px-3 py-2 text-sm ${active ? "bg-brand-soft font-semibold text-brand" : "hover:bg-gray-100"}`}
      >
        {i.label}
      </Link>
    );
  };
  return (
    <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
      {ITEMS.map(item)}
      {isAdmin && (
        <>
          <div className="px-3 pb-1 pt-4 text-xs font-semibold text-muted">ผู้ดูแลระบบ</div>
          {ADMIN.map(item)}
        </>
      )}
    </nav>
  );
}
