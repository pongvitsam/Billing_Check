"use server";

import { REPORT_PAGES } from "@/lib/reportPages";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { audit, requireProjectEditor, requireSiteEditor, requireUser, requireWriter } from "@/lib/auth";
import { D } from "@/lib/calc/decimal";
import { paidFromDiscount, tou } from "@/lib/calc/billing";
import { parseMonthRange } from "@/lib/calc/forecast";
import { isValidPeriod, defaultFirstPeriod } from "@/lib/calc/period";
import type { ActionResult } from "@/components/ActionForm";
import type { Prisma } from "@/generated/prisma/client";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const date = (v: string) => (v ? new Date(v + "T00:00:00Z") : null);
function dec(f: FormData, k: string, label: string, errors: string[], opts: { required?: boolean; min?: number; dp?: number } = {}) {
  const v = s(f, k).replace(/,/g, "");
  if (!v) {
    if (opts.required) errors.push(`${label}: ต้องกรอก`);
    return null;
  }
  if (!/^-?\d+(\.\d+)?$/.test(v)) {
    errors.push(`${label}: ต้องเป็นตัวเลข`);
    return null;
  }
  if (opts.dp !== undefined && (v.split(".")[1]?.length ?? 0) > opts.dp) errors.push(`${label}: ทศนิยมไม่เกิน ${opts.dp} ตำแหน่ง`);
  if (opts.min !== undefined && Number(v) < opts.min) errors.push(`${label}: ต้องไม่น้อยกว่า ${opts.min}`);
  return v;
}
const done = (message: string): ActionResult => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};

// ---------------------------------------------------------------- ตัวอ่านฟอร์มที่ใช้ร่วมกัน

/** ส่วนแบ่ง กฟภ./บริษัท */
function parseTerm(f: FormData, errors: string[]) {
  const pea = dec(f, "peaSharePct", "ส่วนแบ่ง กฟภ. %", errors, { required: true, min: 0 });
  let co = dec(f, "companySharePct", "ส่วนแบ่งบริษัท %", errors, { min: 0 });
  if (pea && !co) co = D(100).minus(pea).toString();
  if (pea && co && !D(pea).plus(co).eq(100)) errors.push(`ส่วนแบ่งรวมต้อง = 100% (ตอนนี้ ${D(pea).plus(co)}%)`);
  return pea && co ? { peaSharePct: pea, companySharePct: co } : null;
}

/** เรทฐาน (บังคับ) + เรทจ่ายจริง หรือ % ส่วนลดตามสัญญา */
function parseRate(f: FormData, errors: string[]) {
  const base = {
    on: dec(f, "baseOn", "เรทฐาน On-peak", errors, { required: true, min: 0, dp: 4 }),
    off: dec(f, "baseOff", "เรทฐาน Off-peak", errors, { required: true, min: 0, dp: 4 }),
    hol: dec(f, "baseHol", "เรทฐาน Holiday", errors, { required: true, min: 0, dp: 4 }),
  };
  let paid: { on: string; off: string; hol: string } | null = null;
  if (s(f, "mode") === "discount") {
    const d = [
      dec(f, "discOn", "ส่วนลด On %", errors, { required: true, min: 0 }),
      dec(f, "discOff", "ส่วนลด Off %", errors, { required: true, min: 0 }),
      dec(f, "discHol", "ส่วนลด Holiday %", errors, { required: true, min: 0 }),
    ];
    if (base.on && base.off && base.hol && d.every(Boolean)) {
      const p = paidFromDiscount(tou(base.on, base.off, base.hol), tou(d[0]!, d[1]!, d[2]!));
      paid = { on: p.on.toString(), off: p.off.toString(), hol: p.hol.toString() };
    }
  } else {
    const on = dec(f, "paidOn", "เรทจ่ายจริง On-peak", errors, { required: true, min: 0, dp: 4 });
    const off = dec(f, "paidOff", "เรทจ่ายจริง Off-peak", errors, { required: true, min: 0, dp: 4 });
    const hol = dec(f, "paidHol", "เรทจ่ายจริง Holiday", errors, { required: true, min: 0, dp: 4 });
    if (on && off && hol) paid = { on, off, hol };
  }
  if (!base.on || !base.off || !base.hol || !paid) return null;
  return {
    baseOnPeak: base.on,
    baseOffPeak: base.off,
    baseHoliday: base.hol,
    paidOnPeak: paid.on,
    paidOffPeak: paid.off,
    paidHoliday: paid.hol,
    note: s(f, "rateNote") || (s(f, "discountPct") ? `ส่วนลดตามสัญญา ${s(f, "discountPct")}%` : ""),
  };
}

