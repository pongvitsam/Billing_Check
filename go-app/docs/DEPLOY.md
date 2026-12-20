# ติดตั้งบน Linux (systemd)

```bash
sudo mkdir -p /opt/billing-check && sudo unzip billing-check_linux_amd64.zip -d /opt/billing-check
sudo useradd -r -s /usr/sbin/nologin billing || true
sudo chown -R billing: /opt/billing-check
sudo tee /etc/systemd/system/billing-check.service >/dev/null <<'UNIT'
[Unit]
Description=Billing Check
After=network.target

[Service]
User=billing
WorkingDirectory=/opt/billing-check
ExecStart=/opt/billing-check/billing-check run -addr :3000 -data /opt/billing-check/data
# อัพเดทตัวเองแล้วโปรแกรมจะสตาร์ตโปรเซสใหม่ (ตัวเดิมออกอย่างสะอาด) — Restart=always ให้ systemd ดูแลต่อ
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload && sudo systemctl enable --now billing-check
```

รหัสผ่าน admin เริ่มต้นอยู่ที่ `/opt/billing-check/data/INITIAL_ADMIN_PASSWORD.txt`
