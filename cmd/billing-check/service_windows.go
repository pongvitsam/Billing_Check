//go:build windows

package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

func isWindowsService() bool {
	ok, err := svc.IsWindowsService()
	return err == nil && ok
}

type handler struct{}

func (handler) Execute(args []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	cfg, _ := loadConfig(os.Args[1:])
	setupLog(cfg.DataDir, false)
	s <- svc.Status{State: svc.StartPending}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	restart := make(chan struct{}, 1)
	done := make(chan error, 1)
	go func() { done <- runApp(ctx, cfg, restart) }()
	s <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case c := <-r:
			switch c.Cmd {
			case svc.Interrogate:
				s <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				s <- svc.Status{State: svc.StopPending}
				cancel()
				<-done
				return false, 0
			}
		case <-restart:
			// ออกด้วยรหัสผิดพลาดเฉพาะบริการ → Windows รีสตาร์ตให้ตาม Recovery ที่ตั้งตอน install
			log.Println("รีสตาร์ตบริการเพื่อใช้เวอร์ชันใหม่")
			s <- svc.Status{State: svc.StopPending}
			cancel()
			<-done
			return true, 1
		case err := <-done:
			log.Println("บริการหยุดทำงาน:", err)
			return true, 2
		}
	}
}

func runAsService() {
	if err := svc.Run(serviceName, handler{}); err != nil {
		log.Println("svc.Run:", err)
	}
}

func serviceControl(cmd string, args []string) error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("เชื่อมต่อ Service Manager ไม่ได้ — ต้องเปิด PowerShell ด้วย \"Run as administrator\": %w", err)
	}
	defer m.Disconnect()

	switch cmd {
	case "install":
		exe, err := filepath.Abs(os.Args[0])
		if err != nil {
			return err
		}
		if s, err := m.OpenService(serviceName); err == nil {
			s.Close()
			return fmt.Errorf("มีบริการ %s อยู่แล้ว (ใช้ uninstall ก่อน)", serviceName)
		}
		cfg, err := loadConfig(args)
		if err != nil {
			return err
		}
		// ส่งค่า addr/data ที่ระบุตอนติดตั้งให้บริการใช้ต่อ
		svcArgs := []string{"run", "-addr", cfg.Addr, "-data", cfg.DataDir}
		s, err := m.CreateService(serviceName, exe, mgr.Config{
			DisplayName: "Billing Check", Description: "ระบบตรวจค่าจัดการพลังงาน Solar Rooftop",
			StartType: mgr.StartAutomatic, DelayedAutoStart: true,
		}, svcArgs...)
		if err != nil {
			return err
		}
		defer s.Close()
		// รีสตาร์ตอัตโนมัติเมื่อล้มเหลว/ออกด้วยรหัสผิดพลาด (ใช้ตอนอัพเดทตัวเอง)
		_ = s.SetRecoveryActions([]mgr.RecoveryAction{
			{Type: mgr.ServiceRestart, Delay: 3 * time.Second},
			{Type: mgr.ServiceRestart, Delay: 10 * time.Second},
			{Type: mgr.ServiceRestart, Delay: 30 * time.Second},
		}, 86400)
		_ = s.SetRecoveryActionsOnNonCrashFailures(true)
		if err := s.Start(); err != nil {
			fmt.Println("ติดตั้งแล้ว แต่เริ่มบริการไม่ได้:", err)
		}
		fmt.Printf("ติดตั้งบริการ %s แล้ว — เปิดเว็บที่ http://localhost%s\n", serviceName, cfg.Addr)
		fmt.Printf("ข้อมูลอยู่ที่ %s\n", cfg.DataDir)
		fmt.Println("อย่าลืมเปิดพอร์ตใน Windows Firewall ถ้าต้องการให้เครื่องอื่นเข้าถึง")
		return nil
	case "uninstall":
		s, err := m.OpenService(serviceName)
		if err != nil {
			return fmt.Errorf("ไม่พบบริการ %s", serviceName)
		}
		defer s.Close()
		_, _ = s.Control(svc.Stop)
		time.Sleep(2 * time.Second)
		if err := s.Delete(); err != nil {
			return err
		}
		fmt.Println("ลบบริการแล้ว (ข้อมูลยังอยู่ ไม่ถูกลบ)")
		return nil
	}
	s, err := m.OpenService(serviceName)
	if err != nil {
		return fmt.Errorf("ไม่พบบริการ %s — ติดตั้งก่อนด้วย install", serviceName)
	}
	defer s.Close()
	stop := func() error {
		st, err := s.Control(svc.Stop)
		if err != nil {
			return nil
		}
		for i := 0; i < 30 && st.State != svc.Stopped; i++ {
			time.Sleep(time.Second)
			if st, err = s.Query(); err != nil {
				return err
			}
		}
		return nil
	}
	switch cmd {
	case "start":
		return s.Start()
	case "stop":
		return stop()
	case "restart":
		if err := stop(); err != nil {
			return err
		}
		return s.Start()
	}
	return nil
}
