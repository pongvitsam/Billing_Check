//go:build !windows

package main

import "errors"

func isWindowsService() bool { return false }
func runAsService()          {}
func serviceControl(cmd string, args []string) error {
	return errors.New("คำสั่งนี้ใช้ได้บน Windows เท่านั้น — บน Linux ให้ใช้ systemd (ดู docs/DEPLOY.md)")
}
