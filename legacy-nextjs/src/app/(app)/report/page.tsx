import { resolveSelection } from "@/lib/queries";
import { siteHeader, calendarYearStats, contractYearComparison, evaluateSite, loadSiteContext, yearlyHistory, type SiteContext, type SiteEval } from "@/lib/service";
import { SitePeriodPicker } from "@/components/Pickers";
import { PrintButton } from "@/components/PrintButton";
import { TOU_KEYS, touSum, type Tou } from "@/lib/calc/billing";
import { dateSlashTH, dateTH, dateTHShort, periodLabelTH, parsePeriod, TH_MONTHS_FULL, toDateOnly } from "@/lib/calc/period";
import { baht, kwh, pct } from "@/lib/format";
import { D } from "@/lib/calc/decimal";
import { visiblePages } from "@/lib/reportPages";
import { FitToPage } from "@/components/FitToPage";
import { getLetterhead, type Letterhead } from "@/lib/letterhead";

/**
 * ใบสรุปรายเดือน — 7 หน้า เรียงเหมือนไฟล์ PDF ของบริษัท เพื่อเทียบด้วยสายตาทีละหน้า
 *  1 หนังสือยืนยันค่าจัดการพลังงาน (สำหรับการไฟฟ้าส่วนภูมิภาค)
 *  2 สรุปค่าจัดการพลังงาน (สำหรับผู้รับบริการ)
 *  3 ใบสรุปรายละเอียดการจัดการพลังงาน — หน้า 1/5 (ตารางรหัสหมายเหตุ)
 *  4 ข้อมูลอ่านมิเตอร์ (เทียบภาพโปรแกรม CEWE) — หน้า 2/5
 *  5 รายละเอียดตามเครื่องวัด — หน้า 3/5
 *  6 สถิติรายเดือน + ย้อนหลัง 10 ปี — หน้า 4/5
 *  7 ตารางเปรียบเทียบประมาณการ — หน้า 5/5
 */
const TOU_NAME = { on: "ON PEAK", off: "OFF PEAK", hol: "HOLIDAY" } as const;
const RATE_NAME = { on: "RATE A", off: "RATE B", hol: "RATE C" } as const;

export default async function ReportPage(props: PageProps<"/report">) {
  const sel = await resolveSelection(await props.searchParams);
  return (
    <div className="space-y-4">
      <h1 className="no-print text-xl font-bold">ใบสรุปรายละเอียดการจัดการพลังงาน (รายเดือน) — 7 หน้า (ข้อมูลเลขอ่านมิเตอร์สะสมอยู่หน้าหลังสุด)</h1>
      <SitePeriodPicker projects={sel.projects} projectId={sel.projectId} siteId={sel.siteId} period={sel.period} />
      {sel.siteId ? <Report siteId={sel.siteId} period={sel.period} /> : <div className="card p-6 text-muted">เลือกสถานที่</div>}
    </div>
  );
}

async function Report({ siteId, period }: { siteId: string; period: string }) {
  const ctx = await loadSiteContext(siteId);
  const ev = evaluateSite(ctx, period);
  if (ev.beforeStart) return <div className="card p-6 text-muted">งวดนี้อยู่ก่อนเริ่มให้บริการ</div>;
  const r = ev.result;
  const layout = visiblePages(ctx.project.hiddenReportPages);
  const lh = await getLetterhead();
  return (
    <>
      {/* ตารางในใบสรุปแน่นขึ้นเพื่อให้พอดีหน้า A4 (หน้าจอและตอนพิมพ์) */}
      <style>{`.print-page .tbl{font-size:0.8rem}.print-page .tbl th,.print-page .tbl td{padding:2px 6px}`}</style>
      <div className="no-print flex flex-wrap items-center gap-2">
        <PrintButton />
        <a className="btn" href={`/api/export/report?site=${siteId}&period=${period}`}>ส่งออก Excel</a>
        <span className="text-sm text-muted">ไปที่หน้า:</span>
        {layout.pages.map((pg) => (
          <a key={pg.n} href={`#page-${pg.n}`} className="badge bg-gray-100 hover:bg-brand-soft" title={pg.label}>{pg.no}</a>
        ))}
        {layout.total < 7 && <span className="text-xs text-muted">(ปิดไว้ {7 - layout.total} หน้า ตามตั้งค่าโครงการ)</span>}
        {!r.complete && <span className="text-sm text-bad">ข้อมูลงวดนี้ยังไม่ครบ/มีค่าผิดปกติ — ตัวเลขอาจไม่สมบูรณ์</span>}
        {r.companyCheck && (r.companyCheck.amountMatch === false || r.companyCheck.kwhMatch === false) && <span className="badge bg-red-100 text-red-700">ไม่ตรงกับเอกสารบริษัท</span>}
        {r.companyCheck?.amountMatch && <span className="badge bg-green-100 text-green-800">ยอดตรงกับเอกสารบริษัท</span>}
      </div>
      {layout.has(1) && <Page1Confirm ctx={ctx} ev={ev} lh={lh} />}
      {layout.has(2) && <Page2Customer ctx={ctx} ev={ev} lh={lh} />}
      {layout.has(3) && <Page3Detail ctx={ctx} ev={ev} />}
      {layout.has(5) && <Page5Meters ctx={ctx} ev={ev} />}
      {layout.has(6) && <Page6Stats ctx={ctx} ev={ev} />}
      {layout.has(7) && <Page7Forecast ctx={ctx} ev={ev} />}
      {layout.has(4) && <Page4MeterData ctx={ctx} ev={ev} />}
    </>
  );
}

