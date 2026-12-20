import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { canEditDepartment, getSession } from "@/lib/auth";
import { EditLock } from "@/components/EditLock";
import { ActionForm, Field } from "@/components/ActionForm";
import { ForecastEditor } from "@/components/ForecastEditor";
import { SiteInputs } from "@/components/SiteInputs";
import { MeterListInput } from "@/components/MeterListInput";
import { deleteOverride, saveForecastYears, saveMeter, saveOverride, saveSite } from "../../../actions";
import { contractYearOf, dateTH, periodByIndex, periodLabelTH } from "@/lib/calc/period";
import { baht, inputDate, kwh } from "@/lib/format";
import type { ForecastYear, Meter, Site } from "@/generated/prisma/client";
import { ThaiDateInput } from "@/components/ThaiDateInput";

export default async function SitePage(props: PageProps<"/projects/[id]/sites/[siteId]">) {
  const { id, siteId } = await props.params;
  const session = await getSession();
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) notFound();
  const isAdmin = canEditDepartment(session, project.department); // แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ
  const isNew = siteId === "new";
  // เพิ่มสถานที่ในโครงการ Nationwide ใช้ฟอร์มเดียวกับสร้างโครงการ (ดึงข้อมูลโครงการเดิมให้อัตโนมัติ)
  if (isNew && project.projectType !== "single") redirect(`/projects/new?project=${id}`);
  const site = isNew
    ? null
    : await prisma.site.findUnique({
        where: { id: siteId },
        include: {
          meters: { orderBy: [{ sortOrder: "asc" }, { meterNo: "asc" }], include: { _count: { select: { readings: true } } } },
          forecastYears: { orderBy: { yearNo: "asc" } },
          forecastOverrides: { orderBy: { monthNo: "asc" } },
        },
      });
  if (!isNew && !site) notFound();

  return (
    <div className="space-y-4">
      <div className="text-sm">
        <Link href="/projects" className="text-brand hover:underline">โครงการ</Link> /{" "}
        <Link href={`/projects/${id}`} className="text-brand hover:underline">{project.name}</Link> / {site?.name ?? "เพิ่มสถานที่"}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{site?.name ?? "เพิ่มสถานที่ใหม่"}</h1>
        {site && (
          <div className="flex gap-2">
            <Link className="btn" href={`/readings?project=${id}&site=${site.id}`}>กรอกเลขมิเตอร์</Link>
            <Link className="btn" href={`/forecast?project=${id}&site=${site.id}`}>ตารางประมาณการ</Link>
          </div>
        )}
      </div>

      {isNew ? (
        isAdmin ? (
          <ActionForm action={saveSite} className="space-y-4" submitLabel="บันทึกสถานที่ใหม่">
            <input type="hidden" name="projectId" value={id} />
            <section className="card p-4">
              <h2 className="mb-2 font-semibold">1) ข้อมูลสถานที่</h2>
              <SiteInputs />
            </section>
            <section className="card p-4">
              <h2 className="mb-2 font-semibold">2) มิเตอร์</h2>
              <MeterListInput />
            </section>
            <section className="card p-4">
              <h2 className="mb-1 font-semibold">3) ตารางประเมินค่าจัดการพลังงานตลอดสัญญา {project.lifeYears} ปี *</h2>
              <p className="mb-2 text-xs text-muted">ต้องกรอกครบทุกปี — อัปโหลดภาพตารางจากข้อเสนอโครงการให้ระบบอ่านได้</p>
              <ForecastEditor lifeYears={project.lifeYears} basis={project.forecastBasis === "savings" ? "savings" : "fee"} />
            </section>
            <p className="text-sm text-muted">เรทและส่วนแบ่งใช้ตามโครงการ (ถ้าสถานที่นี้มีเรทต่างจากโครงการ เพิ่ม “เรทเฉพาะสถานที่” ได้ที่หน้าโครงการหลังบันทึก)</p>
          </ActionForm>
        ) : (
          <div className="card p-6 text-muted">เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกับโครงการ</div>
        )
      ) : (
        <>
          <section className="card p-4">
            <h2 className="mb-2 font-semibold">ข้อมูลสถานที่</h2>
            {isAdmin ? (
              <EditLock
                view={<SiteInfo site={site!} />}
                edit={
                  <ActionForm action={saveSite} className="space-y-3">
                    <input type="hidden" name="projectId" value={id} />
                    <input type="hidden" name="id" value={site!.id} />
                    <SiteInputs site={site} />
                  </ActionForm>
                }
              />
            ) : (
              <SiteInfo site={site!} />
            )}
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="mb-2 font-semibold">มิเตอร์ ({site!.meters.length})</h2>
            <table className="tbl mb-3">
              <thead>
                <tr><th>หมายเลขเครื่องวัด</th><th>ชื่อ</th><th>วันติดตั้ง</th><th>วันเลิกใช้</th><th>ค่าเริ่มต้น A / B / C</th><th>จำนวนงวดที่กรอก</th><th>หมายเหตุ</th></tr>
              </thead>
              <tbody>
                {site!.meters.map((m) => (
                  <tr key={m.id} className={m.removedAt ? "opacity-60" : ""}>
                    <td className="font-semibold">{m.meterNo}</td>
                    <td>{m.name || "-"}</td>
                    <td>{dateTH(m.installedAt)}</td>
                    <td>{m.removedAt ? dateTH(m.removedAt) : "ใช้งาน"}</td>
                    <td className={m.initOnPeak === null ? "text-bad" : "num"}>
                      {m.initOnPeak === null ? "ยังไม่กรอก (คำนวณไม่ได้)" : `${kwh(m.initOnPeak)} / ${kwh(m.initOffPeak)} / ${kwh(m.initHoliday)}`}
                    </td>
                    <td className="text-center">{m._count.readings}</td>
                    <td>{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {isAdmin && (
              <div className="space-y-2">
                {site!.meters.map((m) => (
                  <details key={m.id} className="rounded border border-line p-2">
                    <summary className="cursor-pointer text-sm">✏️ แก้ไข / ปิดใช้งาน {m.meterNo}</summary>
                    <MeterFields siteId={site!.id} m={m} serviceStart={site!.serviceStart} />
                  </details>
                ))}
                <details className="rounded border border-line p-2">
                  <summary className="cursor-pointer text-sm font-semibold">+ เพิ่มมิเตอร์ (เช่น ตัวที่ 3 กลางปี)</summary>
                  <MeterFields siteId={site!.id} serviceStart={site!.serviceStart} />
                </details>
              </div>
            )}
          </section>

          <ForecastSection site={site!} lifeYears={project.lifeYears} isAdmin={isAdmin} basis={project.forecastBasis === "savings" ? "savings" : "fee"} />
        </>
      )}
    </div>
  );
}

function SiteInfo({ site }: { site: Site }) {
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
      <dt className="text-muted">วันที่เริ่มให้บริการ</dt><dd>{dateTH(site.serviceStart)}</dd>
      <dt className="text-muted">งวดที่ 1</dt><dd>{periodLabelTH(site.firstPeriod)}</dd>
      <dt className="text-muted">ประเภทอัตรา</dt><dd>{site.tariffType}</dd>
      <dt className="text-muted">ขนาดติดตั้งตามสัญญา kWp</dt><dd>{site.kwp?.toString() ?? "-"}</dd>
      <dt className="text-muted">ขนาดติดตั้งจริง kWp</dt><dd>{site.kwpActual?.toString() ?? "-"}</dd>
    </dl>
  );
}

