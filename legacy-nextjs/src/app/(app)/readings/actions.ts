"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { audit, canEditDepartment, requireWriter } from "@/lib/auth";
import { evaluateSite, loadSiteContext, siteHeader } from "@/lib/service";
import { HEADER_FIELDS, type HeaderKey } from "@/lib/billHeader";
import { D, Decimal } from "@/lib/calc/decimal";
import { TOU_KEYS, type Tou } from "@/lib/calc/billing";
import { isValidPeriod } from "@/lib/calc/period";
import { Prisma } from "@/generated/prisma/client";

export interface SaveResult {
  ok: boolean;
  message?: string;
  errors?: string[];
}

const FIELD = { on: "onPeak", off: "offPeak", hol: "holiday" } as const;

/** dp = ทศนิยมสูงสุด: หน่วย/เลขอ่าน 4 ตำแหน่ง, เงิน 2 ตำแหน่ง */
function parseNum(raw: FormDataEntryValue | null, label: string, errors: string[], dp = 4): Decimal | null {
  const s = String(raw ?? "").replace(/,/g, "").trim();
  if (s === "") return null;
  if (!new RegExp(`^-?\\d+(\\.\\d{1,${dp}})?$`).test(s)) {
    errors.push(`${label}: ต้องเป็นตัวเลข ทศนิยมไม่เกิน ${dp} ตำแหน่ง (${s})`);
    return null;
  }
  const d = D(s);
  if (d.isNegative()) {
    errors.push(`${label}: ห้ามติดลบ`);
    return null;
  }
  return d;
}

function parseTou(form: FormData, prefix: string, label: string, errors: string[]): { tou: Tou | null; partial: boolean } {
  const vals = TOU_KEYS.map((k) => parseNum(form.get(`${prefix}_${k}`), `${label} ${k.toUpperCase()}`, errors));
  const filled = vals.filter((v) => v !== null).length;
  if (filled === 0) return { tou: null, partial: false };
  if (filled < 3) {
    errors.push(`${label}: ต้องกรอกให้ครบทั้ง 3 อัตรา (A/B/C)`);
    return { tou: null, partial: true };
  }
  return { tou: { on: vals[0]!, off: vals[1]!, hol: vals[2]! }, partial: false };
}

const touJson = (t: Tou | null) => (t ? { on: t.on.toString(), off: t.off.toString(), hol: t.hol.toString() } : null);

