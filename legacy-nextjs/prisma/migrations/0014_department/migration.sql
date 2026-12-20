-- แผนกของผู้ใช้และของโครงการ (ใช้กำหนดสิทธิ์แก้ไขข้อมูลโครงการ)
ALTER TABLE "users" ADD COLUMN "department" TEXT NOT NULL DEFAULT '';
ALTER TABLE "projects" ADD COLUMN "department" TEXT NOT NULL DEFAULT '';
