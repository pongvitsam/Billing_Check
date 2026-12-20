import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export default async function ProjectsPage() {
  const session = await getSession();
  const isAdmin = session?.role === "ADMIN";
  const projects = await prisma.project.findMany({
    orderBy: { code: "asc" },
    include: { sites: { include: { _count: { select: { meters: true } } } } },
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">โครงการ / สถานที่ / มิเตอร์</h1>
        {session?.role !== "VIEWER" && <Link className="btn btn-primary" href="/projects/new">+ สร้างโครงการใหม่</Link>}
      </div>
      <div className="card overflow-x-auto p-4">
        <table className="tbl">
          <thead>
            <tr>
              <th>รหัส</th>
              <th>ชื่อโครงการ</th>
              <th>ประเภท</th>
              <th>บริษัท</th>
              <th>เลขที่สัญญา</th>
              <th>อายุ</th>
              <th>สถานที่</th>
              <th>มิเตอร์</th>
              <th>ระยะ / phase</th>
              <th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td>{p.code}</td>
                <td>
                  <Link href={`/projects/${p.id}`} className="font-medium text-brand hover:underline">{p.name}</Link>
                </td>
                <td className="text-center">{p.projectType === "single" ? "สถานที่เดียว" : "Nationwide"}</td>
                <td className="text-xs">{p.company || "-"}</td>
                <td>{p.contractNo || "-"}</td>
                <td className="text-center">{p.lifeYears} ปี</td>
                <td className="text-center">{p.sites.length}</td>
                <td className="text-center">{p.sites.reduce((a, s) => a + s._count.meters, 0)}</td>
                <td>{p.projectType === "single" ? "—" : p.peaNexusPhase || "-"}</td>
                <td className="text-center">{p.active ? "ใช้งาน" : "ปิดใช้งาน"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
