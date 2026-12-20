import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { loadSiteContext } from "@/lib/service";
import { isValidPeriod } from "@/lib/calc/period";
import { forecastWorkbook, importTemplateWorkbook, projectSummaryWorkbook, reportWorkbook, xlsxResponse } from "@/lib/excel";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/export/[kind]">) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { kind } = await ctx.params;
  const q = req.nextUrl.searchParams;
  const period = q.get("period");
  const site = q.get("site");
  const project = q.get("project");

  if (kind === "report" && site && period && isValidPeriod(period)) {
    const c = await loadSiteContext(site);
    return xlsxResponse(await reportWorkbook(c, period), `ใบสรุป_${c.site.name}_${period}.xlsx`);
  }
  if (kind === "summary" && project && period && isValidPeriod(period)) {
    const p = await prisma.project.findUniqueOrThrow({ where: { id: project } });
    return xlsxResponse(await projectSummaryWorkbook(p.id, p.name, period), `สรุปโครงการ_${p.code}_${period}.xlsx`);
  }
  if (kind === "forecast" && site) {
    const c = await loadSiteContext(site);
    return xlsxResponse(await forecastWorkbook(c), `ประมาณการ_${c.site.name}.xlsx`);
  }
  if (kind === "template") {
    const meters = project
      ? await prisma.meter.findMany({
          where: { site: { projectId: project, active: true }, removedAt: null },
          include: { site: true },
          orderBy: [{ site: { sortOrder: "asc" } }, { meterNo: "asc" }],
        })
      : [];
    return xlsxResponse(
      await importTemplateWorkbook(meters.map((m) => ({ meterNo: m.meterNo, site: m.site.name })), period && isValidPeriod(period) ? period : null),
      `แม่แบบนำเข้าเลขอ่าน${period ? "_" + period : ""}.xlsx`,
    );
  }
  return NextResponse.json({ error: "bad request" }, { status: 400 });
}
