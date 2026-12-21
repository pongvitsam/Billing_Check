package updater

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestVersionCompare(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"v1.2.3", "1.2.3", 0}, {"1.2.10", "1.2.9", 1}, {"1.0.0", "1.0.0-beta.1", 1},
		{"v2", "1.9.9", 1}, {"1.2", "1.2.0", 0}, {"dev", "0.0.1", -1}, {"0.9.0", "v1.0.0", -1},
	}
	for _, c := range cases {
		if got := Compare(ParseVersion(c.a), ParseVersion(c.b)); got != c.want {
			t.Errorf("%s vs %s = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func assetName() string { return fmt.Sprintf("billing-check_%s_%s.zip", runtime.GOOS, runtime.GOARCH) }

// fakeGitHub จำลอง API + เว็บ + ไฟล์ดาวน์โหลด โดยกำหนดพฤติกรรมของแต่ละเส้นทางได้
type fakeGitHub struct {
	latest, list, tags, webLatest int // สถานะ HTTP ของแต่ละเส้นทาง
	releases                      []map[string]any
	tagNames                      []string
	zip                           []byte
	badSum                        bool
	srv                           *httptest.Server
}

func exeBytes() []byte {
	b := make([]byte, 2<<20)
	copy(b, []byte("MZ"))
	if runtime.GOOS == "linux" {
		copy(b, []byte("\x7fELF"))
	}
	return b
}

func makeZip(content []byte) []byte {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	name := "billing-check.exe"
	if runtime.GOOS != "windows" {
		name = "billing-check"
	}
	w, _ := zw.Create(name)
	w.Write(content)
	zw.Close()
	return buf.Bytes()
}

func newFake(t *testing.T) *fakeGitHub {
	f := &fakeGitHub{latest: 200, list: 200, tags: 200, webLatest: 302, zip: makeZip(exeBytes())}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/o/r/releases/latest", func(w http.ResponseWriter, r *http.Request) {
		if f.latest != 200 {
			http.Error(w, `{"message":"Not Found"}`, f.latest)
			return
		}
		for _, rel := range f.releases {
			if rel["prerelease"] == false {
				json.NewEncoder(w).Encode(rel)
				return
			}
		}
		http.Error(w, `{"message":"Not Found"}`, 404)
	})
	mux.HandleFunc("/repos/o/r/releases", func(w http.ResponseWriter, r *http.Request) {
		if f.list != 200 {
			http.Error(w, "x", f.list)
			return
		}
		json.NewEncoder(w).Encode(f.releases)
	})
	mux.HandleFunc("/repos/o/r/tags", func(w http.ResponseWriter, r *http.Request) {
		if f.tags != 200 {
			http.Error(w, "x", f.tags)
			return
		}
		var out []map[string]string
		for _, n := range f.tagNames {
			out = append(out, map[string]string{"name": n})
		}
		json.NewEncoder(w).Encode(out)
	})
	mux.HandleFunc("/o/r/releases/latest", func(w http.ResponseWriter, r *http.Request) {
		if f.webLatest == 302 && len(f.tagNames) > 0 {
			w.Header().Set("Location", "/o/r/releases/tag/"+f.tagNames[0])
		}
		w.WriteHeader(f.webLatest)
	})
	dl := func(w http.ResponseWriter, r *http.Request) { w.Write(f.zip) }
	mux.HandleFunc("/dl/"+assetName(), dl)
	mux.HandleFunc("/o/r/releases/download/", dl)
	mux.HandleFunc("/dl/checksums.txt", func(w http.ResponseWriter, r *http.Request) {
		sum := sha256.Sum256(f.zip)
		h := hex.EncodeToString(sum[:])
		if f.badSum {
			h = strings.Repeat("0", 64)
		}
		fmt.Fprintf(w, "%s  %s\n", h, assetName())
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeGitHub) release(tag string, pre bool) map[string]any {
	return map[string]any{"tag_name": tag, "name": tag, "body": "notes", "html_url": f.srv.URL + "/o/r/releases/tag/" + tag, "draft": false, "prerelease": pre,
		"assets": []map[string]any{
			{"name": assetName(), "url": f.srv.URL + "/dl/" + assetName(), "browser_download_url": f.srv.URL + "/dl/" + assetName(), "size": len(f.zip)},
			{"name": "checksums.txt", "url": f.srv.URL + "/dl/checksums.txt", "browser_download_url": f.srv.URL + "/dl/checksums.txt", "size": 100},
		}}
}

func newUpdater(t *testing.T, f *fakeGitHub, cur string) *Updater {
	dir := t.TempDir()
	exe := filepath.Join(dir, "billing-check.exe")
	os.WriteFile(exe, append(exeBytes()[:100], []byte("OLD")...), 0o755)
	u := New("o/r", cur, filepath.Join(dir, "data"))
	u.ExePath = exe
	u.apiBase, u.webBase = f.srv.URL, f.srv.URL
	return u
}

func ctx() context.Context {
	c, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	time.AfterFunc(25*time.Second, cancel)
	return c
}

func TestCheck_NoReleaseYet_Is404Friendly(t *testing.T) {
	f := newFake(t)
	f.latest = 404 // repo เปล่า: latest = 404, list ว่าง, tags ว่าง
	u := newUpdater(t, f, "1.0.0")
	r := u.Check(ctx())
	if r.Status != "no_release" || r.Available {
		t.Fatalf("ต้องเป็น no_release ไม่ใช่ error: %+v", r)
	}
	if !strings.Contains(r.Message, "ยังไม่มีเวอร์ชัน") {
		t.Errorf("ข้อความ: %s", r.Message)
	}
}

func TestCheck_Latest404ButListHasRelease(t *testing.T) {
	f := newFake(t)
	f.latest = 404
	f.releases = []map[string]any{f.release("v1.1.0", false), f.release("v1.2.0", false)}
	u := newUpdater(t, f, "1.0.0")
	r := u.Check(ctx())
	if r.Status != "available" || r.Latest.Version != "1.2.0" {
		t.Fatalf("%+v", r)
	}
}

func TestCheck_OnlyPrerelease(t *testing.T) {
	f := newFake(t)
	f.latest = 404
	f.releases = []map[string]any{f.release("v2.0.0-beta.1", true)}
	u := newUpdater(t, f, "1.0.0")
	if r := u.Check(ctx()); r.Status != "no_release" {
		t.Fatalf("ปิด pre-release ต้องไม่เห็น: %+v", r)
	}
	u.IncludePre = func() bool { return true }
	if r := u.Check(ctx()); r.Status != "available" || r.Latest.Version != "2.0.0-beta.1" {
		t.Fatalf("%+v", r)
	}
}

func TestCheck_TagsOnlyFallback(t *testing.T) {
	f := newFake(t)
	f.latest = 404
	f.releases = nil
	f.tagNames = []string{"v1.3.0", "v1.2.0"}
	u := newUpdater(t, f, "1.0.0")
	r := u.Check(ctx())
	if r.Status != "available" || !r.Latest.FromTagOnly || r.Latest.Version != "1.3.0" {
		t.Fatalf("%+v", r)
	}
	a, err := u.pickAsset(r.Latest)
	if err != nil || !strings.Contains(a.Web, "/releases/download/v1.3.0/") {
		t.Fatalf("%v %+v", err, a)
	}
}

func TestCheck_RateLimitFallsBackToWeb(t *testing.T) {
	f := newFake(t)
	f.latest, f.list, f.tags = 403, 403, 403
	f.tagNames = []string{"v1.5.0"}
	u := newUpdater(t, f, "1.0.0")
	r := u.Check(ctx())
	if r.Status != "available" || r.Latest.Version != "1.5.0" {
		t.Fatalf("ต้องใช้ทางเว็บเมื่อ API ติด rate limit: %+v", r)
	}
}

func TestCheck_PrivateRepoMessage(t *testing.T) {
	f := newFake(t)
	f.latest, f.list, f.tags, f.webLatest = 404, 404, 404, 404
	f.tagNames = nil
	u := newUpdater(t, f, "1.0.0")
	r := u.Check(ctx())
	// 404 ทุกเส้นทาง = repo ส่วนตัวหรือชื่อผิด → error ที่อธิบายสาเหตุ (ส่วน repo สาธารณะที่ยังไม่มี release จะได้ 200 รายการว่าง = no_release)
	if r.Status != "error" || !strings.Contains(r.Message, "Private") {
		t.Fatalf("%+v", r)
	}
	f.latest, f.list, f.tags = 401, 401, 401
	if r := u.Check(ctx()); r.Status != "error" || !strings.Contains(r.Message, "token") {
		t.Fatalf("%+v", r)
	}
}

func TestCheck_UpToDateAndDev(t *testing.T) {
	f := newFake(t)
	f.releases = []map[string]any{f.release("v1.0.0", false)}
	if r := newUpdater(t, f, "v1.0.0").Check(ctx()); r.Status != "up_to_date" {
		t.Fatalf("%+v", r)
	}
	if r := newUpdater(t, f, "dev").Check(ctx()); r.Status != "dev" || !r.Available {
		t.Fatalf("%+v", r)
	}
}

func TestPickAsset_Flexible(t *testing.T) {
	u := &Updater{}
	osn, arch := runtime.GOOS, runtime.GOARCH
	if arch != "amd64" {
		t.Skip()
	}
	r := &Release{Assets: []Asset{{Name: "notes.txt"}, {Name: "Billing-Check-" + osn + "-x64.zip"}, {Name: "checksums.txt"}}}
	a, err := u.pickAsset(r)
	if err != nil || !strings.HasSuffix(a.Name, ".zip") {
		t.Fatalf("%v %+v", err, a)
	}
	if _, err := u.pickAsset(&Release{Assets: []Asset{{Name: "source.zip"}}}); err == nil {
		t.Error("ต้อง error เมื่อไม่มีไฟล์ตรงกับเครื่อง")
	}
}

func TestApply_EndToEnd(t *testing.T) {
	f := newFake(t)
	f.releases = []map[string]any{f.release("v1.1.0", false)}
	u := newUpdater(t, f, "1.0.0")
	backedUp, restarted := false, make(chan struct{}, 1)
	u.BeforeApply = func() error { backedUp = true; return nil }
	u.Restart = func() { restarted <- struct{}{} }
	if err := u.Apply(ctx()); err != nil {
		t.Fatal(err)
	}
	if !backedUp {
		t.Error("ต้องสำรองก่อนอัพเดท")
	}
	select {
	case <-restarted:
	case <-time.After(5 * time.Second):
		t.Error("ไม่ได้เรียก restart")
	}
	got, _ := os.ReadFile(u.ExePath)
	if len(got) != 2<<20 {
		t.Errorf("ไฟล์ใหม่ไม่ถูกวาง (%d ไบต์)", len(got))
	}
	if _, err := os.Stat(u.ExePath + ".old"); err != nil {
		t.Error("ต้องเก็บ .old ไว้เผื่อย้อนกลับ")
	}
	if _, err := os.Stat(pendingPath(u.DataDir)); err != nil {
		t.Error("ต้องมี pending marker")
	}
}

func TestApply_BadChecksumRejected(t *testing.T) {
	f := newFake(t)
	f.badSum = true
	f.releases = []map[string]any{f.release("v1.1.0", false)}
	u := newUpdater(t, f, "1.0.0")
	before, _ := os.ReadFile(u.ExePath)
	err := u.Apply(ctx())
	if err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("ต้องปฏิเสธ checksum ผิด: %v", err)
	}
	after, _ := os.ReadFile(u.ExePath)
	if !bytes.Equal(before, after) {
		t.Error("ห้ามแตะไฟล์เดิมเมื่อตรวจไม่ผ่าน")
	}
}

func TestRollbackAfterRepeatedFailedStarts(t *testing.T) {
	f := newFake(t)
	u := newUpdater(t, f, "1.1.0")
	os.WriteFile(u.ExePath+".old", []byte("MZ-previous"), 0o755)
	writePending(u.DataDir, "1.0.0", "1.1.0")
	for i := 0; i < 3; i++ {
		if u.OnStartup() {
			t.Fatalf("ย้อนกลับเร็วเกินไปที่รอบ %d", i+1)
		}
	}
	if !u.OnStartup() {
		t.Fatal("เริ่มไม่ขึ้นครบ 4 ครั้งต้องย้อนกลับ")
	}
	b, _ := os.ReadFile(u.ExePath)
	if string(b) != "MZ-previous" {
		t.Errorf("ต้องกลับเป็นไฟล์เดิม: %q", b)
	}
}

func TestMarkHealthyClearsPending(t *testing.T) {
	f := newFake(t)
	u := newUpdater(t, f, "1.1.0")
	os.WriteFile(u.ExePath+".old", []byte("x"), 0o755)
	writePending(u.DataDir, "1.0.0", "1.1.0")
	u.MarkHealthy()
	if _, err := os.Stat(pendingPath(u.DataDir)); err == nil {
		t.Error("ต้องลบ pending")
	}
	if _, err := os.Stat(u.ExePath + ".old"); err == nil {
		t.Error("ต้องลบ .old")
	}
}

func TestExplainSwapError(t *testing.T) {
	// โฟลเดอร์ที่เขียนไม่ได้/ไม่มีอยู่ → บอกว่าไม่มีสิทธิ์เขียน พร้อมคำสั่ง icacls
	err := explainSwapError(filepath.Join(t.TempDir(), "no-such-dir", "billing-check.exe"), errors.New("Access is denied."))
	if !strings.Contains(err.Error(), "ไม่มีสิทธิ์เขียน") || !strings.Contains(err.Error(), "icacls") {
		t.Fatalf("ข้อความไม่ตรง: %v", err)
	}
	// โฟลเดอร์เขียนได้แต่ rename ไม่ได้ → บอกว่าไฟล์น่าจะถูกล็อก
	err = explainSwapError(filepath.Join(t.TempDir(), "billing-check.exe"), errors.New("Access is denied."))
	if !strings.Contains(err.Error(), "ถูกโปรแกรมอื่นล็อก") {
		t.Fatalf("ข้อความไม่ตรง: %v", err)
	}
}
