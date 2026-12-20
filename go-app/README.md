# Billing Check — ระบบตรวจค่าจัดการพลังงาน Solar Rooftop (Go)

เวอร์ชัน Go ของระบบเดิม (Next.js + PostgreSQL) — **โปรแกรมไฟล์เดียว** `billing-check.exe`
ฐานข้อมูล SQLite ฝังในตัว ไม่ต้องติดตั้ง Node.js / PostgreSQL ใด ๆ · อัพเดทเวอร์ชันออนไลน์จาก GitHub Releases ได้จากในโปรแกรม

ผู้ใช้กรอกเฉพาะ **เลขอ่านมิเตอร์สะสมล่าสุด** ระบบคำนวณที่เหลือ และ **เทียบกับยอดในเอกสารบริษัท** ให้อัตโนมัติ
(สูตรปรับเทียบกับเอกสารจริงสถานีแม่ริม งวด 1–10 — ดู [docs/MAERIM_REFERENCE.md](docs/MAERIM_REFERENCE.md) และการทดสอบ `internal/calc/calc_test.go`)

## ติดตั้งบน Windows Server
ดู [docs/INSTALL.txt](docs/INSTALL.txt) (สรุป: แตก zip → `billing-check.exe install -addr :3000` ด้วยสิทธิ์ Administrator → เปิด http://localhost:3000)

## อัพเดทออนไลน์ (ไม่ติด 404)
เมนู **ระบบ / อัพเดท** (แอดมิน) → ปุ่ม **ตรวจสอบการอัพเดท** → **ติดตั้งเวอร์ชัน x.y.z**

ตัวอัพเดทออกแบบให้ทนต่อสาเหตุที่ทำให้ได้ 404:

| สถานการณ์ | พฤติกรรม |
|---|---|
| ยังไม่มี Release (repo เปล่า / ยังไม่ติดแท็ก) | แจ้ง "ยังไม่มีเวอร์ชันที่เผยแพร่" ไม่ใช่ error |
| `releases/latest` 404 เพราะมีแต่ pre-release / draft | ไล่ดูรายการ release ทั้งหมด เลือกเวอร์ชันสูงสุด |
| มีแต่ tag ไม่มี Release | ใช้ tag สูงสุด + ดาวน์โหลดตรงตามชื่อไฟล์มาตรฐาน |
| GitHub API ติด rate limit (403/429) หรือเข้า API ไม่ได้ | ตาม redirect ของ `github.com/<repo>/releases/latest` แทน |
| ชื่อ tag `v1.2.3` / `1.2.3` / ชื่อไฟล์ต่างกันเล็กน้อย | เทียบเวอร์ชันแบบ semver, เลือกไฟล์ตาม OS/สถาปัตยกรรมแบบยืดหยุ่น |
| repo เป็น Private | ใส่ GitHub token (Contents: Read) ในหน้าระบบ — ดาวน์โหลดผ่าน API; ถ้าไม่ใส่จะอธิบายสาเหตุเป็นภาษาไทย |

ขั้นตอนติดตั้ง: สำรองฐานข้อมูล (`data\backups\`) → ดาวน์โหลด → ตรวจ SHA-256 (`checksums.txt`) → ตรวจหัวไฟล์ → เปลี่ยนชื่อไฟล์เดิมเป็น `.old` แล้ววางไฟล์ใหม่ → รีสตาร์ตเอง (Windows Service ใช้ Recovery ที่ตั้งตอน `install`)
ถ้าเวอร์ชันใหม่เริ่มไม่ขึ้นติดกัน 3 ครั้ง ระบบย้อนกลับเป็นเวอร์ชันเดิมให้อัตโนมัติ · เปิดตรวจอัตโนมัติทุก 6 ชั่วโมง (ปิดได้ในหน้าระบบ)

## ออกเวอร์ชันใหม่ (ผู้พัฒนา)
```powershell
git tag v1.0.1
git push origin v1.0.1      # GitHub Actions สร้าง Release + billing-check_windows_amd64.zip + checksums.txt ให้เอง
```
หรือ build บนเครื่อง: `.\scripts\build-release.ps1 -Version 1.0.1 -Publish`
**ชื่อไฟล์ใน Release ต้องคงที่** (`billing-check_windows_amd64.zip`, `checksums.txt`) — workflow/สคริปต์ทำให้แล้ว

## ย้ายข้อมูลจากระบบเดิม
```powershell
.\bc-migrate.exe -pg "postgresql://postgres:รหัส@localhost:5432/billing_check" -data C:\BillingCheck\data
```
คัดลอกทุกตาราง (ผู้ใช้เดิมล็อกอินด้วยรหัสผ่านเดิมได้ — bcrypt เข้ากันได้)

## พัฒนา
```powershell
go run ./cmd/billing-check run -addr 127.0.0.1:3000 -data .\data -admin-password "ตั้งเอง"
go test ./...
```
โครงสร้าง: `cmd/billing-check` (โปรแกรมหลัก + Windows Service) · `cmd/bc-migrate` (ย้ายข้อมูลจาก PostgreSQL) · `internal/calc` (สูตรคำนวณ) · `internal/store` (SQLite) · `internal/service` (ประเมินงวด) · `internal/web` (เว็บ/เทมเพลต) · `internal/updater` (อัพเดทออนไลน์)

ระบบเดิม (Next.js) เก็บไว้ที่โฟลเดอร์ `legacy-nextjs/` (ระบบเดิม) และโค้ด Go อยู่ที่ `go-app/` เพื่ออ้างอิง
