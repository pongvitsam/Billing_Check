import Link from "next/link";
import { resolveSelection } from "@/lib/queries";
import { evaluateSite, loadSiteContext } from "@/lib/service";
import { buildForecastTable } from "@/lib/calc/forecast";
import { periodLabelTH } from "@/lib/calc/period";
import { D } from "@/lib/calc/decimal";
import { SitePeriodPicker } from "@/components/Pickers";
import { ForecastChart, type ChartRow } from "@/components/ForecastChart";
import { baht, kwh, pct } from "@/lib/format";
import { Help } from "@/components/Help";

export default async function ForecastPage(props: PageProps<"/forecast">) {
  const sp = await props.searchParams;
  const sel = await resolveSelection(sp);
  const yearParam = typeof sp.year === "string" ? Number(sp.year) : null;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">ตารางประมาณการตลอดอายุโครงการ เทียบผลจริง</h1>
      <SitePeriodPicker projects={sel.projects} projectId={sel.projectId} siteId={sel.siteId} showPeriod={false} />
      {sel.siteId ? <Forecast siteId={sel.siteId} projectId={sel.projectId!} year={yearParam} /> : <div className="card p-6 text-muted">เลือกสถานที่</div>}
    </div>
  );
}

async function Forecast({ siteId, projectId, year }: { siteId: string; projectId: string; year: number | null }) {
  const ctx = await loadSiteContext(siteId);
  const table = buildForecastTable(ctx.forecast);
  const rows = table.map((f) => {
    const ev = evaluateSite(ctx, f.period, { skipAverage: true });
    return { f, r: ev.result.complete ? ev.result : null };
  });
  const lifeYears = ctx.project.lifeYears;
  const years = Array.from({ length: lifeYears }, (_, i) => {
    const ys = rows.filter((x) => x.f.contractYear === i + 1);
    const actual = ys.filter((x) => x.r);
    const fy = ctx.forecast.years.get(i + 1);
    const fElapsed = actual.reduce((a, x) => a.plus(x.f.kwh ?? 0), D(0));
    const kwhSum = actual.reduce((a, x) => a.plus(x.r!.totalKwh), D(0));
    return {
      yearNo: i + 1,
      from: ys[0].f.period,
      to: ys[11].f.period,
      fKwh: fy?.kwh ?? null,
      fBaht: fy?.baht ?? null,
      months: actual.length,
      kwh: kwhSum,
      amount: actual.reduce((a, x) => a.plus(x.r!.amount ?? 0), D(0)),
      diffPct: fElapsed.gt(0) ? kwhSum.minus(fElapsed).div(fElapsed).times(100) : null,
    };
  });
  const current = rows.filter((x) => x.r).at(-1)?.f.contractYear ?? 1;
  const selYear = year && year >= 1 && year <= lifeYears ? year : current;
  const monthly: ChartRow[] = rows
    .filter((x) => x.f.contractYear === selYear)
    .map((x) => ({ label: periodLabelTH(x.f.period), actual: x.r ? Number(x.r.totalKwh.toFixed(4)) : null, forecast: x.f.kwh ? Number(x.f.kwh.toString()) : null }));
  const yearly: ChartRow[] = years.map((y) => ({
    label: `ปี ${y.yearNo}`,
    actual: y.months ? Number(y.kwh.toFixed(0)) : null,
    forecast: y.fKwh ? Number(y.fKwh.toString()) : null,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="font-semibold">{ctx.site.name}</div>
        <span className="text-sm text-muted">{lifeYears} ปี · {table.length} งวด · งวดที่ 1 = {periodLabelTH(ctx.site.firstPeriod)}</span>
        <a className="btn ml-auto" href={`/api/export/forecast?site=${siteId}`}>ส่งออก Excel ({table.length} งวด)</a>
        <Link className="btn" href={`/projects/${projectId}/sites/${siteId}`}>แก้ประมาณการ</Link>
      </div>
      <div className="card grid gap-6 p-4 xl:grid-cols-2">
        <ForecastChart data={yearly} title="หน่วยรวมรายปีสัญญา (kWh/ปี) — ปีที่ยังไม่ครบ 12 เดือนจะต่ำกว่าประมาณการ" />
        <div>
          <div className="mb-1 flex flex-wrap gap-1 text-xs">
            {years.map((y) => (
              <Link key={y.yearNo} href={`/forecast?project=${projectId}&site=${siteId}&year=${y.yearNo}`} className={`badge ${y.yearNo === selYear ? "bg-brand text-white" : "bg-gray-100"}`}>
                ปี {y.yearNo}
              </Link>
            ))}
          </div>
          <ForecastChart data={monthly} title={`รายเดือน ปีสัญญาที่ ${selYear} (kWh/เดือน)`} />
        </div>
      </div>

      <div className="card overflow-x-auto p-4">
        <h2 className="mb-2 font-semibold">สรุปรายปีสัญญา</h2>
        <table className="tbl">
          <thead>
            <tr><th>ปีที่</th><th>งวด</th><th>ประมาณการ หน่วย/ปี<Help k="forecastYearly" /></th><th>ประมาณการ บาท/ปี</th><th>เดือนที่มีผลจริง</th><th>จริง หน่วย</th><th>ค่าจัดการ (บาท)</th><th>ส่วนต่าง % (เทียบเดือนที่มีผล)<Help k="forecastActualYear" /></th></tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.yearNo}>
                <td className="text-center">{y.yearNo}</td>
                <td className="whitespace-nowrap">{periodLabelTH(y.from)} – {periodLabelTH(y.to)}</td>
                <td className="num">{kwh(y.fKwh)}</td>
                <td className="num">{baht(y.fBaht)}</td>
                <td className="text-center">{y.months || ""}</td>
                <td className="num">{y.months ? kwh(y.kwh) : ""}</td>
                <td className="num">{y.months ? baht(y.amount) : ""}</td>
                <td className={`num ${y.diffPct?.isNegative() ? "text-bad" : ""}`}>{y.diffPct ? pct(y.diffPct) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="card overflow-x-auto p-4">
        <summary className="cursor-pointer font-semibold">ตารางรายเดือนครบ {table.length} งวด</summary>
        <table className="tbl mt-2">
          <thead>
            <tr><th>งวดที่</th><th>เดือน</th><th>ปีที่</th><th>ประมาณการ kWh<Help k="forecastMonth" /></th><th>ประมาณการ บาท</th><th>แหล่ง</th><th>จริง kWh</th><th>จริง บาท (ก่อนส่วนลด)</th><th>ส่วนต่าง kWh<Help k="diff" /></th><th>%</th></tr>
          </thead>
          <tbody>
            {rows.map(({ f, r }) => (
              <tr key={f.monthNo}>
                <td className="text-center">{f.monthNo}</td>
                <td>{periodLabelTH(f.period)}</td>
                <td className="text-center">{f.contractYear}</td>
                <td className="num">{kwh(f.kwh)}</td>
                <td className="num">{baht(f.baht)}</td>
                <td className="text-center text-xs">{f.source === "override" ? "override" : f.source === "year" ? "รายปี÷12" : "ไม่มี"}</td>
                <td className="num">{r ? kwh(r.totalKwh) : ""}</td>
                <td className="num">{r ? baht(r.baseAmount) : ""}</td>
                <td className="num">{r ? kwh(r.diffKwh) : ""}</td>
                <td className="num">{r ? pct(r.diffPct) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
