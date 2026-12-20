import Link from "next/link";
import { canEditDepartment, getSession, requireUser } from "@/lib/auth";
import { resolveSelection } from "@/lib/queries";
import { calendarYearStats, contractYearComparison, evaluateProject, evaluateSite, loadSiteContext, siteHeader, siteStatus } from "@/lib/service";
import { readingFormProps, touS } from "@/lib/serialize";
import { dateSlashShortTH, parsePeriod, periodLabelTH, shiftPeriod } from "@/lib/calc/period";
import { yearlyHistory } from "@/lib/service";
import { SitePeriodPicker } from "@/components/Pickers";
import { StatusBadge } from "@/components/StatusBadge";
import { baht, kwh } from "@/lib/format";
import { ReadingForm } from "./ReadingForm";
import { findCancelledBill, lastBillEventId } from "./actions";

export default async function ReadingsPage(props: PageProps<"/readings">) {
  const user = await requireUser();
  const sel = await resolveSelection(await props.searchParams, "next");

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">กรอกเลขอ่านมิเตอร์รายเดือน</h1>
      <SitePeriodPicker projects={sel.projects} projectId={sel.projectId} siteId={sel.siteId} period={sel.period} />
      {sel.siteId ? (
        <SiteEntry siteId={sel.siteId} period={sel.period} isAdmin={user.role === "ADMIN"} projectId={sel.projectId!} />
      ) : sel.projectId ? (
        <ProjectList projectId={sel.projectId} period={sel.period} />
      ) : (
        <div className="card p-6 text-muted">ยังไม่มีโครงการ — เพิ่มที่เมนู “โครงการ / สถานที่”</div>
      )}
    </div>
  );
}

async function SiteEntry({ siteId, period, isAdmin, projectId }: { siteId: string; period: string; isAdmin: boolean; projectId: string }) {
  const ctx = await loadSiteContext(siteId);
  const sess = await getSession();
  const canWrite = sess?.role !== "VIEWER";
  const canUnlock = canEditDepartment(sess, ctx.project.department);
  const ev = evaluateSite(ctx, period);
  // หน่วยงวดก่อนของแต่ละมิเตอร์ (ใช้ตรวจค่าผิดปกติเมื่ออ่านจากภาพ)
  const prevEv = evaluateSite(ctx, shiftPeriod(period, -1), { skipAverage: true });
  const lastKwh = Object.fromEntries(prevEv.meters.map((m) => [m.meterId, m.usage.kwh ? touS(m.usage.kwh) : null]));
  const props = readingFormProps(
    ev,
    { lowPct: ctx.thresholds.lowPct.toString(), highPct: ctx.thresholds.highPct.toString() },
    ctx.project.vatPercent.toString(),
    (ctx.site.kwpActual && Number(ctx.site.kwpActual) > 0 ? ctx.site.kwpActual : ctx.site.kwp)?.toString() ?? null,
    ctx.sunHours,
  );
  // ตารางเปรียบเทียบของปีสัญญานี้ (ใช้ตรวจหน้าสุดท้ายของเอกสาร) — งวดปัจจุบันฟอร์มจะคำนวณแทน
  const s2 = (v: { toFixed(n: number): string } | null | undefined, n: number) => (v ? v.toFixed(n) : null);
  const cmp = contractYearComparison(ctx, Math.floor((ev.index - 1) / 12) + 1);
  const yearRows = cmp.rows.map((r) => ({
    index: r.index,
    label: r.label,
    fKwh: s2(r.forecast?.kwh, 4),
    fBaht: s2(r.forecast?.baht, 2),
    kwh: r.ev ? r.ev.result.totalKwh.toFixed(4) : null,
    base: s2(r.ev?.result.baseAmount, 2),
    amount: s2(r.ev?.result.amount, 2),
    dKwh: s2(r.ev?.result.diffKwh, 4),
    dBaht: s2(r.ev?.result.diffBaht, 2),
    pct: s2(r.ev?.result.diffPct, 2),
    has: !!r.ev,
  }));
  // สถิติรายเดือนของปีปฏิทินนี้ + ย้อนหลังรายปี (ตรวจหน้าสถิติของเอกสาร)
  const yearCE = parsePeriod(period).y;
  const monthStats = {
    yearCE,
    rows: calendarYearStats(ctx, yearCE, period).months.map((m, i) => ({
      month: i + 1,
      has: m.has,
      kwh: m.has ? touS(m.ev.result.kwh) : null,
      rate: m.has ? touS(m.ev.paidRate) : null,
      lines: m.has ? touS(m.ev.result.amountLines) : null,
      total: m.has ? m.ev.result.totalKwh.toString() : null,
      amount: m.has ? s2(m.ev.result.amount, 2) : null,
    })),
  };
  const yearHist = yearlyHistory(ctx, 10, period).map((h) => ({
    yearBE: h.yearBE,
    count: h.count,
    max: h.max?.toString() ?? null,
    min: h.min?.toString() ?? null,
    kwh: h.count ? h.kwh.toString() : null,
    amount: h.count ? h.amount.toFixed(2) : null,
  }));
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-x-6 gap-y-1 p-4 text-sm">
        <div className="text-base font-semibold">{ctx.site.name}</div>
        <div>งวด <b>{periodLabelTH(period, true)}</b>{!ev.beforeStart && <span className="text-muted"> ({dateSlashShortTH(ev.range.start)}-{dateSlashShortTH(ev.readDate)})</span>}</div>
        <div>งวดการจ่ายเงินที่ <b>{ev.index}/{ev.totalPeriods}</b></div>
        <div>ปีสัญญาที่ <b>{ev.contractYear}</b></div>
        <div className="ml-auto flex gap-2">
          <Link className="btn" href={`/report?project=${projectId}&site=${siteId}&period=${period}`}>ใบสรุป</Link>
          <Link className="btn" href={`/projects/${projectId}/sites/${siteId}`}>ตั้งค่าสถานที่</Link>
        </div>
      </div>
      {ev.beforeStart ? (
        <div className="card p-6 text-muted">งวดนี้อยู่ก่อนเริ่มให้บริการ (งวดที่ 1 = {periodLabelTH(ctx.site.firstPeriod)})</div>
      ) : (
        <ReadingForm key={`${siteId}-${period}-${await lastBillEventId(siteId, period)}`} siteId={siteId} isAdmin={isAdmin} canUnlock={canUnlock} readOnly={!canWrite} {...props} lastKwh={lastKwh} yearRows={yearRows} monthStats={monthStats} yearHist={yearHist} customerContractNo={ctx.project.customerContractNo} header={{ ...(({ auto, overrides }) => ({ auto, overrides }))(siteHeader(ctx, ev)), shortName: ctx.project.name }} hasBill={!!ev.bill} cancelled={await findCancelledBill(siteId, period)} />
      )}
    </div>
  );
}

