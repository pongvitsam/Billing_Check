import Link from "next/link";
import { redirect } from "next/navigation";
import { listDepartments, requireProjectEditor, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { discountPct, tou } from "@/lib/calc/billing";
import { NewProjectForm, type ExistingProject } from "./NewProjectForm";

export default async function NewProjectPage(props: PageProps<"/projects/new">) {
  const sp = await props.searchParams;
  const preselect = typeof sp.project === "string" ? sp.project : undefined;
  // ผู้ใช้ทุกคนสร้างโครงการได้ (ผู้ใช้ทั่วไป: โครงการเป็นของแผนกตัวเอง) · เพิ่มสถานที่ในโครงการเดิมได้เฉพาะแอดมิน/แผนกเดียวกัน
  const user = await requireUser();
  if (user.role === "VIEWER") redirect("/projects");
  const isAdmin = user.role === "ADMIN";
  const dept = (user.department ?? "").trim();
  if (preselect) await requireProjectEditor(preselect);
  const projects = await prisma.project.findMany({
    where: { projectType: "nationwide", active: true, ...(isAdmin ? {} : dept ? { department: dept } : { id: { in: [] as string[] } }) },
    orderBy: { name: "asc" },
    include: {
      terms: { orderBy: { effectiveFrom: "desc" }, take: 1 },
      rates: { where: { siteId: null }, orderBy: { effectiveFrom: "desc" }, take: 1 },
      _count: { select: { sites: true } },
    },
  });
  const existing: ExistingProject[] = projects.map((p) => {
    const r = p.rates[0];
    const d = r ? discountPct(tou(r.baseOnPeak, r.baseOffPeak, r.baseHoliday), tou(r.paidOnPeak, r.paidOffPeak, r.paidHoliday)) : null;
    return {
      id: p.id,
      name: p.name,
      fullName: p.fullName,
      company: p.company,
      customer: p.customer,
      contractNo: p.contractNo,
      customerContractNo: p.customerContractNo,
      phase: p.peaNexusPhase,
      lifeYears: p.lifeYears,
      forecastBasis: p.forecastBasis === "savings" ? "savings" : "fee",
      companyShareMethod: p.companyShareMethod,
      sites: p._count.sites,
      share: p.terms[0] ? { pea: p.terms[0].peaSharePct.toString(), company: p.terms[0].companySharePct.toString() } : null,
      rate: r
        ? {
            base: [r.baseOnPeak.toString(), r.baseOffPeak.toString(), r.baseHoliday.toString()],
            paid: [r.paidOnPeak.toFixed(4), r.paidOffPeak.toFixed(4), r.paidHoliday.toFixed(4)],
            discount: d ? d.on.toDecimalPlaces(2).toString() : "",
          }
        : null,
    };
  });
  return (
    <div className="space-y-4">
      <div className="text-sm"><Link href="/projects" className="text-brand hover:underline">โครงการ</Link> / สร้างโครงการใหม่</div>
      <h1 className="text-xl font-bold">สร้างโครงการใหม่ / เพิ่มสถานที่</h1>
      <p className="text-sm text-muted">ช่องที่มี * ต้องกรอก — ระบบไม่ให้บันทึกถ้าข้อมูลที่ใช้คำนวณยังไม่ครบ</p>
      {!isAdmin && !dept && <div className="card p-3 text-sm text-bad">บัญชีนี้ยังไม่มีแผนก — ให้แอดมินกำหนดแผนกที่หน้าผู้ใช้งานก่อน จึงจะสร้างโครงการได้</div>}
      <NewProjectForm existing={existing} preselect={preselect} departments={await listDepartments()} userDepartment={isAdmin ? undefined : dept} />
    </div>
  );
}