function parseSite(f: FormData, errors: string[], projectId: string, defaultName = "") {
  const serviceStart = date(s(f, "serviceStart"));
  if (!serviceStart) errors.push("ต้องระบุวันที่เริ่มให้บริการ");
  let firstPeriod = s(f, "firstPeriod");
  if (!firstPeriod && serviceStart) firstPeriod = defaultFirstPeriod(serviceStart);
  if (serviceStart && !isValidPeriod(firstPeriod)) errors.push("เดือนของงวดที่ 1 ต้องเป็นรูปแบบ YYYY-MM");
  const readDay = Number(s(f, "readDay") || serviceStart?.getUTCDate() || 1);
  if (!(readDay >= 1 && readDay <= 31)) errors.push("วันที่อ่านหน่วยตามปกติต้องอยู่ระหว่าง 1-31");
  const data = {
    projectId,
    code: s(f, "siteCode"),
    name: s(f, "siteName") || defaultName,
    peaRegion: s(f, "peaRegion"),
    kwp: dec(f, "kwp", "ขนาดติดตั้งตามสัญญา kWp", errors, { min: 0 }),
    kwpActual: dec(f, "kwpActual", "ขนาดติดตั้งจริง kWp", errors, { min: 0 }),
    tariffType: s(f, "tariffType"),
    serviceStart: serviceStart!,
    firstPeriod,
    readDay,
    degradationPct: dec(f, "degradationPct", "อัตราเสื่อม", errors, { min: 0 }) ?? "0",
    sortOrder: Number(s(f, "sortOrder") || 100),
    active: f.has("active") ? f.getAll("active").includes("1") : true,
    notes: s(f, "siteNotes"),
  };
  if (!data.name) errors.push("ต้องกรอกชื่อสถานที่");
  return data;
}

type MeterInput = { meterNo: string; name: string };

/** เครื่องวัด: เพิ่มทีละเครื่อง — ฟิลด์ meterNo[] และ meterName[] (มิเตอร์ใหม่ ค่าเริ่มต้น = 0) */
async function parseMeters(f: FormData, errors: string[]): Promise<MeterInput[]> {
  const nos = f.getAll("meterNo").map((x) => String(x).trim().toUpperCase());
  const names = f.getAll("meterName").map((x) => String(x).trim());
  const list: MeterInput[] = [];
  nos.forEach((meterNo, i) => {
    if (!meterNo) return;
    if (list.some((m) => m.meterNo === meterNo)) errors.push(`หมายเลขเครื่องวัด ${meterNo} กรอกซ้ำ`);
    else list.push({ meterNo, name: names[i] ?? "" });
  });
  if (!list.length) errors.push("ต้องเพิ่มเครื่องวัดอย่างน้อย 1 เครื่อง");
  const dup = list.length ? await prisma.meter.findMany({ where: { meterNo: { in: list.map((m) => m.meterNo) } }, select: { meterNo: true } }) : [];
  if (dup.length) errors.push(`หมายเลขเครื่องวัดมีอยู่แล้วในระบบ: ${dup.map((d) => d.meterNo).join(", ")}`);
  return list;
}

/**
 * ตารางประเมินค่าจัดการพลังงานรายปี: fy_kwh_N, fy_savings_N (ค่าผลประหยัด), fy_fee_N (ค่าจัดการ/ปี), fy_agency_N
 * baht (ที่ใช้เทียบ) = คอลัมน์ตาม basis ของโครงการ — บังคับกรอกหน่วย/ปี + คอลัมน์นั้น
 */
