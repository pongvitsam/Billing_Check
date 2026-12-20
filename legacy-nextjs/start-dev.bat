@echo off
rem เปิด Billing Check (โหมดทดสอบ): ฐานข้อมูลทดสอบ + เว็บ แล้วเปิดเบราว์เซอร์
rem ปิดโปรแกรม: กด Ctrl+C ในหน้าต่าง billing-db และ billing-web (อย่ากดปิดหน้าต่างทิ้ง ฐานข้อมูลทดสอบอาจเสีย)
cd /d %~dp0
if exist ".devdb\postmaster.pid" del ".devdb\postmaster.pid"
start "billing-db" cmd /k npm run devdb
timeout /t 6 /nobreak >nul
start "billing-web" cmd /k npm run dev -- --port 3100
timeout /t 10 /nobreak >nul
start "" http://localhost:3100
