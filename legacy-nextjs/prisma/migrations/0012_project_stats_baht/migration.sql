-- คอลัมน์ "บาท" ในสถิติรายเดือน: rate (SPP) / amount (TC)
ALTER TABLE "projects" ADD COLUMN "statsBaht" TEXT NOT NULL DEFAULT 'rate';
UPDATE "projects" SET "statsBaht" = 'amount' WHERE "company" LIKE '%ทีซี%';