function parseForecast(f: FormData, lifeYears: number, errors: string[], requireAll: boolean, basis: string) {
  const useFee = basis !== "savings";
  const usedLabel = useFee ? "ค่าจัดการพลังงาน/ปี" : "ค่าผลประหยัด/ปี";
  const rows: { yearNo: number; kwh: string; baht: string; savingsBaht: string | null; feeBaht: string | null; agencyBaht: string | null }[] = [];
  const missing: number[] = [];
  for (let n = 1; n <= lifeYears; n++) {
    const kwh = dec(f, `fy_kwh_${n}`, `ปีที่ ${n} หน่วย/ปี`, errors, { min: 0, dp: 4 });
    const savings = dec(f, `fy_savings_${n}`, `ปีที่ ${n} ค่าผลประหยัด`, errors, { min: 0, dp: 2 });
    const fee = dec(f, `fy_fee_${n}`, `ปีที่ ${n} ค่าจัดการพลังงาน`, errors, { min: 0, dp: 2 });
    const agency = dec(f, `fy_agency_${n}`, `ปีที่ ${n} ผลประหยัดหน่วยงาน`, errors, { min: 0, dp: 2 });
    const used = useFee ? fee : savings;
    if (kwh === null && used === null) {
      missing.push(n);
      continue;
    }
    if (kwh === null || used === null) {
      errors.push(`ปีที่ ${n}: ต้องกรอกทั้งหน่วย/ปี และ${usedLabel}`);
      continue;
    }
    rows.push({ yearNo: n, kwh, baht: used, savingsBaht: savings, feeBaht: fee, agencyBaht: agency });
  }
  if (requireAll && missing.length) errors.push(`ตารางประเมินค่าจัดการพลังงานต้องครบ ${lifeYears} ปี (ยังขาดปีที่ ${missing.join(", ")})`);
  return rows;
}

async function createSiteWithChildren(
  tx: Prisma.TransactionClient,
  site: ReturnType<typeof parseSite>,
  meters: MeterInput[],
  forecast: ReturnType<typeof parseForecast>,
) {
  const created = await tx.site.create({ data: site });
  for (const [i, m] of meters.entries())
    await tx.meter.create({
      data: { siteId: created.id, meterNo: m.meterNo, name: m.name, installedAt: site.serviceStart, initOnPeak: 0, initOffPeak: 0, initHoliday: 0, sortOrder: (i + 1) * 10 },
    });
  if (forecast.length) await tx.forecastYear.createMany({ data: forecast.map((r) => ({ ...r, siteId: created.id })) });
  return created;
}

// ---------------------------------------------------------------- โครงการ
function parseProjectInfo(f: FormData, errors: string[]) {
  const lifeYears = Number(s(f, "lifeYears"));
  if (![20, 25].includes(lifeYears)) errors.push("อายุโครงการต้องเป็น 20 หรือ 25 ปี");
  const projectType = s(f, "projectType") === "single" ? "single" : "nationwide";
  const data = {
    name: s(f, "name"),
    fullName: s(f, "fullName"),
    contractNo: s(f, "contractNo"),
    customerContractNo: s(f, "customerContractNo"),
    company: s(f, "company"),
    customer: s(f, "customer"),
    inspector: s(f, "inspector"),
    department: s(f, "department"),
    projectType,
    peaNexusPhase: projectType === "nationwide" ? s(f, "peaNexusPhase") : "",
    forecastBasis: s(f, "forecastBasis") === "savings" ? "savings" : "fee",
    companyShareMethod: "remainder", // ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ. (วิธีเดียวที่ใช้)
    lifeYears,
    active: f.has("active") ? f.getAll("active").includes("1") : true,
    notes: s(f, "notes"),
    ...(f.has("reportSettings")
      ? {
          hiddenReportPages: REPORT_PAGES.map((pg) => pg.n).filter((n) => !f.getAll("showPage").map(String).includes(String(n))),
          meterLayout: s(f, "meterLayout") === "combined" ? "combined" : "per_meter",
          statsBaht: s(f, "statsBaht") === "amount" ? "amount" : "rate",
        }
      : {}),
  };
  if (!data.name) errors.push("ต้องกรอกชื่อโครงการ");
  if (data.hiddenReportPages && data.hiddenReportPages.length === REPORT_PAGES.length) errors.push("ต้องแสดงใบสรุปอย่างน้อย 1 หน้า");
  if (!data.company) errors.push("ต้องกรอกบริษัทผู้ให้บริการ");
  return data;
}

