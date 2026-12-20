-- ตั้งค่าใบสรุปต่อโครงการ: ปิดบางหน้า / แสดงเครื่องวัดแยกหรือรวม
ALTER TABLE "projects" ADD COLUMN "hiddenReportPages" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "projects" ADD COLUMN "meterLayout" TEXT NOT NULL DEFAULT 'per_meter';
