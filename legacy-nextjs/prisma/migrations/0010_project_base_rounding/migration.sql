-- วิธีปัด "บาท/เดือน ผลิตได้จริง" (ก่อนส่วนลด): line (TC) / total (SPP)
ALTER TABLE "projects" ADD COLUMN "baseRounding" TEXT NOT NULL DEFAULT 'line';