// ---------------------------------------------------------------------------- โครงหน้า

function Sheet({
  ctx,
  n,
  audience,
  title,
  sub,
  ev,
  docHeader,
  header,
  flow,
  minScale,
  children,
}: {
  ctx: SiteContext;
  n: number;
  audience?: string;
  title: string;
  /** มีเลข "หน้า x/y" ของชุดใบสรุปรายละเอียดหรือไม่ (เลขคำนวณจากหน้าที่แสดง) */
  sub?: boolean;
  ev: SiteEval;
  docHeader?: boolean;
  /** หัวกระดาษ (โลโก้ + ข้อมูลหน่วยงาน) เหนือชื่อเอกสาร */
  header?: React.ReactNode;
  /** true = ไม่บีบให้อยู่หน้าเดียว (ไหลเป็นหลายหน้าได้ — ใช้กับหน้าเลขอ่านสะสม) */
  flow?: boolean;
  /** ย่อได้ต่ำสุดเท่าไร (ค่าตั้งต้น 0.6) */
  minScale?: number;
  children: React.ReactNode;
}) {
  const layout = visiblePages(ctx.project.hiddenReportPages);
  const me = layout.pages.find((p) => p.n === n);
  const body = (
    <div className="flex min-h-full flex-col">
      <div className="mb-2 flex items-start justify-between text-xs text-muted">
        <span className="badge bg-brand-soft text-brand">หน้าที่ {me?.no ?? n}/{layout.total} ของไฟล์</span>
        <span>ฉบับตรวจสอบโดยระบบ Billing Check</span>
      </div>
      {header}
      {audience && <div className="mb-1 text-right font-semibold">{audience}</div>}
      <div className="mb-4 text-center text-base font-bold">{title}</div>
      {docHeader && <DocHeader ev={ev} />}
      <div className="flex-1">{children}</div>
      {sub && me?.sub && <div className="mt-6 text-right text-xs">หน้า {me.sub}/{layout.detailTotal}</div>}
    </div>
  );
  return (
    <section id={`page-${n}`} className="card print-page relative mx-auto box-border w-[210mm] max-w-full scroll-mt-4 p-[10mm] text-[13px]">
      {flow ? body : <FitToPage minScale={minScale}>{body}</FitToPage>}
    </section>
  );
}

/** แถว "เลขที่เอกสาร / รหัสเครื่องวัด / วันที่ออกเอกสาร" ของหน้า 3–7 */
function DocHeader({ ev }: { ev: SiteEval }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-1">
      <div>เลขที่เอกสาร : <b>{ev.bill?.companyDocNo || "-"}</b></div>
      <div className="text-right">วันที่ออกเอกสาร : <b>{dateTH(ev.bill?.issueDate ?? ev.readDate, true)}</b></div>
      <div>รหัสเครื่องวัด : <b>{meterNos(ev)}</b></div>
    </div>
  );
}

const meterNos = (ev: SiteEval) => ev.meters.filter((m) => m.active).map((m) => m.meterNo).join(", ");