export async function saveReadings(_prev: SaveResult | undefined, form: FormData): Promise<SaveResult> {
  const user = await requireWriter();
  const siteId = String(form.get("siteId"));
  const period = String(form.get("period"));
  if (!isValidPeriod(period)) return { ok: false, errors: ["งวดไม่ถูกต้อง"] };

  const ctx = await loadSiteContext(siteId);
  const ev = evaluateSite(ctx, period);
  if (ev.beforeStart) return { ok: false, errors: ["งวดนี้อยู่ก่อนวันเริ่มให้บริการของสถานที่"] };
  const isAdmin = user.role === "ADMIN";
  // งวดที่ล็อก: แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ แก้ไขได้เลย
  if (ev.bill?.verified && !canEditDepartment(user, ctx.project.department)) return { ok: false, errors: ["งวดนี้ตรวจแล้ว (ล็อก) — ต้องเป็นแอดมินหรือผู้ใช้แผนกเดียวกับโครงการจึงแก้ไขได้"] };

  const errors: string[] = [];
  type Plan = {
    meterId: string;
    meterNo: string;
    existingId: string | null;
    old: unknown;
    data: Record<string, unknown> | null; // null = ไม่เปลี่ยน
    remove: boolean;
    /** งวดแรกของมิเตอร์: ค่าเริ่มต้นใหม่ (= เลขครั้งก่อนตามเอกสารงวดแรก) */
    init?: { old: Tou | null; new: Tou } | null;
  };
  const plans: Plan[] = [];
  let anyProblem = false;

  for (const m of ev.meters) {
    if (!m.active) continue;
    const label = `มิเตอร์ ${m.meterNo}`;
    const remove = form.get(`m_${m.meterId}_remove`) === "1";
    if (remove) {
      if (m.readingId) plans.push({ meterId: m.meterId, meterNo: m.meterNo, existingId: m.readingId, old: touJson(m.latest), data: null, remove: true });
      continue;
    }
    const isProblem = form.get(`m_${m.meterId}_problem`) === "1";
    // มิเตอร์มีปัญหา: ไม่มีเลขอ่าน — กรอกหน่วยเดือนนี้ A/B/C เอง แล้วสร้างเลขสะสมเสมือน = ครั้งก่อน + หน่วยที่กรอก
    const manual = isProblem ? parseTou(form, `m_${m.meterId}_manual`, `${label} หน่วยเดือนนี้ (มิเตอร์มีปัญหา)`, errors) : null;
    const latest = isProblem ? { tou: null as Tou | null, partial: false } : parseTou(form, `m_${m.meterId}_latest`, label, errors);
    if (isProblem) {
      if (!manual!.tou) {
        if (!manual!.partial) errors.push(`${label}: มิเตอร์มีปัญหา ต้องกรอกหน่วยเดือนนี้ครบ 3 อัตรา (A/B/C)`);
        continue;
      }
    } else if (!latest.tou) continue; // ว่าง = ยังไม่กรอก (ระบบจะแสดงสถานะ "ยังไม่กรอก")
    const isReset = !isProblem && form.get(`m_${m.meterId}_reset`) === "1";
    const oldFinal = isReset ? parseTou(form, `m_${m.meterId}_oldfinal`, `${label} เลขสุดท้ายเครื่องเก่า`, errors).tou : null;
    const newStart = isReset ? parseTou(form, `m_${m.meterId}_newstart`, `${label} เลขเริ่มเครื่องใหม่`, errors).tou : null;

    // ครั้งก่อน: แก้ได้เฉพาะผู้ดูแล
    let prevOverride: Tou | null = null;
    // แก้ "ครั้งก่อน": ผู้ดูแลทำได้เสมอ · ผู้ใช้ทั่วไปทำได้เฉพาะเมื่อครั้งก่อนเป็นค่าประมาณจากมิเตอร์มีปัญหา
    const canOv = isAdmin || m.previousEstimated;
    if (canOv && form.get(`m_${m.meterId}_prevov`) === "1")
      prevOverride = parseTou(form, `m_${m.meterId}_prev`, `${label} ครั้งก่อน (แก้โดยผู้ดูแล)`, errors).tou;
    // งวดแรกของมิเตอร์ (ยังไม่มีเลขอ่านงวดก่อน): ครั้งก่อน = ค่าเริ่มต้นมิเตอร์ → กรอก/แก้ได้จากเอกสารงวดแรก (ทุกสิทธิ์, บันทึก audit)
    const firstReading = !m.previousPeriod && m.previousSource !== "override";
    let initNew: Tou | null = null;
    if (firstReading && !prevOverride) initNew = parseTou(form, `m_${m.meterId}_init`, `${label} ครั้งก่อน (งวดแรก)`, errors).tou;
    // ผู้ดูแลยกเลิกการแก้ได้ (กลับไปใช้ค่าตามธรรมชาติ); ผู้ใช้ทั่วไปใช้ค่าปัจจุบัน (รวมค่าที่ผู้ดูแลแก้ไว้)
    const previous = prevOverride ?? initNew ?? (canOv ? m.naturalPrevious : m.previous);
    const initChanged = !!initNew && !(m.naturalPrevious && TOU_KEYS.every((k) => m.naturalPrevious![k].eq(initNew![k])));

    if (!previous) {
      errors.push(`${label}: ยังไม่มีค่าเริ่มต้นของมิเตอร์ — ไปที่หน้าสถานที่เพื่อกรอกค่าเริ่มต้นก่อน`);
      continue;
    }
    if (isProblem) {
      anyProblem = true;
      latest.tou = { on: previous.on.plus(manual!.tou!.on), off: previous.off.plus(manual!.tou!.off), hol: previous.hol.plus(manual!.tou!.hol) };
    }
    const latestTou = latest.tou!;
    if (isReset) {
      if (!oldFinal) {
        errors.push(`${label}: ติ๊กเปลี่ยนมิเตอร์แล้ว ต้องระบุเลขสุดท้ายของเครื่องเก่าครบ 3 อัตรา`);
        continue;
      }
      for (const k of TOU_KEYS) {
        if (oldFinal[k].lt(previous[k])) errors.push(`${label} ${k.toUpperCase()}: เลขสุดท้ายเครื่องเก่า (${oldFinal[k]}) น้อยกว่าครั้งก่อน (${previous[k]})`);
        const ns = newStart?.[k] ?? D(0);
        if (latestTou[k].lt(ns)) errors.push(`${label} ${k.toUpperCase()}: เลขล่าสุด (${latestTou[k]}) น้อยกว่าเลขเริ่มเครื่องใหม่ (${ns})`);
      }
    } else {
      for (const k of TOU_KEYS)
        if (latestTou[k].lt(previous[k]))
          errors.push(
            `${label} ${k.toUpperCase()}: เลขล่าสุด (${latestTou[k]}) น้อยกว่าครั้งก่อน (${previous[k]}) — ถ้าเปลี่ยนมิเตอร์/รีเซ็ตเลข ให้ติ๊ก "เปลี่ยนมิเตอร์"`,
          );
    }
    // งวดถัดไปที่กรอกไว้แล้ว ต้องไม่น้อยกว่าค่าใหม่
    const meter = ctx.site.meters.find((x) => x.id === m.meterId)!;
    const next = meter.readings.find((r) => r.period > period);
    if (next && !next.isReset && !next.prevOverrideOnPeak) {
      for (const k of TOU_KEYS) {
        const nv = D(next[FIELD[k]]);
        if (nv.lt(latestTou[k])) errors.push(`${label} ${k.toUpperCase()}: เลขงวดถัดไป ${next.period} (${nv}) จะน้อยกว่าค่าที่กรอก (${latestTou[k]})`);
      }
    }

    const data: Record<string, unknown> = {
      onPeak: latestTou.on.toString(),
      offPeak: latestTou.off.toString(),
      holiday: latestTou.hol.toString(),
      isReset,
      isProblem,
      oldFinalOnPeak: oldFinal?.on.toString() ?? null,
      oldFinalOffPeak: oldFinal?.off.toString() ?? null,
      oldFinalHoliday: oldFinal?.hol.toString() ?? null,
      newStartOnPeak: newStart?.on.toString() ?? null,
      newStartOffPeak: newStart?.off.toString() ?? null,
      newStartHoliday: newStart?.hol.toString() ?? null,
      note: String(form.get(`m_${m.meterId}_note`) ?? "").slice(0, 500),
    };
    if (canOv) {
      data.prevOverrideOnPeak = prevOverride?.on.toString() ?? null;
      data.prevOverrideOffPeak = prevOverride?.off.toString() ?? null;
      data.prevOverrideHoliday = prevOverride?.hol.toString() ?? null;
    }
    plans.push({
      meterId: m.meterId,
      meterNo: m.meterNo,
      existingId: m.readingId,
      old: m.readingId ? { latest: touJson(m.latest), isReset: m.isReset, prev: touJson(m.previous), prevSource: m.previousSource } : null,
      data,
      remove: false,
      init: initChanged ? { old: m.naturalPrevious, new: initNew! } : null,
    });
  }

  // ข้อมูลงวด (วันที่อ่าน / เลขเอกสาร / ยอดบริษัท)
  const readDateRaw = String(form.get("readDate") ?? "").trim();
  const readDate = readDateRaw ? new Date(readDateRaw + "T00:00:00Z") : null;
  if (readDateRaw && isNaN(readDate!.getTime())) errors.push("วันที่อ่านหน่วยไม่ถูกต้อง");
  const issueDateRaw = String(form.get("issueDate") ?? "").trim();
  const issueDate = issueDateRaw ? new Date(issueDateRaw + "T00:00:00Z") : null;
  if (issueDateRaw && isNaN(issueDate!.getTime())) errors.push("วันที่ออกเอกสารไม่ถูกต้อง");
  if (anyProblem && !String(form.get("billNote") ?? "").trim()) errors.push("มิเตอร์มีปัญหา: ต้องระบุสาเหตุ/รายละเอียดในช่อง \"หมายเหตุงวด\" ด้านล่าง");
  const companyKwh = parseNum(form.get("companyKwh"), "หน่วยรวมตามเอกสารบริษัท", errors);
  const companyAmount = parseNum(form.get("companyAmount"), "ค่าจัดการตามเอกสารบริษัท", errors, 2);
  if (errors.length) return { ok: false, errors };

  const billData = {
    readDate,
    issueDate,
    companyDocNo: String(form.get("companyDocNo") ?? "").trim().slice(0, 100),
    companyKwh: companyKwh?.toString() ?? null,
    companyAmount: companyAmount?.toString() ?? null,
    anomalyConfirmed: form.get("anomalyConfirmed") === "1",
    anomalyNote: String(form.get("anomalyNote") ?? "").slice(0, 500),
    note: String(form.get("billNote") ?? "").slice(0, 1000),
    updatedBy: user.username,
  };

  await prisma.$transaction(async (tx) => {
    for (const p of plans) {
      if (p.remove && p.existingId) {
        await tx.reading.delete({ where: { id: p.existingId } });
        continue;
      }
      if (!p.data) continue;
      if (p.init)
        await tx.meter.update({
          where: { id: p.meterId },
          data: { initOnPeak: p.init.new.on.toString(), initOffPeak: p.init.new.off.toString(), initHoliday: p.init.new.hol.toString() },
        });
      if (p.existingId) await tx.reading.update({ where: { id: p.existingId }, data: { ...p.data, updatedBy: user.username } });
      else await tx.reading.create({ data: { ...(p.data as unknown as Prisma.ReadingUncheckedCreateInput), meterId: p.meterId, period, createdBy: user.username, updatedBy: user.username } });
    }
    await tx.bill.upsert({
      where: { siteId_period: { siteId, period } },
      update: billData,
      create: { siteId, period, ...billData },
    });
  });

  for (const p of plans) {
    if (p.init) await audit(user, "meter", p.meterId, "update", `ค่าเริ่มต้นมิเตอร์ ${p.meterNo} (ครั้งก่อนของงวดแรก ${period})`, touJson(p.init.old), touJson(p.init.new));
    if (p.remove) await audit(user, "reading", p.existingId!, "delete", `ลบเลขอ่าน ${p.meterNo} งวด ${period}`, p.old, null);
    else if (p.existingId) await audit(user, "reading", p.existingId, "update", `แก้เลขอ่าน ${p.meterNo} งวด ${period}`, p.old, p.data);
    else await audit(user, "reading", p.meterId, "create", `กรอกเลขอ่าน ${p.meterNo} งวด ${period}`, null, p.data);
  }
  const oldBill = ev.bill
    ? { readDate: ev.bill.readDate, issueDate: ev.bill.issueDate, companyDocNo: ev.bill.companyDocNo, companyKwh: ev.bill.companyKwh?.toString(), companyAmount: ev.bill.companyAmount?.toString(), anomalyConfirmed: ev.bill.anomalyConfirmed }
    : null;
  await audit(user, "bill", `${siteId}:${period}`, ev.bill ? "update" : "create", `ข้อมูลงวด ${ctx.site.name} ${period}`, oldBill, billData);

  revalidatePath("/", "layout");
  return { ok: true, message: `บันทึกแล้ว ${plans.filter((p) => p.data || p.remove).length} มิเตอร์` };
}

