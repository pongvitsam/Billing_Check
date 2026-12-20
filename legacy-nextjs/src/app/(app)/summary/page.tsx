import Link from "next/link";
import { resolveSelection } from "@/lib/queries";
import { evaluateProject } from "@/lib/service";
import { periodLabelTH } from "@/lib/calc/period";
import { SitePeriodPicker } from "@/components/Pickers";
import { PrintButton } from "@/components/PrintButton";
import { StatusBadge } from "@/components/StatusBadge";
import { baht, kwh, pct } from "@/lib/format";
import { Help } from "@/components/Help";

export default async function SummaryPage(props: PageProps<"/summary">) {
  const sel = await resolveSelection(await props.searchParams);
  const project = sel.projects.find((p) => p.id === sel.projectId);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">สรุปค่าจัดการพลังงานรายโครงการ</h1>
      <SitePeriodPicker projects={sel.projects} projectId={sel.projectId} period={sel.period} showSite={false} />
      {project && <Summary projectId={project.id} name={project.name} period={sel.period} />}
    </div>
  );
}

async function Summary({ projectId, name, period }: { projectId: string; name: string; period: string }) {
  const { evals, totals } = await evaluateProject(projectId, period);
  const diff = totals.forecastKwh.gt(0) ? totals.totalKwh.minus(totals.forecastKwh).div(totals.forecastKwh).times(100) : null;
  return (
    <div className="card print-page overflow-x-auto p-4">
      <div className="no-print mb-3 flex gap-2">
        <PrintButton />
        <a className="btn" href={`/api/export/summary?project=${projectId}&period=${period}`}>ส่งออก Excel</a>
      </div>
      <h2 className="mb-1 text-lg font-semibold">{name} — งวด {periodLabelTH(period, true)}</h2>
      <p className="mb-3 text-sm text-muted">
        ยอดรวมนับเฉพาะสถานที่ที่ข้อมูลครบ {totals.completeSites}/{totals.sites} สถานที่ (สถานที่ที่ยังไม่กรอก ผิดพลาด หรือค่าผิดปกติที่ยังไม่ยืนยัน จะไม่ถูกนับ)
      </p>
      <table className="tbl">
        <thead>
          <tr>
            <th>#</th><th>สถานที่</th><th>งวดที่</th><th>A (kWh)</th><th>B (kWh)</th><th>C (kWh)</th><th>รวม (kWh)</th>
            <th>ก่อนส่วนลด<Help k="baseLine" /></th><th>ค่าจัดการ<Help k="amountLine" /></th><th>กฟภ.<Help k="peaShare" /></th><th>บริษัท<Help k="companyShare" /></th><th>รวม VAT 7%<Help k="amountInclVat" /></th><th>ส่วนต่าง %<Help k="diff" /></th><th>สถานะ</th>
          </tr>
        </thead>
        <tbody>
          {evals.map(({ ctx, ev, status }, i) => {
            const r = ev.result;
            const ok = r.complete;
            return (
              <tr key={ctx.site.id}>
                <td className="text-center">{i + 1}</td>
                <td>
                  <Link className="hover:underline" href={`/report?project=${projectId}&site=${ctx.site.id}&period=${period}`}>{ctx.site.name}</Link>
                </td>
                <td className="text-center">{ev.beforeStart ? "-" : `${ev.index}/${ev.totalPeriods}`}</td>
                <td className="num">{ok ? kwh(r.kwh.on) : ""}</td>
                <td className="num">{ok ? kwh(r.kwh.off) : ""}</td>
                <td className="num">{ok ? kwh(r.kwh.hol) : ""}</td>
                <td className="num">{ok ? kwh(r.totalKwh) : ""}</td>
                <td className="num">{ok ? baht(r.baseAmount) : ""}</td>
                <td className="num">{ok ? baht(r.amount) : ""}</td>
                <td className="num">{ok ? baht(r.peaShare) : ""}</td>
                <td className="num">{ok ? baht(r.companyShare) : ""}</td>
                <td className="num text-muted">{ok ? baht(r.amountInclVat) : ""}</td>
                <td className="num">{ok ? pct(r.diffPct) : ""}</td>
                <td className="text-center"><StatusBadge status={status} /></td>
              </tr>
            );
          })}
          <tr className="total">
            <td colSpan={3}>รวม</td>
            <td className="num">{kwh(totals.kwhOn)}</td>
            <td className="num">{kwh(totals.kwhOff)}</td>
            <td className="num">{kwh(totals.kwhHol)}</td>
            <td className="num">{kwh(totals.totalKwh)}</td>
            <td className="num">{baht(totals.baseAmount)}</td>
            <td className="num">{baht(totals.amount)}</td>
            <td className="num">{baht(totals.peaShare)}</td>
            <td className="num">{baht(totals.companyShare)}</td>
            <td className="num text-muted">{baht(totals.amount.plus(totals.vat))}</td>
            <td className="num">{diff ? pct(diff) : ""}</td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
