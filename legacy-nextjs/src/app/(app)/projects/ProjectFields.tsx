import type { Project, Site } from "@/generated/prisma/client";
import { ActionForm, Field } from "@/components/ActionForm";
import { saveProject } from "./actions";
import { ProjectInfoInputs } from "./ProjectInfoInputs";

/** แก้ไขข้อมูลโครงการที่มีอยู่ (เรท/ส่วนแบ่ง/สถานที่ แก้ในหน้าโครงการ) */
export function ProjectFields({ p, sites, isAdmin = false, departments = [] }: { p: Project; isAdmin?: boolean; departments?: string[]; sites: Pick<Site, "id" | "name" | "peaRegion" | "kwp" | "kwpActual">[] }) {
  // ส่งเฉพาะค่าธรรมดาให้ client component (Decimal/วันที่/ข้อมูลสถานที่ ส่งข้ามไม่ได้)
  const info = {
    name: p.name,
    fullName: p.fullName,
    contractNo: p.contractNo,
    customerContractNo: p.customerContractNo,
    lifeYears: p.lifeYears,
    company: p.company,
    customer: p.customer,
    inspector: p.inspector,
    department: p.department,
    peaNexusPhase: p.peaNexusPhase,
    notes: p.notes,
    active: p.active,
    projectType: p.projectType,
    forecastBasis: p.forecastBasis,
    companyShareMethod: p.companyShareMethod,
    hiddenReportPages: p.hiddenReportPages,
    meterLayout: p.meterLayout,
    statsBaht: p.statsBaht,
  };
  return (
    <ActionForm action={saveProject} className="mt-3 space-y-3" submitLabel="บันทึกข้อมูลโครงการ" closeOnSuccess>
      <input type="hidden" name="id" value={p.id} />
      <ProjectInfoInputs p={info} departmentLocked={!isAdmin} departments={departments} />
      {/* เขต กฟภ. / kWp เป็นข้อมูลของสถานที่: แก้ได้ที่นี่ทุกสถานที่ (โครงการสถานที่เดียว = 1 แถว) */}
      <div>
        <div className="lbl mb-1">เขต กฟภ. และขนาดติดตั้ง (kWp) ของสถานที่</div>
        <div className="space-y-2">
          {sites.map((s) => (
            <div key={s.id} className="grid items-end gap-2 md:grid-cols-5">
              <input type="hidden" name="siteIds" value={s.id} />
              <div className="text-sm md:col-span-2">{s.name}</div>
              <Field label="เขต กฟภ."><input name={`peaRegion_${s.id}`} className="inp" defaultValue={s.peaRegion} placeholder="เช่น กฟน.1" /></Field>
              <Field label="ขนาดติดตั้งตามสัญญา kWp"><input name={`kwp_${s.id}`} className="inp num" defaultValue={s.kwp?.toString() ?? ""} /></Field>
              <Field label="ขนาดติดตั้งจริง kWp"><input name={`kwpActual_${s.id}`} className="inp num" defaultValue={s.kwpActual?.toString() ?? ""} /></Field>
            </div>
          ))}
        </div>
      </div>
    </ActionForm>
  );
}
