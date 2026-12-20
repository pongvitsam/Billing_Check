/**
 * Seed ข้อมูลเริ่มต้น
 * - ผู้ดูแลระบบ (รหัสผ่านจาก SEED_ADMIN_PASSWORD ใน .env)
 * - โครงการ/สถานที่/มิเตอร์ กปภ. ระยะ 1–2 จาก PEA NEXUS (prisma/seed-data/pea-nexus-pwa.json)
 * - เรทฐาน/เรทจ่ายจริง/ส่วนแบ่งตัวอย่างจากเอกสาร (แก้ได้ในระบบ)
 * - ข้อมูลจริงสถานีผลิตน้ำแม่ริม งวด 1–10 (docs/MAERIM_REFERENCE.md)
 * รันซ้ำได้: ข้อมูลที่มีอยู่แล้วจะไม่ถูกเขียนทับ
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { MAERIM } from "../src/lib/calc/fixtures/maerim";
import { computeSitePeriod, computeMeterUsage, tou } from "../src/lib/calc/billing";
import { D } from "../src/lib/calc/decimal";
import { defaultFirstPeriod } from "../src/lib/calc/period";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

type Row = {
  phase: string;
  site: string;
  start_date: string;
  kwp: string;
  duration_years: string;
  meter_no: string;
  pea_region: string;
  company: string;
};

/** วันที่ใน PEA NEXUS เก็บเป็น UTC (17:00Z = เที่ยงคืนเวลาไทย) → แปลงเป็นวันที่ไทย */
function thaiDate(iso: string): Date {
  const t = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
}

const PROJECTS: Record<string, { code: string; name: string; contractNo: string; customerContractNo: string }> = {
  "กปภ.เฟส 1": { code: "PWA-P1", name: "กปภ. ระยะที่ 1", contractNo: "", customerContractNo: "" },
  "กปภ. เฟส2": { code: "PWA-P2", name: "กปภ. ระยะที่ 2", contractNo: "PEA(EMD)-03/2024", customerContractNo: "ธพ.(บล) 20/2566" },
};