export async function setVerified(siteId: string, period: string, verified: boolean): Promise<SaveResult> {
  const user = await requireWriter();
  const ctx = await loadSiteContext(siteId);
  // ปลดล็อกได้: แอดมิน หรือผู้ใช้แผนกเดียวกับโครงการ
  if (!verified && !canEditDepartment(user, ctx.project.department)) return { ok: false, errors: ["ปลดล็อกได้เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกับโครงการ"] };
  const ev = evaluateSite(ctx, period);
  if (verified && !ev.result.complete) return { ok: false, errors: ["ข้อมูลยังไม่ครบหรือมีค่าผิดปกติที่ยังไม่ยืนยัน จึงยังกด 'ตรวจแล้ว' ไม่ได้"] };
  await prisma.bill.upsert({
    where: { siteId_period: { siteId, period } },
    update: { verified, verifiedBy: verified ? user.username : "", verifiedAt: verified ? new Date() : null },
    create: { siteId, period, verified, verifiedBy: user.username, verifiedAt: new Date(), readDate: ev.readDate },
  });
  await audit(user, "bill", `${siteId}:${period}`, verified ? "verify" : "unverify", `${verified ? "ตรวจแล้ว/ล็อก" : "ปลดล็อก"} ${ctx.site.name} ${period}`);
  revalidatePath("/", "layout");
  return { ok: true, message: verified ? "ทำเครื่องหมายตรวจแล้ว" : "ปลดล็อกแล้ว" };
}