async function ProjectList({ projectId, period }: { projectId: string; period: string }) {
  const { evals, totals } = await evaluateProject(projectId, period);
  const counts = new Map<string, number>();
  for (const e of evals) counts.set(e.status.key, (counts.get(e.status.key) ?? 0) + 1);
  return (
    <div className="card overflow-x-auto p-4">
      <div className="mb-3 flex flex-wrap gap-4 text-sm">
        <span>สถานที่ทั้งหมด <b>{evals.length}</b></span>
        <span className="text-ok">ครบ/ตรวจแล้ว <b>{(counts.get("ok") ?? 0) + (counts.get("verified") ?? 0) + (counts.get("mismatch") ?? 0)}</b></span>
        <span className="text-muted">ยังไม่กรอก <b>{counts.get("empty") ?? 0}</b></span>
        <span className="text-warn">ค่าผิดปกติ/ไม่ครบ <b>{(counts.get("anomaly") ?? 0) + (counts.get("partial") ?? 0)}</b></span>
        <span className="text-bad">ผิดพลาด <b>{counts.get("error") ?? 0}</b></span>
        <span className="ml-auto">ค่าจัดการรวม (เฉพาะที่ครบ) <b>{baht(totals.amount)}</b> บาท</span>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>#</th>
            <th>สถานที่</th>
            <th>มิเตอร์</th>
            <th>งวดที่</th>
            <th>หน่วยรวม (kWh)</th>
            <th>ค่าจัดการ (บาท)</th>
            <th>สถานะ</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {evals.map(({ ctx, ev }, i) => (
            <tr key={ctx.site.id}>
              <td className="text-center">{i + 1}</td>
              <td>{ctx.site.name}</td>
              <td className="text-center">{ev.meters.filter((m) => m.active).length}</td>
              <td className="text-center">{ev.beforeStart ? "-" : `${ev.index}/${ev.totalPeriods}`}</td>
              <td className="num">{ev.result.metersComplete ? kwh(ev.result.totalKwh) : "-"}</td>
              <td className="num">{baht(ev.result.amount)}</td>
              <td className="text-center"><StatusBadge status={siteStatus(ev)} /></td>
              <td className="text-center">
                <Link className="text-brand hover:underline" href={`/readings?project=${projectId}&site=${ctx.site.id}&period=${period}`}>กรอก</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
