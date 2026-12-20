-- ขนาดติดตั้งจริง (kWp) แยกจากขนาดตามสัญญา
ALTER TABLE "sites" ADD COLUMN "kwpActual" DECIMAL(12,3);
