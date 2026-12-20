/**
 * ปรับ "เดือนของงวดที่ 1" ของสถานที่ให้ตรงกฎ: เดือนของ (วันที่อ่านครั้งแรก − 1 วัน)
 * (เช่น เริ่มให้บริการ 1 ม.ค. → งวดที่ 1 = ม.ค., บิลมา 1 ก.พ.)
 * ข้ามสถานที่ที่มีเลขอ่านแล้ว (ให้ผู้ดูแลตรวจเอง) — รัน: npx tsx scripts/fix-first-period.mts [--apply]
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { defaultFirstPeriod } from "../src/lib/calc/period";

const apply = process.argv.includes("--apply");
const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const sites = await p.site.findMany({ include: { meters: { include: { _count: { select: { readings: true } } } } } });
let changed = 0, skipped = 0;
for (const s of sites) {
  const want = defaultFirstPeriod(s.serviceStart);
  if (want === s.firstPeriod) continue;
  const hasReadings = s.meters.some((m) => m._count.readings > 0);
  if (hasReadings) { skipped++; console.log(`ข้าม (มีเลขอ่านแล้ว): ${s.name} ${s.firstPeriod} → ${want}`); continue; }
  changed++;
  if (apply) {
    await p.site.update({ where: { id: s.id }, data: { firstPeriod: want } });
    await p.auditLog.create({ data: { username: "system", entity: "site", entityId: s.id, action: "fix_first_period", detail: `งวดที่ 1 ${s.firstPeriod} → ${want} (กฎ: เดือนของวันที่อ่าน − 1)`, oldValue: { firstPeriod: s.firstPeriod }, newValue: { firstPeriod: want } } });
  }
}
console.log(`${apply ? "แก้แล้ว" : "จะแก้"} ${changed} สถานที่, ข้าม ${skipped}`);
await p.$disconnect();
