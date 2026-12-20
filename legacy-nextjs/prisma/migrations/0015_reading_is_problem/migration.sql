-- มิเตอร์มีปัญหา: เลขสะสมเป็นค่าเสมือน (ครั้งก่อน + หน่วยที่กรอกเอง)
ALTER TABLE "readings" ADD COLUMN "isProblem" BOOLEAN NOT NULL DEFAULT false;