function MeterFields({ siteId, m, serviceStart }: { siteId: string; m?: Meter; serviceStart: Date }) {
  return (
    <ActionForm action={saveMeter} className="mt-2 space-y-2">
      <input type="hidden" name="siteId" value={siteId} />
      {m && <input type="hidden" name="id" value={m.id} />}
      <div className="grid gap-2 md:grid-cols-6">
        <Field label="หมายเลขเครื่องวัด *"><input name="meterNo" className="inp" defaultValue={m?.meterNo} required /></Field>
        <Field label="ชื่อ (อาคาร/จุดติดตั้ง)"><input name="meterName" className="inp" defaultValue={m?.name} /></Field>
        <Field label="วันติดตั้ง *"><ThaiDateInput name="installedAt" defaultValue={inputDate(m?.installedAt ?? serviceStart)} required /></Field>
        <Field label="วันเลิกใช้ (ปิดใช้งาน)"><ThaiDateInput name="removedAt" defaultValue={inputDate(m?.removedAt)} /></Field>
        <Field label="ค่าเริ่มต้น A"><input name="initOnPeak" className="inp" defaultValue={m?.initOnPeak?.toString() ?? "0"} /></Field>
        <Field label="ค่าเริ่มต้น B"><input name="initOffPeak" className="inp" defaultValue={m?.initOffPeak?.toString() ?? "0"} /></Field>
        <Field label="ค่าเริ่มต้น C"><input name="initHoliday" className="inp" defaultValue={m?.initHoliday?.toString() ?? "0"} /></Field>
        <Field label="ลำดับ"><input name="sortOrder" type="number" className="inp" defaultValue={m?.sortOrder ?? 100} /></Field>
        <Field label="หมายเหตุ" className="md:col-span-4"><input name="notes" className="inp" defaultValue={m?.notes} /></Field>
      </div>
      <p className="text-xs text-muted">ค่าเริ่มต้น = เลขสะสมบนมิเตอร์ ณ วันเริ่มใช้ (มิเตอร์ใหม่ = 0) — ต้องมีก่อนเริ่มคำนวณ · ไม่ลบข้อมูลย้อนหลัง ใช้ “วันเลิกใช้” แทน</p>
    </ActionForm>
  );
}

