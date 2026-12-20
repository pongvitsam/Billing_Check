import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { evaluateProject } from "@/lib/service";
import { resolveSelection } from "@/lib/queries";
import { periodLabelTH } from "@/lib/calc/period";
import { SitePeriodPicker } from "@/components/Pickers";
import { StatusBadge } from "@/components/StatusBadge";
import { baht, kwh, pct } from "@/lib/format";

export default async function Dashboard(props: PageProps<"/">) {
  const sel = await resolveSelection(await props.searchParams);
  const projects = await prisma.project.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const data = [];
  for (const p of projects) data.push({ p, ...(await evaluateProject(p.id, sel.period)) });

  const problems = data.flatMap(({ p, evals }) =>
    evals
      .filter((e) => !["ok", "verified", "before"].includes(e.status.key))
      .map((e) => ({ project: p, ...e })),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-xl font-bold">ภาพรวม — งวด {periodLabelTH(sel.period, true)}</h1>
        <SitePeriodPicker projects={[]} period={sel.period} showSite={false} showProject={false} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.map(({ p, evals, totals }) => {
          const running = evals.filter((e) => e.status.key !== "before");
          const count = (keys: string[]) => running.filter((e) => keys.includes(e.status.key)).length;
          const done = count(["ok", "verified", "mismatch"]);
          const diffPct = totals.forecastKwh.gt(0) ? totals.totalKwh.minus(totals.forecastKwh).div(totals.forecastKwh).times(100) : null;
          return (
            <div key={p.id} className="card p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-xs text-muted">{p.contractNo || "—"} · อายุ {p.lifeYears} ปี</div>
                </div>
                <Link href={`/readings?project=${p.id}&period=${sel.period}`} className="text-sm text-brand hover:underline">กรอก →</Link>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded bg-gray-100">
                <div className="h-full bg-brand" style={{ width: `${running.length ? (done / running.length) * 100 : 0}%` }} />
              </div>
              <div className="mt-1 text-xs text-muted">กรอกครบ {done}/{running.length} สถานที่</div>
              <dl className="mt-3 grid grid-cols-2 gap-y-1 text-sm">
                <dt className="text-muted">หน่วยรวม</dt>
                <dd className="num">{kwh(totals.totalKwh)}</dd>
                <dt className="text-muted">ค่าจัดการ (หลังส่วนลด)</dt>
                <dd className="num font-semibold">{baht(totals.amount)}</dd>
                <dt className="text-muted">ส่วน กฟภ.</dt>
                <dd className="num">{baht(totals.peaShare)}</dd>
                <dt className="text-muted">เทียบประมาณการ</dt>
                <dd className={`num ${diffPct && diffPct.isNegative() ? "text-bad" : "text-ok"}`}>{diffPct ? pct(diffPct) : "-"}</dd>
              </dl>
              <div className="mt-3 flex flex-wrap gap-1 text-xs">
                <span className="badge bg-gray-100">ยังไม่กรอก {count(["empty"])}</span>
                <span className="badge bg-amber-100 text-amber-800">ไม่ครบ {count(["partial"])}</span>
                <span className="badge bg-orange-100 text-orange-800">ผิดปกติ {count(["anomaly"])}</span>
                <span className="badge bg-red-100 text-red-700">ผิดพลาด/ไม่ตรง {count(["error", "mismatch"])}</span>
                <span className="badge bg-violet-100 text-violet-800">ตรวจแล้ว {count(["verified"])}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card p-4">
        <h2 className="mb-2 font-semibold">รายการที่ต้องดำเนินการ ({problems.length})</h2>
        {problems.length === 0 ? (
          <div className="text-sm text-ok">ไม่มีรายการค้าง</div>
        ) : (
          <div className="max-h-[480px] overflow-y-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>โครงการ</th>
                  <th>สถานที่</th>
                  <th>ผู้ตรวจ</th>
                  <th>สถานะ</th>
                  <th>รายละเอียด</th>
                </tr>
              </thead>
              <tbody>
                {problems.slice(0, 300).map((x) => (
                  <tr key={x.ctx.site.id}>
                    <td className="whitespace-nowrap">{x.project.name}</td>
                    <td>
                      <Link className="text-brand hover:underline" href={`/readings?project=${x.project.id}&site=${x.ctx.site.id}&period=${sel.period}`}>
                        {x.ctx.site.name}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap">{x.project.inspector || "—"}</td>
                    <td className="text-center"><StatusBadge status={x.status} /></td>
                    <td className="text-xs">{x.ev.result.issues.map((i) => i.message).slice(0, 3).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