/** แก้ไขข้อมูลโครงการ (รหัสโครงการระบบสร้างเอง ไม่ต้องกรอก) */
export async function saveProject(_: ActionResult, f: FormData): Promise<ActionResult> {
  const id = s(f, "id");
  const user = await requireProjectEditor(id);
  const errors: string[] = [];
  const data = parseProjectInfo(f, errors);
  // เปลี่ยนแผนกเจ้าของโครงการได้เฉพาะแอดมิน (กันผู้ใช้โอนโครงการออกจากแผนกตัวเอง)
  if (user.role !== "ADMIN") delete (data as { department?: string }).department;
  // เขต กฟภ. / kWp ของแต่ละสถานที่ในโครงการ
  const siteRows = f.getAll("siteIds").map(String).map((sid) => ({
    sid,
    peaRegion: s(f, `peaRegion_${sid}`),
    kwp: dec(f, `kwp_${sid}`, "ขนาดติดตั้งตามสัญญา kWp", errors, { min: 0 }),
    kwpActual: dec(f, `kwpActual_${sid}`, "ขนาดติดตั้งจริง kWp", errors, { min: 0 }),
  }));
  if (errors.length) return { ok: false, errors };
  const old = await prisma.project.findUniqueOrThrow({ where: { id } });
  await prisma.project.update({ where: { id }, data });
  for (const r of siteRows) {
    const site = await prisma.site.findFirst({ where: { id: r.sid, projectId: id } });
    if (!site) continue;
    const kwp = r.kwp ?? null, kwpActual = r.kwpActual ?? null;
    const same = (a: { toString(): string } | null, b: string | null) => (a === null ? b === null : b !== null && Number(a.toString()) === Number(b));
    if (site.peaRegion === r.peaRegion && same(site.kwp, kwp) && same(site.kwpActual, kwpActual)) continue;
    await prisma.site.update({ where: { id: site.id }, data: { peaRegion: r.peaRegion, kwp, kwpActual } });
    await audit(user, "site", site.id, "update", `เขต กฟภ./kWp ${site.name}`, { peaRegion: site.peaRegion, kwp: site.kwp, kwpActual: site.kwpActual }, { peaRegion: r.peaRegion, kwp, kwpActual });
  }
  let note = "";
  if (old.forecastBasis !== data.forecastBasis) {
    // เปลี่ยนคอลัมน์ที่ใช้เทียบ → คำนวณบาทประมาณการใหม่จากคอลัมน์ที่เก็บไว้
    const years = await prisma.forecastYear.findMany({ where: { site: { projectId: id } } });
    let missing = 0;
    for (const y of years) {
      const v = data.forecastBasis === "savings" ? y.savingsBaht : y.feeBaht;
      if (v === null) missing++;
      else await prisma.forecastYear.update({ where: { id: y.id }, data: { baht: v } });
    }
    note = missing ? ` — ${missing} ปีไม่มีข้อมูลคอลัมน์ใหม่ ยังใช้ค่าเดิม (กรอกเพิ่มในหน้าสถานที่)` : ` — คำนวณประมาณการใหม่ ${years.length} ปีแล้ว`;
  }
  await audit(user, "project", id, "update", `แก้ไขโครงการ ${data.name}${note}`, old, data);
  return done(`บันทึกโครงการแล้ว${note}`);
}

const newProjectCode = () => `PRJ-${Date.now().toString(36).toUpperCase()}`;

/**
 * ฟอร์ม "สร้างโครงการใหม่"
 *  - existingProjectId มีค่า → เพิ่มสถานที่ใหม่ในโครงการ Nationwide เดิม (ใช้ข้อมูล/ส่วนแบ่ง/เรทของโครงการ, เลือกตั้งเรทเฉพาะสถานที่ได้)
 *  - ไม่มี → สร้างโครงการใหม่ (สถานที่เดียว หรือ Nationwide) พร้อมสถานที่แรก
 * วันเริ่มให้บริการ = วันที่มีผลของส่วนแบ่ง/เรท = วันเริ่มของสถานที่; งวดที่ 1 คำนวณอัตโนมัติ
 */
