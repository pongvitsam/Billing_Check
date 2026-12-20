import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { canEditDepartment, getSession, listDepartments } from "@/lib/auth";
import { ActionForm, Field } from "@/components/ActionForm";
import { ProjectFields } from "../ProjectFields";
import { saveTerm, updateRate } from "../actions";
import { ShareInputs } from "../new/NewProjectForm";
import { RateFields } from "./RateFields";
import { dateTH } from "@/lib/calc/period";
import { discountPct, tou } from "@/lib/calc/billing";
import { pct } from "@/lib/format";
import { Help } from "@/components/Help";

export default async function ProjectPage(props: PageProps<"/projects/[id]">) {
  const { id } = await props.params;
  const session = await getSession();
  const isAdmin = session?.role === "ADMIN";
  const p = await prisma.project.findUnique({
    where: { id },
    include: {
      terms: { orderBy: { effectiveFrom: "desc" } },
      rates: { orderBy: { effectiveFrom: "desc" }, include: { site: true } },
      sites: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { meters: true, forecastYears: true } },
    },
  });
  if (!p) notFound();
  const canEdit = canEditDepartment(session, p.department);
  const projRate = p.rates.find((r) => !r.siteId) ?? p.rates[0];
  const projDisc = projRate
    ? (() => {
        const d = discountPct(tou(projRate.baseOnPeak, projRate.baseOffPeak, projRate.baseHoliday), tou(projRate.paidOnPeak, projRate.paidOffPeak, projRate.paidHoliday));
        return pct(d.on, 2).replace(/\.00%$/, "%");
      })()
    : "";

  return (
    <div className="space-y-4">
      <div className="text-sm"><Link href="/projects" className="text-brand hover:underline">โครงการ</Link> / {p.name}</div>
      <h1 className="text-xl font-bold">{p.name} <span className="badge bg-gray-100 align-middle text-xs font-normal">{p.projectType === "single" ? "โครงการสถานที่เดียว" : `Nationwide${p.peaNexusPhase ? " · " + p.peaNexusPhase : ""}`}</span></h1>
      <div className="text-sm text-muted">ผู้ตรวจ: {p.inspector || "—"} · แผนก: {p.department || "—"}{!canEdit && " · (อ่านอย่างเดียว — แก้ไขได้เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกัน)"}</div>

      {canEdit && (
        <details className="card p-4">
          <summary className="cursor-pointer font-semibold">✏️ ข้อมูลโครงการ (กดดินสอเพื่อแก้ไข)</summary>
          <ProjectFields isAdmin={isAdmin} departments={await listDepartments()} p={p} sites={p.sites.map((s) => ({ id: s.id, name: s.name, peaRegion: s.peaRegion, kwp: s.kwp, kwpActual: s.kwpActual }))} />
        </details>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card p-4">
          <h2 className="mb-2 font-semibold">ส่วนแบ่ง กฟภ. / บริษัท</h2>
          <table className="tbl mb-3">
            <thead><tr><th>วันที่เริ่มให้บริการ</th><th>กฟภ. %</th><th>บริษัท %</th><th>หมายเหตุ</th></tr></thead>
            <tbody>
              {p.terms.map((t) => (
                <tr key={t.id}>
                  <td>{dateTH(t.effectiveFrom)}</td>
                  <td className="num">{t.peaSharePct.toString()}</td>
                  <td className="num">{t.companySharePct.toString()}</td>
                  <td>{t.note}</td>
                </tr>
              ))}
              {!p.terms.length && <tr><td colSpan={4} className="text-center text-bad">ยังไม่ได้ตั้งส่วนแบ่ง — คำนวณส่วน กฟภ./บริษัทไม่ได้</td></tr>}
            </tbody>
          </table>
          {canEdit && (p.terms.length ? p.terms : [null]).map((t) => (
            <details key={t?.id ?? "new"} className="mb-2" open={!t}>
              <summary className="cursor-pointer text-sm text-brand">{t ? `✏️ แก้ไขส่วนแบ่ง (เริ่ม ${dateTH(t.effectiveFrom)})` : "✏️ ตั้งส่วนแบ่ง"}</summary>
              <ActionForm action={saveTerm} className="mt-2 space-y-2" submitLabel="บันทึกส่วนแบ่ง" closeOnSuccess>
                <input type="hidden" name="projectId" value={p.id} />
                {t && <input type="hidden" name="id" value={t.id} />}
                <div className="grid grid-cols-3 gap-2">
                  <ShareInputs initPea={t?.peaSharePct.toString() ?? ""} initCo={t?.companySharePct.toString() ?? ""} />
                  <Field label="หมายเหตุ" className="col-span-3"><input name="note" className="inp" defaultValue={t?.note ?? ""} /></Field>
                </div>
              </ActionForm>
            </details>
          ))}
        </section>

        <section className="card p-4">
          <h2 className="mb-2 font-semibold">อัตราค่าไฟฟ้าฐาน : อัตราค่าไฟฟ้าปกติ และเรทที่จ่ายจริง (ตามวันที่เริ่มให้บริการ)</h2>
          <table className="tbl mb-3">
            <thead>
              <tr><th rowSpan={2}>วันที่เริ่มให้บริการ</th><th rowSpan={2}>ใช้กับ</th><th colSpan={3}>อัตราค่าไฟฟ้าฐาน (ปกติ)</th><th colSpan={3}>หักส่วนลด {projDisc}<Help k="paidRate" /></th><th rowSpan={2}>ส่วนลด<Help k="actualDiscount" /></th></tr>
              <tr><th>On</th><th>Off</th><th>Hol</th><th>On</th><th>Off</th><th>Hol</th></tr>
            </thead>
            <tbody>
              {p.rates.map((r) => {
                const d = discountPct(tou(r.baseOnPeak, r.baseOffPeak, r.baseHoliday), tou(r.paidOnPeak, r.paidOffPeak, r.paidHoliday));
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dateTH(r.effectiveFrom)}</td>
                    <td>{r.site ? r.site.name : "ทุกสถานที่"}</td>
                    <td className="num">{r.baseOnPeak.toFixed(4)}</td>
                    <td className="num">{r.baseOffPeak.toFixed(4)}</td>
                    <td className="num">{r.baseHoliday.toFixed(4)}</td>
                    <td className="num">{r.paidOnPeak.toFixed(4)}</td>
                    <td className="num">{r.paidOffPeak.toFixed(4)}</td>
                    <td className="num">{r.paidHoliday.toFixed(4)}</td>
                    <td className="num">{pct(d.on, 2)}{d.off.minus(d.on).abs().gt(0.01) ? ` / ${pct(d.off, 2)}` : ""}</td>
                  </tr>
                );
              })}
              {!p.rates.length && <tr><td colSpan={9} className="text-center text-bad">ยังไม่ได้ตั้งเรท — คำนวณค่าจัดการไม่ได้</td></tr>}
            </tbody>
          </table>
          {canEdit &&
            p.rates.map((r) => {
              const d = discountPct(tou(r.baseOnPeak, r.baseOffPeak, r.baseHoliday), tou(r.paidOnPeak, r.paidOffPeak, r.paidHoliday));
              return (
                <details key={r.id} className="mb-2">
                  <summary className="cursor-pointer text-sm text-brand">
                    ✏️ แก้ไขเรท{r.site ? ` — ${r.site.name}` : ""} (เริ่ม {dateTH(r.effectiveFrom)})
                  </summary>
                  <ActionForm action={updateRate} className="mt-2 space-y-2" submitLabel="บันทึกเรท" closeOnSuccess>
                    <input type="hidden" name="projectId" value={p.id} />
                    <input type="hidden" name="id" value={r.id} />
                    <RateFields
                      showEffective={false}
                      defaults={{
                        base: [r.baseOnPeak.toFixed(4), r.baseOffPeak.toFixed(4), r.baseHoliday.toFixed(4)],
                        paid: [r.paidOnPeak.toFixed(4), r.paidOffPeak.toFixed(4), r.paidHoliday.toFixed(4)],
                        discount: d.on.toDecimalPlaces(2).toString(),
                      }}
                    />
                  </ActionForm>
                </details>
              );
            })}
          <p className="mt-2 text-xs text-muted">ส่วนลด % = (1 − เรทจ่ายจริง ÷ เรทฐาน) × 100 · เรทเฉพาะสถานที่จะใช้แทนเรททั้งโครงการ</p>
        </section>
      </div>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">สถานที่ ({p.sites.length})</h2>
          {canEdit && (p.projectType !== "single" || p.sites.length === 0) && (
            <Link className="btn btn-primary" href={p.projectType === "single" ? `/projects/${p.id}/sites/new` : `/projects/new?project=${p.id}`}>+ เพิ่มสถานที่</Link>
          )}
        </div>
        <table className="tbl">
          <thead>
            <tr><th>#</th><th>สถานที่</th><th>เขต</th><th>kWp ตามสัญญา</th><th>kWp จริง</th><th>เริ่มให้บริการ</th><th>งวดที่ 1</th><th>มิเตอร์</th><th>ประมาณการ (ปี)</th><th>สถานะ</th></tr>
          </thead>
          <tbody>
            {p.sites.map((s, i) => (
              <tr key={s.id} className={s.active ? "" : "opacity-50"}>
                <td className="text-center">{i + 1}</td>
                <td><Link className="text-brand hover:underline" href={`/projects/${p.id}/sites/${s.id}`}>{s.name}</Link></td>
                <td>{s.peaRegion}</td>
                <td className="num">{s.kwp?.toString() ?? "-"}</td>
                <td className="num">{s.kwpActual?.toString() ?? "-"}</td>
                <td>{dateTH(s.serviceStart)}</td>
                <td>{s.firstPeriod}</td>
                <td className="text-xs">{s.meters.map((m) => m.meterNo + (m.name ? ` ${m.name}` : "") + (m.removedAt ? " (เลิกใช้)" : "")).join(", ")}</td>
                <td className={`text-center ${s.forecastYears.length ? "" : "text-warn"}`}>{s.forecastYears.length}/{p.lifeYears}</td>
                <td className="text-center">{s.active ? "ใช้งาน" : "ปิด"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