// ---------------------------------------------------------------------------
// แก้ไข / ยกเลิกบิล (และกู้คืนบิลที่ยกเลิก)
// ---------------------------------------------------------------------------

type ReadingSnap = Record<string, string | boolean | null>;
interface BillSnapshot {
  siteId: string;
  period: string;
  readings: (ReadingSnap & { meterId: string; meterNo: string })[];
  bill: ReadingSnap | null;
}
const READING_FIELDS = [
  "onPeak", "offPeak", "holiday", "isReset", "isProblem",
  "oldFinalOnPeak", "oldFinalOffPeak", "oldFinalHoliday",
  "newStartOnPeak", "newStartOffPeak", "newStartHoliday",
  "prevOverrideOnPeak", "prevOverrideOffPeak", "prevOverrideHoliday",
  "note", "createdBy",
] as const;
const BILL_FIELDS = ["readDate", "issueDate", "companyDocNo", "companyKwh", "companyAmount", "anomalyConfirmed", "anomalyNote", "note"] as const;
const snapVal = (v: unknown) => (v === null || v === undefined ? null : typeof v === "boolean" ? v : v instanceof Date ? v.toISOString() : String(v));

/**
 * ยกเลิกบิล: ลบเลขอ่านทุกมิเตอร์ + ข้อมูลงวดของสถานที่ในงวดนั้น
 * เก็บสำเนาเต็มไว้ใน audit log (กู้คืนได้) — ยกเลิกได้เฉพาะงวดล่าสุดที่มีข้อมูล
 * งวดที่ตรวจแล้ว (ล็อก) ยกเลิกได้เฉพาะผู้ดูแล
 */
