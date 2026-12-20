-- หัวตารางเอกสารที่ผู้ตรวจแก้เฉพาะงวด (ว่าง = ใช้ค่าอัตโนมัติ)
ALTER TABLE "bills" ADD COLUMN "headerOverrides" JSONB;