function ForecastSection({
  site,
  lifeYears,
  isAdmin,
  basis,
}: {
  basis: "fee" | "savings";
  site: Site & { forecastYears: ForecastYear[]; forecastOverrides: { id: string; monthNo: number; kwh: { toString(): string }; baht: { toString(): string } | null; note: string }[] };
  lifeYears: number;
  isAdmin: boolean;
}) {
  const s = (v: { toString(): string } | null | undefined) => (v == null ? "" : v.toString());
  const initial = Array.from({ length: lifeYears }, (_, i) => {
    const y = site.forecastYears.find((x) => x.yearNo === i + 1);
    return { kwh: s(y?.kwh), savings: s(y?.savingsBaht), fee: s(y?.feeBaht), agency: s(y?.agencyBaht) };
  });
  const yearLabels = Array.from({ length: lifeYears }, (_, i) => `${periodLabelTH(periodByIndex(site.firstPeriod, i * 12 + 1))}–${periodLabelTH(periodByIndex(site.firstPeriod, (i + 1) * 12))}`);
  const complete = site.forecastYears.length >= lifeYears;
  return (
    <section className="card p-4">
      <h2 className="mb-1 font-semibold">ตารางประเมินค่าจัดการพลังงานตลอดสัญญา {lifeYears} ปี</h2>
      {!complete && <p className="mb-2 text-sm text-warn">ยังไม่ครบ ({site.forecastYears.length}/{lifeYears} ปี) — เดือนที่ไม่มีประมาณการจะเทียบส่วนต่างไม่ได้</p>}
      {isAdmin ? (
        <EditLock
          view={<ForecastEditor lifeYears={lifeYears} initial={initial} disabled yearLabels={yearLabels} basis={basis} />}
          edit={
            <ActionForm action={saveForecastYears} className="space-y-3" submitLabel="บันทึกตารางประเมิน">
              <input type="hidden" name="siteId" value={site.id} />
              <input type="hidden" name="lifeYears" value={lifeYears} />
              <ForecastEditor lifeYears={lifeYears} initial={initial} yearLabels={yearLabels} basis={basis} />
            </ActionForm>
          }
        />
      ) : (
        <ForecastEditor lifeYears={lifeYears} initial={initial} disabled yearLabels={yearLabels} basis={basis} />
      )}

      <h3 className="mb-1 mt-5 font-semibold">ประมาณการรายเดือนที่ใช้ค่าพิเศษ (override)</h3>
      <table className="tbl mb-2">
        <thead><tr><th>งวดที่</th><th>เดือน</th><th>ปีที่</th><th>หน่วย/เดือน</th><th>บาท/เดือน</th><th>หมายเหตุ</th>{isAdmin && <th></th>}</tr></thead>
        <tbody>
          {site.forecastOverrides.map((o) => (
            <tr key={o.id}>
              <td className="text-center">{o.monthNo}</td>
              <td>{periodLabelTH(periodByIndex(site.firstPeriod, o.monthNo))}</td>
              <td className="text-center">{contractYearOf(o.monthNo)}</td>
              <td className="num">{kwh(o.kwh)}</td>
              <td className="num">{o.baht ? baht(o.baht) : "(รายปี ÷ 12)"}</td>
              <td>{o.note}</td>
              {isAdmin && <td><ActionForm action={deleteOverride} submitLabel="ลบ" danger><input type="hidden" name="id" value={o.id} /></ActionForm></td>}
            </tr>
          ))}
          {!site.forecastOverrides.length && <tr><td colSpan={7} className="text-center text-muted">ไม่มี</td></tr>}
        </tbody>
      </table>
      {isAdmin && (
        <ActionForm action={saveOverride} className="space-y-2" submitLabel="บันทึก override">
          <input type="hidden" name="siteId" value={site.id} />
          <input type="hidden" name="max" value={lifeYears * 12} />
          <div className="grid gap-2 md:grid-cols-4">
            <Field label="งวดที่ (เช่น 1-3 หรือ 1,2,5)"><input name="months" className="inp" required /></Field>
            <Field label="หน่วย/เดือน"><input name="kwh" className="inp" required /></Field>
            <Field label="บาท/เดือน (ว่าง = รายปี ÷ 12)"><input name="baht" className="inp" /></Field>
            <Field label="หมายเหตุ"><input name="note" className="inp" /></Field>
          </div>
        </ActionForm>
      )}
    </section>
  );
}