export async function createProjectOrSite(_: ActionResult, f: FormData): Promise<ActionResult> {
  const existingId = s(f, "existingProjectId");
  // เพิ่มสถานที่ในโครงการเดิม: แอดมิน/แผนกเดียวกัน · สร้างโครงการใหม่: ผู้ใช้ทุกคน (ผู้ใช้ทั่วไปได้โครงการของแผนกตัวเอง)
  const user = existingId ? await requireProjectEditor(existingId) : await requireWriter();
  const errors: string[] = [];
  const serviceStart = date(s(f, "serviceStart"));
  if (!serviceStart) errors.push("ต้องระบุวันเริ่มให้บริการ");

  const existing = existingId ? await prisma.project.findUnique({ where: { id: existingId } }) : null;
  if (existingId && !existing) errors.push("ไม่พบโครงการที่เลือก");
  const info = existing ? null : parseProjectInfo(f, errors);
  if (info && user.role !== "ADMIN") {
    // ผู้ใช้ทั่วไป: โครงการใหม่เป็นของแผนกตัวเองเสมอ (ไม่งั้นสร้างแล้วแก้ไขเองไม่ได้)
    const dept = (user.department ?? "").trim();
    if (!dept) errors.push("บัญชีนี้ยังไม่มีแผนก — ให้แอดมินกำหนดแผนกก่อนสร้างโครงการ");
    info.department = dept;
  }
  const lifeYears = existing?.lifeYears ?? info?.lifeYears ?? 20;
  const basis = existing?.forecastBasis ?? info?.forecastBasis ?? "fee";

  const term = existing ? null : parseTerm(f, errors);
  const wantRate = !existing || f.get("siteRate") === "1";
  const rate = wantRate ? parseRate(f, errors) : null;
  const siteName = s(f, "siteName") || (info?.projectType === "single" ? info.name : "");
  const site = serviceStart
    ? {
        projectId: existing?.id ?? "",
        code: s(f, "siteCode"),
        name: siteName,
        peaRegion: s(f, "peaRegion"),
        kwp: dec(f, "kwp", "ขนาดติดตั้งตามสัญญา kWp", errors, { min: 0 }),
        kwpActual: dec(f, "kwpActual", "ขนาดติดตั้งจริง kWp", errors, { min: 0 }),
        tariffType: s(f, "tariffType"),
        serviceStart,
        firstPeriod: defaultFirstPeriod(serviceStart),
        readDay: serviceStart.getUTCDate(),
        degradationPct: "0",
        sortOrder: 100,
        active: true,
        notes: s(f, "siteNotes"),
      }
    : null;
  if (!siteName) errors.push("ต้องกรอกชื่อสถานที่");
  const meters = await parseMeters(f, errors);
  const forecast = parseForecast(f, lifeYears, errors, true, basis);
  if (errors.length || !site || (!existing && (!term || !rate)) || (wantRate && !rate)) return { ok: false, errors: errors.length ? errors : ["กรอกข้อมูลไม่ครบ"] };

  if (existing) {
    const sortOrder = ((await prisma.site.aggregate({ where: { projectId: existing.id }, _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 10;
    const created = await prisma.$transaction(async (tx) => {
      const c = await createSiteWithChildren(tx, { ...site, projectId: existing.id, sortOrder }, meters, forecast);
      if (rate) await tx.projectRate.create({ data: { projectId: existing.id, siteId: c.id, effectiveFrom: serviceStart!, ...rate } });
      return c;
    });
    await audit(user, "site", created.id, "create", `เพิ่มสถานที่ ${site.name} ในโครงการ ${existing.name}`, null, { site, meters, siteRate: rate, forecastYears: forecast.length });
    revalidatePath("/", "layout");
    redirect(`/projects/${existing.id}/sites/${created.id}`);
  }

  const p = await prisma.$transaction(async (tx) => {
    const p = await tx.project.create({ data: { ...info!, code: newProjectCode(), vatPercent: "7" } });
    await tx.projectTerm.create({ data: { projectId: p.id, effectiveFrom: serviceStart!, ...term! } });
    await tx.projectRate.create({ data: { projectId: p.id, effectiveFrom: serviceStart!, ...rate! } });
    await createSiteWithChildren(tx, { ...site, projectId: p.id, sortOrder: 10 }, meters, forecast);
    return p;
  });
  await audit(user, "project", p.id, "create", `สร้างโครงการ ${info!.name} (${info!.projectType})`, null, { ...info, term, rate, site, meters, forecastYears: forecast.length });
  revalidatePath("/", "layout");
  redirect(`/projects/${p.id}`);
}

/**
 * ส่วนแบ่ง กฟภ./บริษัท: มีชุดเดียวต่อโครงการ เริ่มตั้งแต่วันเริ่มให้บริการ — แก้ไขได้ เพิ่มชุดใหม่ไม่ได้
 * (ถ้ายังไม่มีเลย สร้างชุดแรกโดยใช้วันเริ่มให้บริการของสถานที่แรก)
 */
export async function saveTerm(_: ActionResult, f: FormData): Promise<ActionResult> {
  const projectId = s(f, "projectId");
  const user = await requireProjectEditor(projectId);
  const errors: string[] = [];
  const term = parseTerm(f, errors);
  if (errors.length || !term) return { ok: false, errors };
  const id = s(f, "id");
  if (id) {
    const old = await prisma.projectTerm.findUnique({ where: { id } });
    if (!old || old.projectId !== projectId) return { ok: false, errors: ["ไม่พบส่วนแบ่งนี้"] };
    const row = await prisma.projectTerm.update({ where: { id }, data: { ...term, note: s(f, "note") } });
    await audit(user, "project_term", row.id, "update", `แก้ส่วนแบ่ง กฟภ. ${term.peaSharePct}% / บริษัท ${term.companySharePct}%`, old, row);
    return done("บันทึกส่วนแบ่งแล้ว");
  }
  if (await prisma.projectTerm.count({ where: { projectId } })) return { ok: false, errors: ["โครงการนี้มีส่วนแบ่งแล้ว — ให้แก้ไขชุดเดิม"] };
  const first = await prisma.site.findFirst({ where: { projectId }, orderBy: { serviceStart: "asc" }, select: { serviceStart: true } });
  if (!first) return { ok: false, errors: ["ยังไม่มีสถานที่ — ไม่รู้วันเริ่มให้บริการ"] };
  const row = await prisma.projectTerm.create({ data: { projectId, effectiveFrom: first.serviceStart, ...term, note: s(f, "note") } });
  await audit(user, "project_term", row.id, "create", `ส่วนแบ่ง กฟภ. ${term.peaSharePct}% / บริษัท ${term.companySharePct}%`, null, row);
  return done("บันทึกส่วนแบ่งแล้ว");
}

/** เพิ่มเรท (เรทฐาน + เรทจ่ายจริง) ตามวันที่มีผล — ทั้งโครงการ หรือเฉพาะสถานที่ */
export async function addRate(_: ActionResult, f: FormData): Promise<ActionResult> {
  const projectId = s(f, "projectId");
  const user = await requireProjectEditor(projectId);
  const errors: string[] = [];
  const siteId = s(f, "siteId") || null;
  const effectiveFrom = date(s(f, "effectiveFrom"));
  if (!effectiveFrom) errors.push("ต้องระบุวันที่มีผล");
  const rate = parseRate(f, errors);
  if (errors.length || !rate) return { ok: false, errors };
  const row = await prisma.projectRate.create({ data: { projectId, siteId, effectiveFrom: effectiveFrom!, ...rate } });
  await audit(user, "project_rate", row.id, "create", `เรทฐาน ${rate.baseOnPeak}/${rate.baseOffPeak}/${rate.baseHoliday} จ่ายจริง ${rate.paidOnPeak}/${rate.paidOffPeak}/${rate.paidHoliday} มีผล ${s(f, "effectiveFrom")}`, null, row);
  return done(`บันทึกเรทแล้ว (จ่ายจริง On ${rate.paidOnPeak} / Off ${rate.paidOffPeak} / Hol ${rate.paidHoliday})`);
}

/** แก้ไขเรทที่มีอยู่ (วันที่เริ่มให้บริการ / ใช้กับ คงเดิม) — หน้าโครงการเพิ่มเรทใหม่ไม่ได้ */
export async function updateRate(_: ActionResult, f: FormData): Promise<ActionResult> {
  const user = await requireProjectEditor(s(f, "projectId"));
  const errors: string[] = [];
  const old = await prisma.projectRate.findUnique({ where: { id: s(f, "id") } });
  if (!old || old.projectId !== s(f, "projectId")) return { ok: false, errors: ["ไม่พบเรทนี้"] };
  const rate = parseRate(f, errors);
  if (errors.length || !rate) return { ok: false, errors };
  const row = await prisma.projectRate.update({ where: { id: old.id }, data: rate });
  await audit(user, "project_rate", row.id, "update", `แก้เรท ฐาน ${rate.baseOnPeak}/${rate.baseOffPeak}/${rate.baseHoliday} หักส่วนลด ${rate.paidOnPeak}/${rate.paidOffPeak}/${rate.paidHoliday}`, old, row);
  return done(`บันทึกเรทแล้ว (หักส่วนลด On ${rate.paidOnPeak} / Off ${rate.paidOffPeak} / Hol ${rate.paidHoliday})`);
}

export async function deleteRate(_: ActionResult, f: FormData): Promise<ActionResult> {
  const row = await prisma.projectRate.findUniqueOrThrow({ where: { id: s(f, "id") } });
  const projectId = row.projectId;
  const user = await requireProjectEditor(projectId);
  const left = await prisma.projectRate.count({ where: { projectId: row.projectId, siteId: null, NOT: { id: row.id } } });
  if (row.siteId === null && left === 0) return { ok: false, errors: ["ต้องมีเรททั้งโครงการอย่างน้อย 1 รายการ — เพิ่มเรทใหม่ก่อนลบ"] };
  await prisma.projectRate.delete({ where: { id: row.id } });
  await audit(user, "project_rate", row.id, "delete", `ลบเรท ${projectId}`, row, null);
  return done("ลบแล้ว");
}

// ---------------------------------------------------------------- สถานที่
export async function saveSite(_: ActionResult, f: FormData): Promise<ActionResult> {
  const id = s(f, "id");
  const projectId = id ? (await prisma.site.findUniqueOrThrow({ where: { id }, select: { projectId: true } })).projectId : s(f, "projectId");
  const user = await requireProjectEditor(projectId);
  const errors: string[] = [];
  const data = parseSite(f, errors, projectId);
  if (id) {
    if (errors.length) return { ok: false, errors };
    const old = await prisma.site.findUniqueOrThrow({ where: { id } });
    await prisma.site.update({ where: { id }, data });
    await audit(user, "site", id, "update", `แก้ไขสถานที่ ${data.name}`, old, data);
    return done("บันทึกสถานที่แล้ว");
  }
  // สถานที่ใหม่: ต้องมีมิเตอร์ และตารางประเมินค่าจัดการพลังงานครบอายุสัญญา
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const meters = await parseMeters(f, errors);
  const forecast = parseForecast(f, project.lifeYears, errors, true, project.forecastBasis);
  if (errors.length) return { ok: false, errors };
  const site = await prisma.$transaction((tx) => createSiteWithChildren(tx, data, meters, forecast));
  await audit(user, "site", site.id, "create", `เพิ่มสถานที่ ${data.name}`, null, { ...data, meters, forecastYears: forecast.length });
  revalidatePath("/", "layout");
  redirect(`/projects/${projectId}/sites/${site.id}`);
}

export async function saveMeter(_: ActionResult, f: FormData): Promise<ActionResult> {
  const user = await requireSiteEditor(s(f, "siteId"));
  const errors: string[] = [];
  const id = s(f, "id");
  const installedAt = date(s(f, "installedAt"));
  if (!installedAt) errors.push("ต้องระบุวันติดตั้ง");
  const init = ["initOnPeak", "initOffPeak", "initHoliday"].map((k) => dec(f, k, `ค่าเริ่มต้น ${k}`, errors, { min: 0 }));
  if (init.some((v) => v !== null) && init.some((v) => v === null)) errors.push("ค่าเริ่มต้นต้องกรอกครบ 3 อัตรา (มิเตอร์ใหม่ใส่ 0)");
  const data = {
    siteId: s(f, "siteId"),
    meterNo: s(f, "meterNo").toUpperCase(),
    name: s(f, "meterName"),
    installedAt: installedAt!,
    removedAt: date(s(f, "removedAt")),
    initOnPeak: init[0],
    initOffPeak: init[1],
    initHoliday: init[2],
    sortOrder: Number(s(f, "sortOrder") || 100),
    notes: s(f, "notes"),
  };
  if (!data.meterNo) errors.push("ต้องกรอกเลขมิเตอร์");
  if (data.removedAt && installedAt && data.removedAt < installedAt) errors.push("วันเลิกใช้ต้องไม่ก่อนวันติดตั้ง");
  if (errors.length) return { ok: false, errors };
  const dup = await prisma.meter.findFirst({ where: { meterNo: data.meterNo, NOT: id ? { id } : undefined } });
  if (dup) return { ok: false, errors: [`เลขมิเตอร์ ${data.meterNo} มีอยู่แล้ว`] };
  if (id) {
    const old = await prisma.meter.findUniqueOrThrow({ where: { id } });
    await prisma.meter.update({ where: { id }, data });
    await audit(user, "meter", id, "update", `แก้ไขมิเตอร์ ${data.meterNo}`, old, data);
    return done("บันทึกมิเตอร์แล้ว");
  }
  const m = await prisma.meter.create({ data });
  await audit(user, "meter", m.id, "create", `เพิ่มมิเตอร์ ${data.meterNo}`, null, data);
  return done(`เพิ่มมิเตอร์ ${data.meterNo} แล้ว`);
}

// ---------------------------------------------------------------- ประมาณการ
export async function saveForecastYears(_: ActionResult, f: FormData): Promise<ActionResult> {
  const siteId = s(f, "siteId");
  const user = await requireSiteEditor(siteId);
  const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, include: { project: true } });
  const lifeYears = site.project.lifeYears;
  const errors: string[] = [];
  const rows = parseForecast(f, lifeYears, errors, false, site.project.forecastBasis);
  if (errors.length) return { ok: false, errors };
  const old = await prisma.forecastYear.findMany({ where: { siteId }, orderBy: { yearNo: "asc" } });
  await prisma.$transaction([
    prisma.forecastYear.deleteMany({ where: { siteId } }),
    prisma.forecastYear.createMany({ data: rows.map((r) => ({ ...r, siteId })) }),
  ]);
  await audit(user, "forecast_year", siteId, "update", `แก้ตารางประเมินค่าจัดการพลังงาน (${rows.length}/${lifeYears} ปี)`, old, rows);
  return done(rows.length < lifeYears ? `บันทึกแล้ว ${rows.length}/${lifeYears} ปี — ยังไม่ครบอายุสัญญา` : `บันทึกตารางครบ ${lifeYears} ปีแล้ว`);
}

export async function saveOverride(_: ActionResult, f: FormData): Promise<ActionResult> {
  const siteId = s(f, "siteId");
  const user = await requireSiteEditor(siteId);
  const max = Number(s(f, "max"));
  const errors: string[] = [];
  let months: number[] = [];
  try {
    months = parseMonthRange(s(f, "months"), max);
  } catch (e) {
    errors.push((e as Error).message);
  }
  const kwh = dec(f, "kwh", "หน่วย/เดือน", errors, { required: true, min: 0 });
  const baht = dec(f, "baht", "บาท/เดือน", errors, { min: 0, dp: 2 });
  if (!months.length) errors.push("ระบุงวดที่ เช่น 1-3");
  if (errors.length) return { ok: false, errors };
  for (const monthNo of months)
    await prisma.forecastOverride.upsert({
      where: { siteId_monthNo: { siteId, monthNo } },
      update: { kwh: kwh!, baht, note: s(f, "note") },
      create: { siteId, monthNo, kwh: kwh!, baht, note: s(f, "note") },
    });
  await audit(user, "forecast_override", siteId, "upsert", `override ประมาณการงวด ${s(f, "months")} = ${kwh} kWh`);
  return done(`บันทึก ${months.length} งวด`);
}

export async function deleteOverride(_: ActionResult, f: FormData): Promise<ActionResult> {
  const found = await prisma.forecastOverride.findUniqueOrThrow({ where: { id: s(f, "id") } });
  const user = await requireSiteEditor(found.siteId);
  const row = await prisma.forecastOverride.delete({ where: { id: found.id } });
  await audit(user, "forecast_override", row.siteId, "delete", `ลบ override งวดที่ ${row.monthNo}`, row, null);
  return done("ลบแล้ว");
}