export async function cancelBill(siteId: string, period: string, reason: string): Promise<SaveResult> {
  const user = await requireWriter();
  if (!isValidPeriod(period)) return { ok: false, errors: ["งวดไม่ถูกต้อง"] };
  if (!reason.trim()) return { ok: false, errors: ["กรุณาระบุเหตุผลที่ยกเลิกบิล"] };
  const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, include: { meters: true, project: true } });
  const meterIds = site.meters.map((m) => m.id);
  const [readings, bill, later] = await Promise.all([
    prisma.reading.findMany({ where: { meterId: { in: meterIds }, period }, include: { meter: true } }),
    prisma.bill.findUnique({ where: { siteId_period: { siteId, period } } }),
    prisma.reading.findFirst({ where: { meterId: { in: meterIds }, period: { gt: period } }, orderBy: { period: "asc" } }),
  ]);
  if (!readings.length && !bill) return { ok: false, errors: ["งวดนี้ยังไม่มีข้อมูลให้ยกเลิก"] };
  if (later) return { ok: false, errors: [`ยกเลิกได้เฉพาะงวดล่าสุด — มีข้อมูลงวด ${later.period} แล้ว (งวดก่อนหน้าให้ใช้วิธีแก้ไขตัวเลขแทน เพราะงวดถัดไปใช้เลขอ่านงวดนี้เป็น "ครั้งก่อน")`] };
  if (bill?.verified && !canEditDepartment(user, site.project.department)) return { ok: false, errors: ["งวดนี้ตรวจแล้ว (ล็อก) — ยกเลิกได้เฉพาะแอดมินหรือผู้ใช้แผนกเดียวกับโครงการ"] };

  const snapshot: BillSnapshot = {
    siteId,
    period,
    readings: readings.map((r) => ({
      meterId: r.meterId,
      meterNo: r.meter.meterNo,
      ...Object.fromEntries(READING_FIELDS.map((k) => [k, snapVal(r[k])])),
    })),
    bill: bill ? Object.fromEntries(BILL_FIELDS.map((k) => [k, snapVal(bill[k])])) : null,
  };
  await prisma.$transaction([
    prisma.reading.deleteMany({ where: { id: { in: readings.map((r) => r.id) } } }),
    prisma.bill.deleteMany({ where: { siteId, period } }),
  ]);
  await audit(user, "bill", `${siteId}:${period}`, "cancel", `ยกเลิกบิล ${site.name} งวด ${period} — เหตุผล: ${reason.trim()}`, snapshot, null);
  revalidatePath("/", "layout");
  return { ok: true, message: `ยกเลิกบิลงวดนี้แล้ว (${readings.length} มิเตอร์) — กู้คืนได้ด้วยปุ่ม "กู้คืนบิลที่ยกเลิก"` };
}