async function main() {
  // ผู้ดูแลระบบ
  const pw = process.env.SEED_ADMIN_PASSWORD;
  if (!pw) throw new Error("ตั้งค่า SEED_ADMIN_PASSWORD ใน .env ก่อน seed");
  await prisma.user.upsert({
    where: { username: "admin" },
    update: {},
    create: { username: "admin", displayName: "ผู้ดูแลระบบ", role: "ADMIN", passwordHash: await bcrypt.hash(pw, 10) },
  });

  for (const [key, value] of [
    ["anomaly_low_pct", "50"],
    ["anomaly_high_pct", "150"],
  ])
    await prisma.setting.upsert({ where: { key }, update: {}, create: { key, value } });

  const rows: Row[] = JSON.parse(readFileSync(path.join(__dirname, "seed-data", "pea-nexus-pwa.json"), "utf8"));
  const byPhase = new Map<string, Row[]>();
  for (const r of rows) byPhase.set(r.phase, [...(byPhase.get(r.phase) ?? []), r]);

  for (const [phase, list] of byPhase) {
    const meta = PROJECTS[phase];
    if (!meta) continue;
    const start = list.map((r) => thaiDate(r.start_date)).sort((a, b) => +a - +b)[0];
    const project = await prisma.project.upsert({
      where: { code: meta.code },
      update: {},
      create: {
        code: meta.code,
        name: meta.name,
        fullName: "โครงการจัดการพลังงานไฟฟ้าจากระบบผลิตไฟฟ้าพลังงานแสงอาทิตย์ที่ติดตั้งบนหลังคา (Solar Rooftop) การประปาส่วนภูมิภาค",
        contractNo: meta.contractNo,
        customerContractNo: meta.customerContractNo,
        company: list[0].company,
        customer: "การประปาส่วนภูมิภาค",
        peaNexusPhase: phase,
        projectType: "nationwide",
        forecastBasis: "fee", // TC ใช้ค่าจัดการพลังงาน/ปี ÷ 12
        companyShareMethod: "remainder", // ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ.
        lifeYears: Number(list[0].duration_years) || 20,
      },
    });
    if ((await prisma.projectTerm.count({ where: { projectId: project.id } })) === 0)
      await prisma.projectTerm.create({
        data: { projectId: project.id, effectiveFrom: start, peaSharePct: MAERIM.share.pea, companySharePct: MAERIM.share.company },
      });
    if ((await prisma.projectRate.count({ where: { projectId: project.id } })) === 0)
      await prisma.projectRate.create({
        data: {
          projectId: project.id,
          effectiveFrom: start,
          baseOnPeak: MAERIM.base.on,
          baseOffPeak: MAERIM.base.off,
          baseHoliday: MAERIM.base.hol,
          paidOnPeak: MAERIM.paid.on,
          paidOffPeak: MAERIM.paid.off,
          paidHoliday: MAERIM.paid.hol,
          note: "ส่วนลด 25% (ค่าตัวอย่างจากเอกสาร)",
        },
      });

    // จัดกลุ่มมิเตอร์ตามชื่อสถานที่
    const sites = new Map<string, Row[]>();
    for (const r of list) sites.set(r.site, [...(sites.get(r.site) ?? []), r]);
    let order = 0;
    for (const [name, meters] of sites) {
      order += 10;
      const serviceStart = thaiDate(meters[0].start_date);
      const existing = await prisma.site.findFirst({ where: { projectId: project.id, name } });
      const site =
        existing ??
        (await prisma.site.create({
          data: {
            projectId: project.id,
            name,
            peaRegion: meters[0].pea_region,
            kwp: meters[0].kwp || null,
            tariffType: "3.2.2",
            serviceStart,
            firstPeriod: defaultFirstPeriod(serviceStart),
            readDay: serviceStart.getUTCDate(),
            sortOrder: order,
          },
        }));
      for (const m of meters) {
        const meterNo = m.meter_no.trim();
        if (await prisma.meter.findUnique({ where: { meterNo } })) continue;
        await prisma.meter.create({
          data: { siteId: site.id, meterNo, installedAt: serviceStart, initOnPeak: 0, initOffPeak: 0, initHoliday: 0 },
        });
      }
    }
    console.log(`โครงการ ${meta.name}: ${sites.size} สถานที่, ${list.length} มิเตอร์`);
  }

  // ข้อมูลจริง แม่ริม
  const meter = await prisma.meter.findUnique({ where: { meterNo: MAERIM.meterNo }, include: { site: true } });
  if (meter) {
    await prisma.forecastYear.upsert({
      where: { siteId_yearNo: { siteId: meter.siteId, yearNo: 1 } },
      update: {},
      create: { siteId: meter.siteId, yearNo: 1, kwh: MAERIM.forecastYear1.kwh, baht: MAERIM.forecastYear1.baht, feeBaht: MAERIM.forecastYear1.baht }, // TC ใช้ค่าจัดการพลังงาน/ปี
    });
    let prev = tou(0, 0, 0);
    for (const [i, r] of MAERIM.readings.entries()) {
      await prisma.reading.upsert({
        where: { meterId_period: { meterId: meter.id, period: r.period } },
        update: {},
        create: { meterId: meter.id, period: r.period, onPeak: r.on, offPeak: r.off, holiday: r.hol, createdBy: "seed", updatedBy: "seed" },
      });
      const exp = MAERIM.expected[i];
      await prisma.bill.upsert({
        where: { siteId_period: { siteId: meter.siteId, period: r.period } },
        update: {},
        create: {
          siteId: meter.siteId,
          period: r.period,
          readDate: new Date(r.readDate),
          companyDocNo: `TCEMS007/${String(i + 1).padStart(3, "0")}-2026`,
          companyKwh: exp.kwh,
          companyAmount: exp.amount,
          updatedBy: "seed",
          note: "นำเข้าจากเอกสารบริษัท",
        },
      });
      // ตรวจทานในตัว: ค่าที่ระบบคำนวณต้องเท่ากับเอกสาร
      const latest = tou(r.on, r.off, r.hol);
      const res = computeSitePeriod({
        meters: [{ meterId: meter.id, meterNo: meter.meterNo, usage: computeMeterUsage({ active: true, latest, previous: prev }) }],
        baseRate: tou(MAERIM.base.on, MAERIM.base.off, MAERIM.base.hol),
        paidRate: tou(MAERIM.paid.on, MAERIM.paid.off, MAERIM.paid.hol),
        share: { pea: D(MAERIM.share.pea), company: D(MAERIM.share.company) },
        vatPct: D(0),
        forecast: null,
        thresholds: { lowPct: D(50), highPct: D(150) },
      });
      if (res.amount!.toFixed(2) !== exp.amount) throw new Error(`แม่ริม งวด ${i + 1} ไม่ตรง: ${res.amount} ≠ ${exp.amount}`);
      prev = latest;
    }
    console.log("แม่ริม: นำเข้างวด 1–10 และตรวจตรงกับเอกสารครบ");
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
