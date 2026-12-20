-- ประเภทโครงการ (nationwide / single)
ALTER TABLE "projects" ADD COLUMN "projectType" TEXT NOT NULL DEFAULT 'nationwide';

-- เรทฐานย้ายมาอยู่ในเรทของโครงการ (บังคับกรอกตอนสร้างโครงการ) แทนตารางเรทฐานกลาง
ALTER TABLE "project_rates"
  ADD COLUMN "baseOnPeak" DECIMAL(12,4),
  ADD COLUMN "baseOffPeak" DECIMAL(12,4),
  ADD COLUMN "baseHoliday" DECIMAL(12,4);

-- เติมค่าจากเรทฐานเดิมที่มีผล ณ วันที่ของเรทนั้น (ถ้าไม่มี ใช้เรทฐานเก่าสุด)
UPDATE "project_rates" r SET
  "baseOnPeak"  = (SELECT t."onPeak"  FROM "tariffs" t ORDER BY (t."effectiveFrom" <= r."effectiveFrom") DESC, CASE WHEN t."effectiveFrom" <= r."effectiveFrom" THEN t."effectiveFrom" END DESC NULLS LAST, t."effectiveFrom" ASC LIMIT 1),
  "baseOffPeak" = (SELECT t."offPeak" FROM "tariffs" t ORDER BY (t."effectiveFrom" <= r."effectiveFrom") DESC, CASE WHEN t."effectiveFrom" <= r."effectiveFrom" THEN t."effectiveFrom" END DESC NULLS LAST, t."effectiveFrom" ASC LIMIT 1),
  "baseHoliday" = (SELECT t."holiday" FROM "tariffs" t ORDER BY (t."effectiveFrom" <= r."effectiveFrom") DESC, CASE WHEN t."effectiveFrom" <= r."effectiveFrom" THEN t."effectiveFrom" END DESC NULLS LAST, t."effectiveFrom" ASC LIMIT 1);

-- เรทที่ยังไม่มีเรทฐาน: ใช้เรทจ่ายจริงไปก่อน (ส่วนลด 0%) ให้ผู้ดูแลแก้ภายหลัง
UPDATE "project_rates" SET "baseOnPeak" = "paidOnPeak", "baseOffPeak" = "paidOffPeak", "baseHoliday" = "paidHoliday" WHERE "baseOnPeak" IS NULL;

ALTER TABLE "project_rates"
  ALTER COLUMN "baseOnPeak" SET NOT NULL,
  ALTER COLUMN "baseOffPeak" SET NOT NULL,
  ALTER COLUMN "baseHoliday" SET NOT NULL;

DROP TABLE "tariffs";

-- คอลัมน์อ้างอิงของตารางประมาณการรายปี
ALTER TABLE "forecast_years" ADD COLUMN "feeBaht" DECIMAL(14,2), ADD COLUMN "agencyBaht" DECIMAL(14,2);