/** id ของเหตุการณ์ยกเลิก/กู้คืนล่าสุด (ใช้รีเซ็ตฟอร์มหลังยกเลิก/กู้คืน) */
export async function lastBillEventId(siteId: string, period: string) {
  const e = await prisma.auditLog.findFirst({
    where: { entity: "bill", entityId: `${siteId}:${period}`, action: { in: ["cancel", "restore"] } },
    orderBy: { at: "desc" },
    select: { id: true },
  });
  return e?.id ?? "";
}

/** หาบิลที่ถูกยกเลิกล่าสุดของสถานที่/งวด ที่ยังไม่ได้กู้คืน */
export async function findCancelledBill(siteId: string, period: string) {
  const logs = await prisma.auditLog.findMany({
    where: { entity: "bill", entityId: `${siteId}:${period}`, action: { in: ["cancel", "restore"] } },
    orderBy: { at: "desc" },
    take: 1,
  });
  const last = logs[0];
  if (!last || last.action !== "cancel" || !last.oldValue) return null;
  return { auditId: last.id, at: last.at.toISOString(), by: last.username, detail: last.detail };
}

/** กู้คืนบิลที่ยกเลิก (ย้อนกลับ) — ได้เฉพาะเมื่องวดนั้นยังว่างอยู่ */
export async function restoreBill(auditId: string): Promise<SaveResult> {
  const user = await requireWriter();
  const log = await prisma.auditLog.findUnique({ where: { id: auditId } });
  if (!log || log.entity !== "bill" || log.action !== "cancel" || !log.oldValue) return { ok: false, errors: ["ไม่พบรายการยกเลิกบิล"] };
  const snap = log.oldValue as unknown as BillSnapshot;
  const still = await findCancelledBill(snap.siteId, snap.period);
  if (still?.auditId !== auditId) return { ok: false, errors: ["รายการนี้ถูกกู้คืนไปแล้ว หรือมีการยกเลิกครั้งใหม่กว่า"] };
  const site = await prisma.site.findUniqueOrThrow({ where: { id: snap.siteId }, include: { meters: true } });
  const meterIds = new Set(site.meters.map((m) => m.id));
  const existing = await prisma.reading.count({ where: { meterId: { in: [...meterIds] }, period: snap.period } });
  if (existing || (await prisma.bill.findUnique({ where: { siteId_period: { siteId: snap.siteId, period: snap.period } } })))
    return { ok: false, errors: ["งวดนี้มีข้อมูลใหม่แล้ว — กู้คืนทับไม่ได้ (ยกเลิกข้อมูลใหม่ก่อน หรือแก้ไขตัวเลขแทน)"] };
  const missing = snap.readings.filter((r) => !meterIds.has(r.meterId)).map((r) => r.meterNo);
  if (missing.length) return { ok: false, errors: [`ไม่พบมิเตอร์ ${missing.join(", ")} ในสถานที่นี้แล้ว`] };

  const dec = (v: unknown) => (v === null || v === undefined ? null : String(v));
  await prisma.$transaction(async (tx) => {
    for (const r of snap.readings)
      await tx.reading.create({
        data: {
          meterId: r.meterId,
          period: snap.period,
          onPeak: dec(r.onPeak)!,
          offPeak: dec(r.offPeak)!,
          holiday: dec(r.holiday)!,
          isReset: !!r.isReset,
          isProblem: !!r.isProblem,
          oldFinalOnPeak: dec(r.oldFinalOnPeak),
          oldFinalOffPeak: dec(r.oldFinalOffPeak),
          oldFinalHoliday: dec(r.oldFinalHoliday),
          newStartOnPeak: dec(r.newStartOnPeak),
          newStartOffPeak: dec(r.newStartOffPeak),
          newStartHoliday: dec(r.newStartHoliday),
          prevOverrideOnPeak: dec(r.prevOverrideOnPeak),
          prevOverrideOffPeak: dec(r.prevOverrideOffPeak),
          prevOverrideHoliday: dec(r.prevOverrideHoliday),
          note: String(r.note ?? ""),
          createdBy: String(r.createdBy ?? ""),
          updatedBy: user.username,
        },
      });
    if (snap.bill)
      await tx.bill.create({
        data: {
          siteId: snap.siteId,
          period: snap.period,
          readDate: snap.bill.readDate ? new Date(String(snap.bill.readDate)) : null,
          issueDate: snap.bill.issueDate ? new Date(String(snap.bill.issueDate)) : null,
          companyDocNo: String(snap.bill.companyDocNo ?? ""),
          companyKwh: dec(snap.bill.companyKwh),
          companyAmount: dec(snap.bill.companyAmount),
          anomalyConfirmed: !!snap.bill.anomalyConfirmed,
          anomalyNote: String(snap.bill.anomalyNote ?? ""),
          note: String(snap.bill.note ?? ""),
          updatedBy: user.username,
        },
      });
  });
  await audit(user, "bill", `${snap.siteId}:${snap.period}`, "restore", `กู้คืนบิลที่ยกเลิก ${site.name} งวด ${snap.period}`, null, snap);
  revalidatePath("/", "layout");
  return { ok: true, message: `กู้คืนบิลงวด ${snap.period} แล้ว (${snap.readings.length} มิเตอร์) — สถานะ "ตรวจแล้ว" ต้องกดใหม่` };
}

