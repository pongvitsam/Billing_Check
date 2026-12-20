-- บาทประมาณการมาจากคอลัมน์ไหน (fee = ค่าจัดการพลังงาน/ปี แบบ TC, savings = ค่าผลประหยัด/ปี) และวิธีคิดส่วนบริษัท
ALTER TABLE "projects"
  ADD COLUMN "forecastBasis" TEXT NOT NULL DEFAULT 'fee',
  ADD COLUMN "companyShareMethod" TEXT NOT NULL DEFAULT 'percent';

ALTER TABLE "forecast_years" ADD COLUMN "savingsBaht" DECIMAL(14,2);

-- ข้อมูลเดิม: บาทที่ใช้เทียบคือค่าจัดการพลังงาน/ปี (แบบ TC) → เก็บลงคอลัมน์ค่าจัดการด้วย
UPDATE "forecast_years" SET "feeBaht" = "baht" WHERE "feeBaht" IS NULL;
