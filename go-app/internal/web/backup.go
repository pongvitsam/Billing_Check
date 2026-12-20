package web

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"time"

	"github.com/pongvitsam/Billing_Check/internal/store"
	"github.com/pongvitsam/Billing_Check/internal/updater"
)

func repoOrDefault(r string) string {
	if r == "" {
		return updater.DefaultRepo
	}
	return r
}

type backupFile struct {
	Name string
	Size int64
	At   time.Time
}

func (s *Server) backupDir() string { return filepath.Join(s.Cfg.DataDir, "backups") }

func (s *Server) listBackups() []backupFile {
	ents, _ := os.ReadDir(s.backupDir())
	var out []backupFile
	for _, e := range ents {
		if e.IsDir() || filepath.Ext(e.Name()) != ".db" {
			continue
		}
		if info, err := e.Info(); err == nil {
			out = append(out, backupFile{e.Name(), info.Size(), info.ModTime()})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out
}

// MakeBackup สำรองฐานข้อมูลเป็นไฟล์ใหม่ (เก็บไว้ล่าสุด 20 ไฟล์)
func (s *Server) MakeBackup(tag string) (string, error) {
	name := fmt.Sprintf("billing-check_%s_%s.db", time.Now().Format("20060102-150405"), tag)
	dest := filepath.Join(s.backupDir(), name)
	if err := s.St.Backup(dest); err != nil {
		return "", err
	}
	bs := s.listBackups()
	for i := 20; i < len(bs); i++ {
		_ = os.Remove(filepath.Join(s.backupDir(), bs[i].Name))
	}
	return name, nil
}

func (s *Server) systemBackup(w http.ResponseWriter, r *http.Request, u *store.User) {
	name, err := s.MakeBackup("manual")
	if err != nil {
		s.Redirect(w, r, "/system", "err", "สำรองข้อมูลไม่สำเร็จ: "+err.Error())
		return
	}
	s.St.Audit(u, "system", "backup", "backup", "สำรองฐานข้อมูล "+name, nil, nil)
	s.Redirect(w, r, "/system", "ok", "สำรองข้อมูลแล้ว: "+name)
}

var safeBackupName = regexp.MustCompile(`^billing-check_[0-9A-Za-z_\-]+\.db$`)

func (s *Server) systemBackupDownload(w http.ResponseWriter, r *http.Request, u *store.User) {
	name := r.PathValue("name")
	if !safeBackupName.MatchString(name) {
		s.NotFound(w, r, u)
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	http.ServeFile(w, r, filepath.Join(s.backupDir(), name))
}