// ---------------------------------------------------------------------------
// หัวตารางเอกสาร: แก้รายช่องเฉพาะงวดนี้ (งวดถัดไปกลับเป็นค่าอัตโนมัติ)
// ---------------------------------------------------------------------------

/** value = null หรือเท่ากับค่าอัตโนมัติ → ยกเลิกการแก้ (กลับเป็นอัตโนมัติ) */
export async function saveHeaderField(siteId: string, period: string, key: string, value: string | null): Promise<SaveResult> {
  const user = await requireWriter();
  if (!isValidPeriod(period)) return { ok: false, errors: ["งวดไม่ถูกต้อง"] };
  const field = HEADER_FIELDS.find((f) => f.key === key);
  if (!field) return { ok: false, errors: ["ช่องไม่ถูกต้อง"] };
  const ctx = await loadSiteContext(siteId);
  const ev = evaluateSite(ctx, period);
  if (ev.bill?.verified && !canEditDepartment(user, ctx.project.department)) return { ok: false, errors: ["งวดนี้ตรวจแล้ว (ล็อก) — ต้องเป็นแอดมินหรือผู้ใช้แผนกเดียวกับโครงการจึงแก้ไขได้"] };
  const { auto, overrides } = siteHeader(ctx, ev);
  const v = (value ?? "").trim().slice(0, 500);
  const next = { ...overrides };
  if (!v || v === auto[field.key as HeaderKey]) delete next[field.key as HeaderKey];
  else next[field.key as HeaderKey] = v;
  const json = Object.keys(next).length ? (next as Prisma.InputJsonValue) : Prisma.DbNull;
  await prisma.bill.upsert({
    where: { siteId_period: { siteId, period } },
    update: { headerOverrides: json, updatedBy: user.username },
    create: { siteId, period, readDate: ev.readDate, headerOverrides: json, updatedBy: user.username },
  });
  await audit(user, "bill", `${siteId}:${period}`, "update", `หัวตาราง "${field.label}" ${ctx.site.name} งวด ${period}`, overrides[field.key as HeaderKey] ?? null, next[field.key as HeaderKey] ?? "(อัตโนมัติ)");
  revalidatePath("/", "layout");
  return { ok: true, message: next[field.key as HeaderKey] ? `แก้ "${field.label}" เฉพาะงวดนี้แล้ว` : `"${field.label}" กลับเป็นค่าอัตโนมัติ` };
}
