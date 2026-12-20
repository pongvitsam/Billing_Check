import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth";

const PAGE = 100;

export default async function AuditPage(props: PageProps<"/audit">) {
  await requireAdmin();
  const sp = await props.searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const entity = typeof sp.entity === "string" ? sp.entity : "";
  const q = typeof sp.q === "string" ? sp.q : "";
  const where = {
    ...(entity ? { entity } : {}),
    ...(q ? { OR: [{ detail: { contains: q, mode: "insensitive" as const } }, { username: { contains: q } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { at: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    prisma.auditLog.count({ where }),
  ]);
  const qs = (p: number) => `/audit?${new URLSearchParams({ ...(entity ? { entity } : {}), ...(q ? { q } : {}), page: String(p) })}`;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">ประวัติการแก้ไข (audit log)</h1>
      <form className="no-print flex flex-wrap items-end gap-2">
        <div>
          <label className="lbl">ประเภท</label>
          <select name="entity" defaultValue={entity} className="inp">
            <option value="">ทั้งหมด</option>
            <option value="reading">เลขอ่านมิเตอร์</option>
            <option value="bill">ข้อมูลงวด</option>
            <option value="meter">มิเตอร์</option>
            <option value="site">สถานที่</option>
            <option value="project">โครงการ</option>
            <option value="project_rate">เรทจ่ายจริง</option>
            <option value="project_term">ส่วนแบ่ง</option>
            <option value="tariff">เรทฐาน</option>
            <option value="forecast_year">ประมาณการ</option>
            <option value="import">นำเข้า</option>
            <option value="user">ผู้ใช้</option>
          </select>
        </div>
        <div>
          <label className="lbl">ค้นหา (รายละเอียด / ผู้ใช้ / เลขมิเตอร์)</label>
          <input name="q" defaultValue={q} className="inp w-72" />
        </div>
        <button className="btn">ค้นหา</button>
      </form>
      <div className="card overflow-x-auto p-4">
        <div className="mb-2 text-sm text-muted">ทั้งหมด {total} รายการ</div>
        <table className="tbl">
          <thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>รายละเอียด</th><th>ค่าเดิม</th><th>ค่าใหม่</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{r.at.toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</td>
                <td>{r.username}</td>
                <td className="whitespace-nowrap">{r.entity}/{r.action}</td>
                <td>{r.detail}</td>
                <td className="max-w-xs"><Json v={r.oldValue} /></td>
                <td className="max-w-xs"><Json v={r.newValue} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex gap-2">
          {page > 1 && <Link className="btn" href={qs(page - 1)}>‹ ก่อนหน้า</Link>}
          {page * PAGE < total && <Link className="btn" href={qs(page + 1)}>ถัดไป ›</Link>}
        </div>
      </div>
    </div>
  );
}

function Json({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-muted">-</span>;
  const s = JSON.stringify(v);
  return (
    <details>
      <summary className="cursor-pointer truncate text-xs">{s.slice(0, 60)}{s.length > 60 ? "…" : ""}</summary>
      <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(v, null, 1)}</pre>
    </details>
  );
}
