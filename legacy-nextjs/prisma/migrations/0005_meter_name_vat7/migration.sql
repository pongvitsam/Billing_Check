-- ชื่อเครื่องวัด (เช่น อาคารปลอดประสพ) และ VAT คงที่ 7%
ALTER TABLE "meters" ADD COLUMN "name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "projects" ALTER COLUMN "vatPercent" SET DEFAULT 7;
UPDATE "projects" SET "vatPercent" = 7;