function HeaderTable({ ctx, ev, variant }: { ctx: SiteContext; ev: SiteEval; variant: "pea" | "customer" | "detail" }) {
  const p = ctx.project;
  // ค่าเดียวกับหัวตารางในหน้ากรอกเลข (อัตโนมัติ + ที่ผู้ตรวจแก้เฉพาะงวดนี้)
  const h = siteHeader(ctx, ev).values;
  const rows: [string, React.ReactNode][] = [
    // โครงการสถานที่เดียว: ชื่อเต็มอย่างเดียว · nationwide: ต่อท้ายชื่อสถานที่ (ระบุว่าเป็นสถานที่ไหน)
    ["ชื่อโครงการ", ctx.project.projectType === "single" ? h.projectName : <>{h.projectName}<br />({ctx.site.name})</>],
    ["เลขที่สัญญา", variant === "customer" ? p.customerContractNo || "-" : h.contractNo],
    ["อายุสัญญา", h.contractLife],
    ["วันที่เริ่มให้บริการ", h.serviceStart],
    ["ค่าจัดการพลังงานเดือน", h.feeMonth],
    ["งวดการจ่ายเงินที่", h.periodNo],
    ["ประเภทอัตรา", h.tariffType],
    ["วันที่อ่านหน่วย", h.readDate],
  ];
  if (variant !== "customer") rows.push(["อัตราส่วนแบ่งค่าจัดการพลังงาน", h.shareRatio]);
  rows.push([variant === "detail" ? "หมายเลขเครื่องวัด" : "รหัสเครื่องวัด", h.meterNos]);
  return (
    <table className="tbl mb-5">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <td className="w-60">{k}</td>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function sumTou(ev: SiteEval, f: "latest" | "previous"): Tou | null {
  const ms = ev.meters.filter((m) => m.active && m[f]);
  if (!ms.length) return null;
  return {
    on: ms.reduce((a, m) => a.plus(m[f]!.on), D(0)),
    off: ms.reduce((a, m) => a.plus(m[f]!.off), D(0)),
    hol: ms.reduce((a, m) => a.plus(m[f]!.hol), D(0)),
  };
}

/** ตาราง "รายละเอียดการจัดการพลังงานไฟฟ้าภาพรวม" (หน้า 1–2) */
function OverallTable({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const r = ev.result;
  const active = ev.meters.filter((m) => m.active);
  const latest = sumTou(ev, "latest");
  const prev = ev.index > 1 ? sumTou(ev, "previous") : null;
  return (
    <>
      <h3 className="mb-1 text-center font-semibold">รายละเอียดการจัดการพลังงานไฟฟ้าภาพรวม</h3>
      <table className="tbl mb-5">
        <thead>
          <tr>
            <th>จำนวนเครื่องวัด</th>
            <th>{ev.meters.filter((m) => m.active).length}</th>
            <th>เครื่อง</th>
            <th>ช่วงเวลาที่อ่านหน่วย</th>
            <th>{dateSlashTH(ev.range.start)}-{dateSlashTH(ev.range.end)}</th>
          </tr>
          <tr>
            <th>TOU Period</th>
            <th>RATE ค่าไฟฟ้า</th>
            <th>เลขที่อ่านหน่วยครั้งล่าสุด</th>
            <th>เลขที่อ่านหน่วยครั้งก่อน</th>
            <th>ปริมาณการใช้ไฟฟ้าเดือนปัจจุบัน (หน่วย)</th>
          </tr>
        </thead>
        {active.length > 1 && ctx.project.meterLayout !== "combined" ? (
          // หลายเครื่องวัด: แสดงทีละเครื่อง (หมายเลข + ชื่อ) แบบในเอกสารบริษัท
          active.map((m, idx) => {
            const mp = ev.index > 1 ? m.previous : null;
            return (
              <tbody key={m.meterId}>
                <tr className="bg-gray-50">
                  <td className="text-center">{idx + 1}</td>
                  <td colSpan={2} className="text-center">หมายเลขเครื่องวัด {m.meterNo}{m.isProblem ? " (มิเตอร์มีปัญหา — ใช้หน่วยที่กรอกเอง)" : ""}</td>
                  <td colSpan={2} className="text-right">{m.name}</td>
                </tr>
                {TOU_KEYS.map((k) => (
                  <tr key={k}>
                    <td>kWh {TOU_NAME[k]}</td>
                    <td>{RATE_NAME[k]}</td>
                    <td className="num">{kwh(m.latest?.[k])}</td>
                    <td className="num">{mp ? kwh(mp[k]) : "-"}</td>
                    <td className="num">{kwh(m.usage.kwh?.[k])}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2}>รวมหน่วยการจัดการพลังงาน</td>
                  <td className="num">{m.latest ? kwh(touSum(m.latest)) : "-"}</td>
                  <td className="num">{mp ? kwh(touSum(mp)) : "-"}</td>
                  <td className="num">{m.usage.kwh ? kwh(touSum(m.usage.kwh)) : "-"}</td>
                </tr>
              </tbody>
            );
          })
        ) : (
          <tbody>
            {TOU_KEYS.map((k) => (
              <tr key={k}>
                <td className="text-center">kWh {TOU_NAME[k]}</td>
                <td className="text-center">{RATE_NAME[k]}</td>
                <td className="num">{kwh(latest?.[k])}</td>
                <td className="num">{prev ? kwh(prev[k]) : "-"}</td>
                <td className="num">{r.metersComplete ? kwh(r.kwh[k]) : "-"}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2} className="text-center">รวมหน่วยการจัดการพลังงาน</td>
              <td className="num">{latest ? kwh(touSum(latest)) : "-"}</td>
              <td className="num">{prev ? kwh(touSum(prev)) : "-"}</td>
              <td className="num">{r.metersComplete ? kwh(r.totalKwh) : "-"}</td>
            </tr>
          </tbody>
        )}
      </table>
      {active.some((m) => m.isProblem) && (
        <p className="-mt-3 mb-3 text-xs text-orange-700">
          * มิเตอร์ {active.filter((m) => m.isProblem).map((m) => m.meterNo).join(", ")} มีปัญหา ไม่มีเลขอ่านงวดนี้ — ใช้หน่วยที่กรอกเอง (ดูหมายเหตุงวด)
        </p>
      )}
    </>
  );
}

/** ตาราง "รายการคำนวณค่าจัดการพลังงาน" (หน้า 1–2) */
function CalcTable({ ev, withShares }: { ctx: SiteContext; ev: SiteEval; withShares: boolean }) {
  const r = ev.result;
  return (
    <>
      <h3 className="mb-1 text-center font-semibold">รายการคำนวณค่าจัดการพลังงานจากการผลิตพลังงานไฟฟ้า</h3>
      <table className="tbl">
        <thead>
          <tr>
            <th rowSpan={2}>TOU Rate</th>
            <th rowSpan={2}>ปริมาณพลังงานไฟฟ้า (หน่วย)</th>
            <th colSpan={2}>อัตราค่าไฟฟ้าฐาน(บาท/หน่วย)</th>
            <th rowSpan={2}>รวมเป็นเงิน (บาท)<br />*ไม่รวมภาษีมูลค่าเพิ่ม</th>
          </tr>
          <tr>
            <th>อัตราค่าไฟฟ้าปกติ</th>
            <th>หักส่วนลด {r.discountPct ? pct(r.discountPct.on, 0) : ""}</th>
          </tr>
        </thead>
        <tbody>
          {TOU_KEYS.map((k) => (
            <tr key={k}>
              <td className="text-center">kWh {TOU_NAME[k]}</td>
              <td className="num">{r.metersComplete ? kwh(r.kwh[k]) : "-"}</td>
              <td className="num">{ev.baseRate?.[k].toFixed(4) ?? "-"}</td>
              <td className="num">{ev.paidRate?.[k].toFixed(4) ?? "-"}</td>
              <td className="num">{baht(r.amountLines?.[k])}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={4}><u>รวมค่าจัดการพลังงานไฟฟ้าหลังหักส่วนลด</u></td>
            <td className="num"><u>{baht(r.amount)}</u></td>
          </tr>
          {withShares && (
            <>
              <tr className="total">
                <td colSpan={4}><u>ส่วนแบ่งค่าจัดการพลังงานให้กฟภ. โดยคิดเป็น {ev.share?.pea.toString()}% จากผลรวมค่าพลังงานไฟฟ้าหลังหักส่วนลด</u></td>
                <td className="num"><u>{baht(r.peaShare)}</u></td>
              </tr>
              <tr className="total">
                <td colSpan={4}><u>ส่วนแบ่งค่าจัดการพลังงานให้บริษัทฯ โดยคิดเป็น {ev.share?.company.toString()}% จากผลรวมค่าพลังงานไฟฟ้าหลังหักส่วนลด</u></td>
                <td className="num"><u>{baht(r.companyShare)}</u></td>
              </tr>
            </>
          )}
        </tbody>
      </table>
      <p className="mt-3">การไฟฟ้าส่วนภูมิภาคได้ตรวจสอบและยืนยันว่าข้อมูลข้างต้นถูกต้อง</p>
      {ev.bill?.note?.trim() && (
        <p className="mt-1 whitespace-pre-line font-semibold" style={{ color: "#dc2626" }}>
          หมายเหตุ : {ev.bill.note.trim()}
        </p>
      )}
      {r.issues.length > 0 && (
        <ul className="no-print mt-3 text-sm text-bad">
          {r.issues.map((i, n) => <li key={n}>• {i.message}</li>)}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------- หน้า 1–2

/** หน้า 1–2 แยกรายมิเตอร์: ไม่เกินนี้บีบให้อยู่หน้าเดียว · เกินนี้ขึ้นหน้าใหม่ได้ */
const MAX_METERS_ONE_PAGE = 6;

/** หัวกระดาษ: โลโก้ (ซ้าย) + ข้อมูลหน่วยงาน (ขวา) */
function Letterhead({ logo, lines, fallback }: { logo: string | null; lines: string; fallback: string }) {
  const rows = lines.split("\n").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="mb-3 flex items-center gap-4 border-b border-line pb-3">
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL จากฐานข้อมูล
        <img src={logo} alt="" className="h-16 max-w-48 object-contain" />
      ) : (
        <div className="text-base font-bold">{fallback}</div>
      )}
      {rows.length > 0 && (
        <div className="ml-auto text-right text-xs leading-5">
          {rows.map((r, i) => <div key={i} className={i === 0 ? "font-semibold" : ""}>{r}</div>)}
        </div>
      )}
    </div>
  );
}

function Page1Confirm({ ctx, ev, lh }: { ctx: SiteContext; ev: SiteEval; lh: Letterhead }) {
  return (
    <Sheet ctx={ctx} n={1} minScale={0.5} flow={ev.meters.filter((m) => m.active).length > MAX_METERS_ONE_PAGE} header={<Letterhead logo={lh.companyLogo} lines={lh.info || ctx.project.company} fallback={ctx.project.company || "บริษัท"} />} audience="สำหรับการไฟฟ้าส่วนภูมิภาค" title="หนังสือยืนยันค่าจัดการพลังงาน" ev={ev}>
      <HeaderTable ctx={ctx} ev={ev} variant="pea" />
      <OverallTable ctx={ctx} ev={ev} />
      <CalcTable ctx={ctx} ev={ev} withShares />
    </Sheet>
  );
}

function Page2Customer({ ctx, ev, lh }: { ctx: SiteContext; ev: SiteEval; lh: Letterhead }) {
  return (
    <Sheet ctx={ctx} n={2} minScale={0.5} flow={ev.meters.filter((m) => m.active).length > MAX_METERS_ONE_PAGE} header={<Letterhead logo={lh.peaLogo} lines="" fallback="การไฟฟ้าส่วนภูมิภาค" />} audience="สำหรับผู้รับบริการ" title="สรุปค่าจัดการพลังงาน" ev={ev}>
      <HeaderTable ctx={ctx} ev={ev} variant="customer" />
      <OverallTable ctx={ctx} ev={ev} />
      <CalcTable ctx={ctx} ev={ev} withShares={false} />
    </Sheet>
  );
}

// ---------------------------------------------------------------------------- หน้า 3 (1/5)

function Page3Detail({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const active = ev.meters.filter((m) => m.active);
  const first = ev.index <= 1;
  const prevDate = first ? null : ev.range.start;
  return (
    <Sheet ctx={ctx} n={3} sub title="ใบสรุปรายละเอียดการจัดการพลังงาน" ev={ev} docHeader>
      <HeaderTable ctx={ctx} ev={ev} variant="detail" />
      <h3 className="mb-1 text-center font-semibold">รายละเอียดการจัดการพลังงานไฟฟ้าภาพรวม</h3>
      {(ctx.project.meterLayout === "combined" && active.length > 1
        ? [{
            meterId: "all",
            meterNo: active.map((m) => m.meterNo).join(", "),
            name: `รวม ${active.length} เครื่อง`,
            previous: sumTou(ev, "previous"),
            latest: sumTou(ev, "latest"),
            usage: { kwh: ev.result.metersComplete ? ev.result.kwh : null },
          }]
        : active
      ).map((m) => {
        const prev = first ? null : m.previous;
        const lt = m.latest;
        const s = (t: Tou | null) => (t ? kwh(touSum(t)) : "-");
        const codes: [string, string, string, string, string][] = [
          ["095", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งก่อน", prevDate ? dateTHShort(prevDate) : "-", "วัน-เดือน-ปี และเวลา ที่ Reset ครั้งสุดท้าย", dateTHShort(ev.readDate)],
          ["111", "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งก่อน", s(prev), "กิโลวัตต์-ชั่วโมง รวม Reset ครั้งสุดท้าย", s(lt)],
          ["010", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งก่อน", prev ? kwh(prev.on) : "-", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งสุดท้าย", kwh(lt?.on)],
          ["020", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งก่อน", prev ? kwh(prev.off) : "-", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งสุดท้าย", kwh(lt?.off)],
          ["030", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งก่อน", prev ? kwh(prev.hol) : "-", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งสุดท้าย", kwh(lt?.hol)],
        ];
        const notStored: [string, string, string][] = [
          ["050", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งสุดท้าย"],
          ["060", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งสุดท้าย"],
          ["070", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งก่อน", "กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งสุดท้าย"],
          ["015", "กิโลวัตต์สะสม Rate A ปัจจุบัน", "กิโลวัตต์สะสม Rate A ปัจจุบัน"],
          ["016", "กิโลวัตต์สะสม Rate B ปัจจุบัน", "กิโลวัตต์สะสม Rate B ปัจจุบัน"],
          ["017", "กิโลวัตต์สะสม Rate C ปัจจุบัน", "กิโลวัตต์สะสม Rate C ปัจจุบัน"],
          ["222", "กิโลวาร์-ชั่วโมงรวม Reset ครั้งก่อน", "กิโลวาร์-ชั่วโมงรวม Reset ครั้งสุดท้าย"],
          ["280", "กิโลวาร์สูงสุด Reset ครั้งก่อน", "กิโลวาร์สูงสุด Reset ครั้งสุดท้าย"],
          ["118", "กิโลวาร์สะสม Reset ครั้งก่อน", "กิโลวาร์สะสม Reset ครั้งสุดท้าย"],
        ];
        return (
          <div key={m.meterId} className="mb-5">
            <table className="tbl mb-3">
              <tbody>
                <tr>
                  <th>หมายเลขเครื่องวัด</th>
                  <td className="text-center">{m.meterNo}{m.name ? ` — ${m.name}` : ""}</td>
                  <th>ช่วงเวลาที่อ่านหน่วย</th>
                  <td className="text-center">{dateSlashTH(ev.range.start)}-{dateSlashTH(ev.range.end)}</td>
                </tr>
              </tbody>
            </table>
            <table className="tbl mb-3">
              <thead>
                <tr>
                  <th>TOU Period</th>
                  <th>RATE ค่าไฟฟ้า</th>
                  <th>เลขที่อ่านหน่วยครั้งล่าสุด (kwh)</th>
                  <th>เลขที่อ่านหน่วยครั้งก่อน (kwh)</th>
                  <th>ปริมาณการใช้ไฟฟ้าเดือนปัจจุบัน</th>
                </tr>
              </thead>
              <tbody>
                {TOU_KEYS.map((k) => (
                  <tr key={k}>
                    <td className="text-center">{TOU_NAME[k]}</td>
                    <td className="text-center">{RATE_NAME[k]}</td>
                    <td className="num">{kwh(lt?.[k])}</td>
                    <td className="num">{prev ? kwh(prev[k]) : "-"}</td>
                    <td className="num">{kwh(m.usage.kwh?.[k])}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2} className="text-center">kWh TOTAL</td>
                  <td className="num">{s(lt)}</td>
                  <td className="num">{s(prev)}</td>
                  <td className="num">{m.usage.kwh ? kwh(touSum(m.usage.kwh)) : "-"}</td>
                </tr>
              </tbody>
            </table>
            <div className="mb-1">หมายเหตุ</div>
            <table className="tbl">
              <thead>
                <tr><th>รหัส</th><th>ความหมาย</th><th>ค่าที่อ่านได้</th><th>รหัส</th><th>ความหมาย</th><th>ค่าที่อ่านได้</th></tr>
              </thead>
              <tbody>
                {codes.map(([c, a, av, b, bv]) => (
                  <tr key={c}>
                    <td className="text-center">{c}</td><td>{a}</td><td className="num">{av}</td>
                    <td className="text-center">{c}</td><td>{b}</td><td className="num">{bv}</td>
                  </tr>
                ))}
                {notStored.map(([c, a, b]) => (
                  <tr key={c} className="text-muted">
                    <td className="text-center">{c}</td><td>{a}</td><td className="num text-xs">ไม่ได้บันทึก</td>
                    <td className="text-center">{c}</td><td>{b}</td><td className="num text-xs">ไม่ได้บันทึก</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-muted">รหัส 050–118 (ค่า Demand / kVAr) ไม่ใช้คำนวณค่าจัดการพลังงาน จึงไม่ได้บันทึกในระบบ</p>
          </div>
        );
      })}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------- หน้า 4 (2/5)

/** ตัวเลขแบบที่โปรแกรม CEWE แสดง (ไม่คั่นหลักพัน ตัดศูนย์ท้าย) */
const raw = (v: { toString(): string } | null | undefined) => (v == null ? "" : D(v.toString()).toDecimalPlaces(4).toString());
const ceweTime = (d: Date) => {
  const x = toDateOnly(d);
  return `${x.getUTCMonth() + 1}/${x.getUTCDate()}/${x.getUTCFullYear()} 00:00`;
};

function Page4MeterData({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const bills = new Map(ctx.site.bills.map((b) => [b.period, b]));
  const rows = ctx.site.meters.flatMap((m) =>
    m.readings
      .filter((r) => r.period <= ev.period)
      .map((r) => ({ m, r, readDate: bills.get(r.period)?.readDate ?? null })),
  );
  return (
    <Sheet ctx={ctx} n={4} flow sub title="ข้อมูลเลขอ่านมิเตอร์สะสม (เทียบกับภาพโปรแกรมอ่านมิเตอร์ในไฟล์บริษัท)" ev={ev}>
      <p className="mb-2 text-xs text-muted">เรียงคอลัมน์เหมือนตาราง Data Table ของโปรแกรม CEWE: Name · Time · Total kWh Total · Rate A · Rate B · Rate C (ตัวเลขรูปแบบเดียวกับโปรแกรม ไม่คั่นหลักพัน)</p>
      <table className="tbl">
        <thead>
          <tr><th>Name</th><th>Time</th><th>Total kWh Total</th><th>Total kWh Rate A</th><th>Total kWh Rate B</th><th>Total kWh Rate C</th><th>งวด</th></tr>
        </thead>
        <tbody>
          {rows.map(({ m, r, readDate }) => (
            <tr key={r.id} className={r.period === ev.period ? "bg-yellow-50 font-semibold" : ""}>
              <td>CEWE ({m.meterNo})</td>
              <td>{readDate ? ceweTime(readDate) : "-"}</td>
              <td className="num">{raw(D(r.onPeak).plus(r.offPeak).plus(r.holiday))}</td>
              <td className="num">{raw(r.onPeak)}</td>
              <td className="num">{raw(r.offPeak)}</td>
              <td className="num">{raw(r.holiday)}</td>
              <td className="text-center text-xs">{periodLabelTH(r.period)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">แถวสีเหลือง = งวดของเอกสารนี้ · ค่า Demand (Prev kW Demand / Time of kW Demand) ไม่ได้บันทึกในระบบ</p>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------- หน้า 5 (3/5)

function Page5Meters({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const active = ev.meters.filter((m) => m.active);
  const latest = sumTou(ev, "latest");
  const prev = ev.index > 1 ? sumTou(ev, "previous") : null;
  return (
    <Sheet ctx={ctx} n={5} sub title="ใบสรุปรายละเอียดการจัดการพลังงาน" ev={ev} docHeader>
      <HeaderTable ctx={ctx} ev={ev} variant="detail" />
      <h3 className="mb-1 text-center font-semibold">รายละเอียดการจัดการพลังงานตามเครื่องวัดพลังงาน</h3>
      <table className="tbl">
        <thead>
          <tr>
            <th rowSpan={2}>ลำดับ</th>
            <th rowSpan={2}>รายการ</th>
            <th colSpan={2}>kwh Rate A</th>
            <th colSpan={2}>kwh Rate B</th>
            <th colSpan={2}>kwh Rate C</th>
            <th>kwh Total</th>
          </tr>
          <tr>
            {TOU_KEYS.map((k) => [<th key={k + "l"}>ครั้งล่าสุด</th>, <th key={k + "p"}>ครั้งก่อน</th>])}
            <th>หน่วยไฟฟ้ารวม</th>
          </tr>
        </thead>
        <tbody>
          {active.map((m, i) => (
            <tr key={m.meterId}>
              <td className="text-center">{i + 1}</td>
              <td>เครื่องวัดรหัส {m.meterNo}<br />-{m.name || ctx.site.name}</td>
              {TOU_KEYS.map((k) => [
                <td key={k + "l"} className="num">{kwh(m.latest?.[k])}</td>,
                <td key={k + "p"} className="num">{ev.index > 1 ? kwh(m.previous?.[k]) : "-"}</td>,
              ])}
              <td className="num">{m.usage.kwh ? kwh(touSum(m.usage.kwh)) : "-"}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={2} className="text-center">รวม</td>
            {TOU_KEYS.map((k) => [
              <td key={k + "l"} className="num">{kwh(latest?.[k])}</td>,
              <td key={k + "p"} className="num">{prev ? kwh(prev[k]) : "-"}</td>,
            ])}
            <td className="num">{ev.result.metersComplete ? kwh(ev.result.totalKwh) : "-"}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-3">หมายเหตุ ปริมาณพลังงานไฟฟ้าที่ผลิตขึ้นจริงจะถูกควบคุมโดยอุปกรณ์ Zero export</p>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------- หน้า 6 (4/5)

function Page6Stats({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const { y } = parsePeriod(ev.period);
  const stats = calendarYearStats(ctx, y, ev.period);
  const amountMode = ctx.project.statsBaht === "amount";
  const hist = yearlyHistory(ctx, 9, ev.period);
  return (
    <Sheet ctx={ctx} n={6} sub title="ใบสรุปรายละเอียดจัดการพลังงาน" ev={ev} docHeader>
      <div className="mb-1 grid grid-cols-3 font-semibold">
        <span></span>
        <span className="text-center">สถิติการจัดการพลังงานรายเดือน</span>
        <span className="text-right">ปี : {y + 543}</span>
      </div>
      <table className="tbl mb-5">
        <thead>
          <tr>
            <th rowSpan={2}>เดือน</th>
            <th colSpan={2}>kWh Rate A</th>
            <th colSpan={2}>kWh Rate B</th>
            <th colSpan={2}>kWh Rate C</th>
            <th rowSpan={2}>รวมปริมาณพลังงานไฟฟ้า (หน่วย)</th>
            <th rowSpan={2}>ค่าจัดการพลังงาน (บาท)</th>
          </tr>
          <tr>
            {[0, 1, 2].map((i) => [<th key={i + "u"}>หน่วย</th>, <th key={i + "b"}>บาท</th>])}
          </tr>
        </thead>
        <tbody>
          {stats.months.map(({ period, ev: e, has }, i) => {
            const r = e.result;
            return (
              <tr key={period}>
                <td className="text-center">{TH_MONTHS_FULL[i]}</td>
                {TOU_KEYS.map((k) => [
                  <td key={k + "u"} className="num">{has ? kwh(r.kwh[k]) : ""}</td>,
                  // บาท: SPP = อัตราหลังหักส่วนลด (บาท/หน่วย) · TC = ยอดเงินของอัตรานั้น (ตั้งค่าต่อโครงการ)
                  <td key={k + "b"} className="num">{!has ? "" : amountMode ? baht(r.amountLines?.[k]) : kwh(e.paidRate?.[k])}</td>,
                ])}
                <td className="num">{has ? kwh(r.totalKwh) : ""}</td>
                <td className="num">{has ? baht(r.amount) : ""}</td>
              </tr>
            );
          })}
          <YearTotalRow stats={stats} amountMode={amountMode} />
        </tbody>
      </table>
      <div className="mb-1 text-center font-semibold">สถิติการจัดการพลังงานย้อนหลัง 10 ปี</div>
      <table className="tbl">
        <thead>
          <tr>
            <th>ปี</th>
            <th>หน่วยไฟฟ้าสูงสุดในรอบปี (kWh)</th>
            <th>หน่วยไฟฟ้าต่ำสุดในรอบปี (kWh)</th>
            <th>รวมปริมาณพลังงานไฟฟ้าในรอบปี (หน่วย)</th>
            <th>รวมค่าจัดการพลังงานในรอบปี (บาท)</th>
          </tr>
        </thead>
        <tbody>
          {hist.map((h) => (
            <tr key={h.yearBE}>
              <td className="text-center">{h.yearBE}</td>
              <td className="num">{h.count ? kwh(h.max) : ""}</td>
              <td className="num">{h.count ? kwh(h.min) : ""}</td>
              <td className="num">{h.count ? kwh(h.kwh) : ""}</td>
              <td className="num">{h.count ? baht(h.amount) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3">หมายเหตุ ปริมาณพลังงานไฟฟ้าที่ผลิตขึ้นจริงจะถูกควบคุมโดยอุปกรณ์ Zero export</p>
    </Sheet>
  );
}

function YearTotalRow({ stats, amountMode }: { stats: ReturnType<typeof calendarYearStats>; amountMode: boolean }) {
  const t = stats.totals;
  return (
    <tr className="total">
      <td className="text-center">รวม</td>
      <td className="num">{kwh(t.kwhOn)}</td>
      <td className="num">{amountMode ? baht(t.bahtOn) : ""}</td>
      <td className="num">{kwh(t.kwhOff)}</td>
      <td className="num">{amountMode ? baht(t.bahtOff) : ""}</td>
      <td className="num">{kwh(t.kwhHol)}</td>
      <td className="num">{amountMode ? baht(t.bahtHol) : ""}</td>
      <td className="num">{kwh(t.kwh)}</td>
      <td className="num">{baht(t.amount)}</td>
    </tr>
  );
}

// ---------------------------------------------------------------------------- หน้า 7 (5/5)

function Page7Forecast({ ctx, ev }: { ctx: SiteContext; ev: SiteEval }) {
  const c = contractYearComparison(ctx, ev.contractYear, ev.period);
  return (
    <Sheet ctx={ctx} n={7} sub title="ใบสรุปรายละเอียดจัดการพลังงาน" ev={ev} docHeader>
      <div className="mb-1 text-center font-semibold">ค่าพลังงานไฟฟ้าประมาณการของปี {c.titleYearBE}</div>
      <table className="tbl">
        <thead>
          <tr>
            <th colSpan={9}>ตารางเปรียบเทียบค่าพลังงานที่ผลิตได้จริงและค่าประมาณการ</th>
          </tr>
          <tr>
            <th rowSpan={2}>เดือนที่</th>
            <th colSpan={2}>พลังงานไฟฟ้าประมาณการต่อเดือน (ข้อเสนอโครงการ)</th>
            <th colSpan={3}>พลังงานไฟฟ้าที่ผลิตได้จริง</th>
            <th colSpan={3}>ส่วนต่าง</th>
          </tr>
          <tr>
            <th>หน่วย/เดือน</th>
            <th>บาท/เดือน</th>
            <th>หน่วย/เดือน</th>
            <th>บาท/เดือน</th>
            <th>ภายหลังส่วนลด</th>
            <th>หน่วย/เดือน</th>
            <th>บาท/เดือน</th>
            <th>อัตราส่วนต่าง(%)</th>
          </tr>
        </thead>
        <tbody>
          {c.rows.map((row) => {
            const r = row.ev?.result;
            return (
              <tr key={row.monthNo}>
                <td className="whitespace-nowrap">{row.label}</td>
                <td className="num">{kwh(row.forecast?.kwh, "")}</td>
                <td className="num">{baht(row.forecast?.baht, "")}</td>
                <td className="num">{r ? kwh(r.totalKwh) : ""}</td>
                <td className="num">{r ? baht(r.baseAmount) : ""}</td>
                <td className="num">{r ? baht(r.amount) : ""}</td>
                <td className="num">{r ? kwh(r.diffKwh) : ""}</td>
                <td className="num">{r ? baht(r.diffBaht) : ""}</td>
                <td className="num">{r ? pct(r.diffPct) : ""}</td>
              </tr>
            );
          })}
          <tr className="total">
            <td className="text-center">รวม</td>
            <td className="num">{kwh(c.year?.kwh, "")}</td>
            <td className="num">{baht(c.year?.baht, "")}</td>
            <td className="num">{c.anyActual ? kwh(c.sum.kwh) : ""}</td>
            <td className="num">{c.anyActual ? baht(c.sum.base) : ""}</td>
            <td className="num">{c.anyActual ? baht(c.sum.amount) : ""}</td>
            <td className="num">{c.anyActual && c.sum.fKwhElapsed.gt(0) ? kwh(c.diffKwh) : ""}</td>
            <td className="num">{c.anyActual && c.sum.fBahtElapsed.gt(0) ? baht(c.sum.diffBaht) : ""}</td>
            <td className="num">{c.diffPct ? pct(c.diffPct) : ""}</td>
          </tr>
        </tbody>
      </table>
      {!c.year && <p className="no-print mt-2 text-sm text-warn">ยังไม่ได้กรอกประมาณการของปีสัญญาที่ {ev.contractYear} (ตั้งค่าที่หน้าสถานที่)</p>}
    </Sheet>
  );
}
