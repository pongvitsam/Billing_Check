-- ส่วนแบ่ง: คิดส่วน กฟภ. ก่อน แล้ว บริษัท = ค่าจัดการ − ส่วน กฟภ. (ตามที่ผู้ใช้กำหนด) — เป็นค่าเริ่มต้นและใช้กับโครงการเดิมทั้งหมด
ALTER TABLE "projects" ALTER COLUMN "companyShareMethod" SET DEFAULT 'remainder';
UPDATE "projects" SET "companyShareMethod" = 'remainder';
