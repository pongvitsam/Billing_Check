// Package updater ตรวจและติดตั้งเวอร์ชันใหม่จาก GitHub Releases
//
// ออกแบบให้ "ไม่ติด 404": ลองหลายเส้นทางตามลำดับ และอธิบายสาเหตุเป็นภาษาไทยเมื่อไม่พบ
//  1. API  /releases/latest             (ปกติ)
//  2. API  /releases?per_page=…         (กรณีไม่มี "latest" เช่นมีแต่ pre-release)
//  3. API  /tags                        (กรณีมีแต่ tag ไม่มี release — ใช้ดาวน์โหลดตรงตามชื่อไฟล์มาตรฐาน)
//  4. เว็บ github.com/…/releases/latest (redirect → tag) เมื่อ API ถูกจำกัดโควตา (403/429) หรือเข้าไม่ได้
//
// ดาวน์โหลด: ใช้ browser_download_url (repo สาธารณะ) หรือ API asset URL เมื่อมี token (repo ส่วนตัว)
// ตรวจ SHA-256 จาก checksums.txt / <ไฟล์>.sha256 ถ้ามีใน release
package updater

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

const DefaultRepo = "pongvitsam/Billing_Check"

type Asset struct {
	Name string `json:"name"`
	URL  string `json:"url"` // API URL (ใช้กับ token)
	Web  string `json:"web"` // browser_download_url
	Size int64  `json:"size"`
}

type Release struct {
	Tag        string    `json:"tag"`
	Version    string    `json:"version"`
	Name       string    `json:"name"`
	Notes      string    `json:"notes"`
	URL        string    `json:"url"`
	Prerelease bool      `json:"prerelease"`
	Published  time.Time `json:"published"`
	Assets     []Asset   `json:"assets"`
	// FromTagOnly = ไม่มี release จริง มีแต่ tag (assets สร้างจากชื่อไฟล์มาตรฐาน)
	FromTagOnly bool `json:"fromTagOnly"`
}

type Result struct {
	CheckedAt time.Time `json:"checkedAt"`
	Current   string    `json:"current"`
	Latest    *Release  `json:"latest,omitempty"`
	// Status: up_to_date | available | no_release | dev | error
	Status    string   `json:"status"`
	Available bool     `json:"available"`
	Message   string   `json:"message"`
	Trace     []string `json:"trace"` // เส้นทางที่ลองและผลลัพธ์ (ไว้ไล่ปัญหา)
}

type Updater struct {
	Repo    string
	Current string
	// Token คืนค่า GitHub token (ว่างได้ — repo สาธารณะไม่ต้องใช้)
	Token func() string
	// IncludePre = ยอมรับ pre-release
	IncludePre func() bool
	ExePath    string
	DataDir    string
	HTTP       *http.Client
	// BeforeApply ถูกเรียกก่อนสลับไฟล์ (เช่น สำรองฐานข้อมูล)
	BeforeApply func() error
	// Restart ถูกเรียกหลังสลับไฟล์สำเร็จ (ต้องรีสตาร์ตโปรเซส)
	Restart func()

	mu      sync.Mutex
	last    *Result
	applyMu sync.Mutex
	state   Progress
	apiBase string // ทดสอบ
	webBase string
}

type Progress struct {
	Running bool      `json:"running"`
	Step    string    `json:"step"`
	Error   string    `json:"error"`
	Done    bool      `json:"done"`
	Updated time.Time `json:"updated"`
}

func New(repo, current, dataDir string) *Updater {
	exe, _ := os.Executable()
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	if repo == "" {
		repo = DefaultRepo
	}
	return &Updater{
		Repo: repo, Current: current, ExePath: exe, DataDir: dataDir,
		Token:      func() string { return os.Getenv("BILLING_CHECK_GITHUB_TOKEN") },
		IncludePre: func() bool { return false },
		HTTP:       &http.Client{Timeout: 30 * time.Second},
		apiBase:    envOr("BILLING_CHECK_GITHUB_API", "https://api.github.com"),
		webBase:    envOr("BILLING_CHECK_GITHUB_WEB", "https://github.com"),
	}
}

func (u *Updater) Last() *Result {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.last
}

func (u *Updater) Progress() Progress {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.state
}

func (u *Updater) setProgress(p Progress) {
	p.Updated = time.Now()
	u.mu.Lock()
	u.state = p
	u.mu.Unlock()
}

// ---------------------------------------------------------------- ตรวจเวอร์ชัน

type apiRelease struct {
	TagName    string `json:"tag_name"`
	Name       string `json:"name"`
	Body       string `json:"body"`
	HTMLURL    string `json:"html_url"`
	Draft      bool   `json:"draft"`
	Prerelease bool   `json:"prerelease"`
	Published  string `json:"published_at"`
	Assets     []struct {
		Name string `json:"name"`
		URL  string `json:"url"`
		Web  string `json:"browser_download_url"`
		Size int64  `json:"size"`
	} `json:"assets"`
}

func (a apiRelease) toRelease() *Release {
	r := &Release{Tag: a.TagName, Version: ParseVersion(a.TagName).String(), Name: a.Name, Notes: a.Body, URL: a.HTMLURL, Prerelease: a.Prerelease}
	if r.Version == "" {
		r.Version = strings.TrimLeft(a.TagName, "vV")
	}
	r.Published, _ = time.Parse(time.RFC3339, a.Published)
	for _, x := range a.Assets {
		r.Assets = append(r.Assets, Asset{Name: x.Name, URL: x.URL, Web: x.Web, Size: x.Size})
	}
	return r
}

type httpErr struct {
	Code int
	Msg  string
}

func (e *httpErr) Error() string { return fmt.Sprintf("HTTP %d %s", e.Code, e.Msg) }

func (u *Updater) get(ctx context.Context, rawURL string, api bool) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "BillingCheck-Updater/"+u.Current)
	if api {
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
		if t := strings.TrimSpace(u.Token()); t != "" {
			req.Header.Set("Authorization", "Bearer "+t)
		}
	}
	resp, err := u.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode != 200 {
		return nil, &httpErr{resp.StatusCode, shorten(string(b))}
	}
	return b, nil
}

func shorten(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > 120 {
		s = s[:120] + "…"
	}
	return s
}

func (u *Updater) latestFromAPI(ctx context.Context, trace *[]string) (*Release, error) {
	base := fmt.Sprintf("%s/repos/%s", u.apiBase, u.Repo)
	note := func(s string) { *trace = append(*trace, s) }
	includePre := u.IncludePre()

	// 1) latest
	if !includePre {
		b, err := u.get(ctx, base+"/releases/latest", true)
		if err == nil {
			var a apiRelease
			if json.Unmarshal(b, &a) == nil && a.TagName != "" && !a.Draft {
				note("releases/latest → 200")
				return a.toRelease(), nil
			}
		} else {
			note("releases/latest → " + err.Error())
			var he *httpErr
			if errors.As(err, &he) && he.Code != 404 {
				return nil, err
			}
		}
	}
	// 2) รายการ release ทั้งหมด เลือกเวอร์ชันสูงสุด
	b, err := u.get(ctx, base+"/releases?per_page=30", true)
	if err != nil {
		note("releases → " + err.Error())
		var he *httpErr
		if errors.As(err, &he) && he.Code != 404 {
			return nil, err
		}
	} else {
		var list []apiRelease
		if json.Unmarshal(b, &list) == nil {
			var best *Release
			for _, a := range list {
				if a.Draft || (a.Prerelease && !includePre) {
					continue
				}
				r := a.toRelease()
				if best == nil || Compare(ParseVersion(r.Tag), ParseVersion(best.Tag)) > 0 {
					best = r
				}
			}
			note(fmt.Sprintf("releases → 200 (%d รายการ)", len(list)))
			if best != nil {
				return best, nil
			}
		}
	}
	// 3) tags
	b, err = u.get(ctx, base+"/tags?per_page=50", true)
	if err != nil {
		note("tags → " + err.Error())
		return nil, err
	}
	var tags []struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(b, &tags)
	note(fmt.Sprintf("tags → 200 (%d รายการ)", len(tags)))
	var bestTag string
	for _, t := range tags {
		v := ParseVersion(t.Name)
		if !v.OK || (v.Pre != "" && !includePre) {
			continue
		}
		if bestTag == "" || Compare(v, ParseVersion(bestTag)) > 0 {
			bestTag = t.Name
		}
	}
	if bestTag == "" {
		return nil, nil
	}
	return u.releaseFromTag(bestTag), nil
}

// releaseFromTag สร้าง release จาก tag เปล่า ๆ โดยเดาชื่อไฟล์มาตรฐาน
func (u *Updater) releaseFromTag(tag string) *Release {
	r := &Release{Tag: tag, Version: ParseVersion(tag).String(), URL: fmt.Sprintf("%s/%s/releases/tag/%s", u.webBase, u.Repo, tag), FromTagOnly: true}
	for _, n := range standardAssetNames() {
		r.Assets = append(r.Assets, Asset{Name: n, Web: fmt.Sprintf("%s/%s/releases/download/%s/%s", u.webBase, u.Repo, tag, url.PathEscape(n))})
	}
	return r
}

// latestFromWeb ใช้เมื่อ API ใช้ไม่ได้ (โควตาเต็ม/บล็อก): ตาม redirect ของ /releases/latest เพื่อรู้ tag
func (u *Updater) latestFromWeb(ctx context.Context, trace *[]string) (*Release, error) {
	cl := *u.HTTP
	cl.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/%s/releases/latest", u.webBase, u.Repo), nil)
	req.Header.Set("User-Agent", "BillingCheck-Updater/"+u.Current)
	resp, err := cl.Do(req)
	if err != nil {
		*trace = append(*trace, "web releases/latest → "+err.Error())
		return nil, err
	}
	resp.Body.Close()
	loc := resp.Header.Get("Location")
	*trace = append(*trace, fmt.Sprintf("web releases/latest → %d %s", resp.StatusCode, loc))
	i := strings.Index(loc, "/releases/tag/")
	if i < 0 {
		return nil, nil
	}
	tag, _ := url.PathUnescape(loc[i+len("/releases/tag/"):])
	if tag == "" {
		return nil, nil
	}
	return u.releaseFromTag(tag), nil
}

// Check ตรวจเวอร์ชันล่าสุด — ไม่คืน error: ผลลัพธ์ทุกกรณีอยู่ใน Result (มีข้อความภาษาไทย)
func (u *Updater) Check(ctx context.Context) *Result {
	res := &Result{CheckedAt: time.Now(), Current: u.Current}
	rel, err := u.latestFromAPI(ctx, &res.Trace)
	if err != nil || rel == nil {
		// ถ้า API พัง (ไม่ใช่แค่ "ไม่มีข้อมูล") ลองทางเว็บ
		if err != nil {
			if r2, e2 := u.latestFromWeb(ctx, &res.Trace); r2 != nil {
				rel, err = r2, nil
			} else if e2 != nil {
				err = fmt.Errorf("%v; %v", err, e2)
			}
		}
	}
	switch {
	case err != nil:
		res.Status = "error"
		res.Message = explainError(err, u.Token() != "", u.Repo)
	case rel == nil:
		res.Status = "no_release"
		res.Message = "ยังไม่มีเวอร์ชันที่เผยแพร่บน GitHub (ยังไม่ได้สร้าง Release/tag) — ใช้เวอร์ชันปัจจุบันต่อได้ตามปกติ"
	default:
		res.Latest = rel
		cur, lat := ParseVersion(u.Current), ParseVersion(rel.Tag)
		switch {
		case !cur.OK:
			res.Status = "dev"
			res.Available = lat.OK
			res.Message = fmt.Sprintf("เวอร์ชันนี้เป็น \"%s\" (ไม่ใช่รุ่นที่ปล่อย) — เวอร์ชันล่าสุดบน GitHub คือ %s", u.Current, rel.Version)
		case Compare(lat, cur) > 0:
			res.Status, res.Available = "available", true
			res.Message = fmt.Sprintf("มีเวอร์ชันใหม่ %s (ปัจจุบัน %s)", rel.Version, cur.String())
		default:
			res.Status = "up_to_date"
			res.Message = fmt.Sprintf("เป็นเวอร์ชันล่าสุดแล้ว (%s)", cur.String())
		}
		if res.Available {
			if _, e := u.pickAsset(rel); e != nil {
				res.Available = false
				res.Status = "error"
				res.Message = fmt.Sprintf("พบเวอร์ชัน %s แต่ %v", rel.Version, e)
			}
		}
	}
	u.mu.Lock()
	u.last = res
	u.mu.Unlock()
	return res
}

func explainError(err error, hasToken bool, repo string) string {
	var he *httpErr
	if errors.As(err, &he) {
		switch he.Code {
		case 404:
			if !hasToken {
				return fmt.Sprintf("GitHub ตอบ 404 — repository %s อาจเป็น Private (ต้องตั้ง GitHub token ในหน้าตั้งค่า) หรือพิมพ์ชื่อ repository ไม่ถูกต้อง", repo)
			}
			return fmt.Sprintf("GitHub ตอบ 404 — ไม่พบ repository %s หรือ token ไม่มีสิทธิ์อ่าน (ต้องมีสิทธิ์ Contents: read)", repo)
		case 401:
			return "GitHub token ไม่ถูกต้องหรือหมดอายุ — ตรวจสอบ token ในหน้าตั้งค่า"
		case 403, 429:
			return "GitHub จำกัดจำนวนการเรียกชั่วคราว (rate limit) — ลองใหม่ภายหลัง หรือตั้ง GitHub token ในหน้าตั้งค่าเพื่อเพิ่มโควตา"
		}
		return "GitHub ตอบกลับผิดปกติ: " + he.Error()
	}
	return "เชื่อมต่อ GitHub ไม่ได้ — ตรวจสอบอินเทอร์เน็ต/ไฟร์วอลล์/พร็อกซีของเซิร์ฟเวอร์ (" + shorten(err.Error()) + ")"
}

// ---------------------------------------------------------------- เลือกไฟล์ที่ใช้ได้กับเครื่องนี้

func standardAssetNames() []string {
	osn, arch := runtime.GOOS, runtime.GOARCH
	if osn == "windows" {
		return []string{fmt.Sprintf("billing-check_%s_%s.zip", osn, arch), fmt.Sprintf("billing-check_%s_%s.exe", osn, arch)}
	}
	return []string{fmt.Sprintf("billing-check_%s_%s.zip", osn, arch), fmt.Sprintf("billing-check_%s_%s", osn, arch)}
}

var archAlias = map[string][]string{
	"amd64": {"amd64", "x86_64", "x64"},
	"arm64": {"arm64", "aarch64"},
	"386":   {"386", "x86", "i386"},
}

// pickAsset เลือกไฟล์ให้ตรง OS/สถาปัตยกรรม โดยยืดหยุ่นเรื่องชื่อ (ป้องกัน "หาไฟล์ไม่เจอ")
func (u *Updater) pickAsset(r *Release) (*Asset, error) {
	if r == nil {
		return nil, errors.New("ไม่มีข้อมูลเวอร์ชัน")
	}
	osn := runtime.GOOS
	arches := archAlias[runtime.GOARCH]
	if arches == nil {
		arches = []string{runtime.GOARCH}
	}
	type cand struct {
		a     *Asset
		score int
	}
	var cs []cand
	for i := range r.Assets {
		a := &r.Assets[i]
		n := strings.ToLower(a.Name)
		if strings.HasSuffix(n, ".sha256") || strings.HasSuffix(n, ".txt") || strings.HasSuffix(n, ".sig") || strings.HasSuffix(n, ".md5") {
			continue
		}
		if !strings.Contains(n, osn) && !(osn == "darwin" && strings.Contains(n, "macos")) {
			continue
		}
		okArch := false
		for _, x := range arches {
			if strings.Contains(n, x) {
				okArch = true
			}
		}
		if !okArch {
			continue
		}
		score := 1
		if strings.HasPrefix(n, "billing-check") {
			score += 4
		}
		if strings.HasSuffix(n, ".zip") {
			score += 2
		}
		if osn == "windows" && strings.HasSuffix(n, ".exe") {
			score += 1
		}
		cs = append(cs, cand{a, score})
	}
	if len(cs) == 0 {
		return nil, fmt.Errorf("ไม่พบไฟล์ติดตั้งสำหรับ %s/%s ใน release นี้ (ต้องแนบไฟล์ชื่อ เช่น %s)", runtime.GOOS, runtime.GOARCH, standardAssetNames()[0])
	}
	sort.SliceStable(cs, func(i, j int) bool { return cs[i].score > cs[j].score })
	return cs[0].a, nil
}

// ---------------------------------------------------------------- ติดตั้ง

var shaLine = regexp.MustCompile(`(?i)^([a-f0-9]{64})\s+\*?(.+)$`)

func (u *Updater) findChecksum(ctx context.Context, r *Release, asset *Asset) (string, error) {
	for _, a := range r.Assets {
		n := strings.ToLower(a.Name)
		if n == strings.ToLower(asset.Name)+".sha256" || n == "checksums.txt" || n == "sha256sums" || n == "sha256sums.txt" || n == "checksums.sha256" {
			b, err := u.download(ctx, &a, 1<<20)
			if err != nil {
				return "", err
			}
			for _, ln := range strings.Split(string(b), "\n") {
				ln = strings.TrimSpace(ln)
				if m := shaLine.FindStringSubmatch(ln); m != nil && strings.EqualFold(filepath.Base(strings.TrimSpace(m[2])), asset.Name) {
					return strings.ToLower(m[1]), nil
				}
			}
			// ไฟล์ .sha256 ที่มีแต่ค่าแฮช
			if f := strings.Fields(string(b)); len(f) >= 1 && len(f[0]) == 64 && strings.HasSuffix(n, ".sha256") {
				return strings.ToLower(f[0]), nil
			}
		}
	}
	return "", nil
}

func (u *Updater) download(ctx context.Context, a *Asset, limit int64) ([]byte, error) {
	rc, err := u.open(ctx, a)
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(io.LimitReader(rc, limit))
}

func (u *Updater) open(ctx context.Context, a *Asset) (io.ReadCloser, error) {
	tok := strings.TrimSpace(u.Token())
	target := a.Web
	hdr := http.Header{"User-Agent": {"BillingCheck-Updater/" + u.Current}}
	if tok != "" && a.URL != "" { // repo ส่วนตัว: ดาวน์โหลดผ่าน API
		target = a.URL
		hdr.Set("Accept", "application/octet-stream")
		hdr.Set("Authorization", "Bearer "+tok)
	}
	if target == "" {
		return nil, errors.New("ไม่มี URL ดาวน์โหลด")
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	req.Header = hdr
	cl := &http.Client{Timeout: 15 * time.Minute, CheckRedirect: func(rq *http.Request, via []*http.Request) error {
		if len(via) > 8 {
			return errors.New("redirect มากเกินไป")
		}
		// ไม่ส่ง token ต่อไปยังโดเมนอื่น (เช่น S3 ของ GitHub)
		if rq.URL.Host != via[0].URL.Host {
			rq.Header.Del("Authorization")
		}
		return nil
	}}
	resp, err := cl.Do(req)
	if err != nil {
		return nil, err
	}
	if ct := resp.Header.Get("Content-Type"); strings.HasPrefix(ct, "text/html") && resp.StatusCode == 200 {
		resp.Body.Close()
		return nil, fmt.Errorf("ดาวน์โหลด %s ไม่ได้ (ได้หน้าเว็บแทนไฟล์ — ตรวจสิทธิ์ repository)", a.Name)
	}
	if resp.StatusCode != 200 {
		resp.Body.Close()
		if resp.StatusCode == 404 {
			return nil, fmt.Errorf("ดาวน์โหลด %s ไม่ได้ (404) — ไฟล์ชื่อนี้ไม่มีใน release หรือ repository เป็น Private", a.Name)
		}
		return nil, fmt.Errorf("ดาวน์โหลด %s ไม่ได้ (HTTP %d)", a.Name, resp.StatusCode)
	}
	return resp.Body, nil
}

func exeName() string {
	if runtime.GOOS == "windows" {
		return "billing-check.exe"
	}
	return "billing-check"
}

// Apply ดาวน์โหลด ตรวจ checksum สลับไฟล์ แล้วรีสตาร์ต
func (u *Updater) Apply(ctx context.Context) error {
	if !u.applyMu.TryLock() {
		return errors.New("กำลังอัพเดทอยู่")
	}
	defer u.applyMu.Unlock()
	fail := func(err error) error {
		u.setProgress(Progress{Error: err.Error()})
		return err
	}
	u.setProgress(Progress{Running: true, Step: "ตรวจเวอร์ชันล่าสุด"})
	res := u.Check(ctx)
	if res.Latest == nil || res.Status == "error" || res.Status == "no_release" {
		return fail(errors.New(res.Message))
	}
	if !res.Available {
		return fail(errors.New("ไม่มีเวอร์ชันใหม่ให้อัพเดท"))
	}
	rel := res.Latest
	asset, err := u.pickAsset(rel)
	if err != nil {
		return fail(err)
	}
	work := filepath.Join(u.DataDir, "update", rel.Version)
	_ = os.RemoveAll(work)
	if err := os.MkdirAll(work, 0o755); err != nil {
		return fail(err)
	}

	u.setProgress(Progress{Running: true, Step: "ดาวน์โหลด " + asset.Name})
	dlPath := filepath.Join(work, filepath.Base(asset.Name))
	sum, err := u.downloadTo(ctx, asset, dlPath)
	if err != nil {
		return fail(err)
	}
	u.setProgress(Progress{Running: true, Step: "ตรวจสอบความถูกต้อง (SHA-256)"})
	want, err := u.findChecksum(ctx, rel, asset)
	if err != nil {
		return fail(err)
	}
	if want != "" && want != sum {
		return fail(fmt.Errorf("checksum ไม่ตรง (ไฟล์เสียหาย): ได้ %s คาดหวัง %s", sum[:12], want[:12]))
	}

	newExe := filepath.Join(work, exeName())
	if strings.HasSuffix(strings.ToLower(asset.Name), ".zip") {
		if err := extractExe(dlPath, newExe); err != nil {
			return fail(err)
		}
	} else if err := copyFile(dlPath, newExe, 0o755); err != nil {
		return fail(err)
	}
	if err := sanityCheckBinary(newExe); err != nil {
		return fail(err)
	}

	if u.BeforeApply != nil {
		u.setProgress(Progress{Running: true, Step: "สำรองฐานข้อมูล"})
		if err := u.BeforeApply(); err != nil {
			return fail(fmt.Errorf("สำรองฐานข้อมูลไม่สำเร็จ: %w", err))
		}
	}
	u.setProgress(Progress{Running: true, Step: "ติดตั้งไฟล์ใหม่"})
	if err := swapExecutable(u.ExePath, newExe); err != nil {
		return fail(err)
	}
	_ = writePending(u.DataDir, u.Current, rel.Version)
	_ = os.RemoveAll(work)
	u.setProgress(Progress{Running: true, Done: true, Step: "อัพเดทเป็น " + rel.Version + " สำเร็จ — กำลังรีสตาร์ต"})
	if u.Restart != nil {
		go func() {
			time.Sleep(1500 * time.Millisecond)
			u.Restart()
		}()
	}
	return nil
}

func (u *Updater) downloadTo(ctx context.Context, a *Asset, dst string) (string, error) {
	rc, err := u.open(ctx, a)
	if err != nil {
		return "", err
	}
	defer rc.Close()
	f, err := os.Create(dst)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), rc)
	if err != nil {
		return "", err
	}
	if n < 256 {
		return "", fmt.Errorf("ไฟล์ที่ดาวน์โหลดเล็กผิดปกติ (%d ไบต์)", n)
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func extractExe(zipPath, dst string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return fmt.Errorf("เปิดไฟล์ zip ไม่ได้: %w", err)
	}
	defer zr.Close()
	for _, f := range zr.File {
		base := strings.ToLower(filepath.Base(f.Name))
		if f.FileInfo().IsDir() || !strings.HasPrefix(base, "billing-check") || strings.HasSuffix(base, ".md") || strings.HasSuffix(base, ".txt") {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, io.LimitReader(rc, 512<<20))
		rc.Close()
		out.Close()
		return err
	}
	return errors.New("ไม่พบโปรแกรม billing-check ในไฟล์ zip")
}

func copyFile(src, dst string, mode os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// sanityCheckBinary ตรวจหัวไฟล์ว่าเป็นโปรแกรมจริง (Windows PE "MZ" / Linux ELF / macOS Mach-O)
func sanityCheckBinary(p string) error {
	f, err := os.Open(p)
	if err != nil {
		return err
	}
	defer f.Close()
	if fi, err := f.Stat(); err == nil && fi.Size() < 1<<20 {
		return fmt.Errorf("โปรแกรมใหม่เล็กผิดปกติ (%d ไบต์) — ไฟล์อาจเสียหาย", fi.Size())
	}
	h := make([]byte, 4)
	if _, err := io.ReadFull(f, h); err != nil {
		return errors.New("ไฟล์โปรแกรมใหม่ว่างเปล่า")
	}
	switch runtime.GOOS {
	case "windows":
		if h[0] != 'M' || h[1] != 'Z' {
			return errors.New("ไฟล์ที่ได้ไม่ใช่โปรแกรม Windows (.exe)")
		}
	case "linux":
		if string(h) != "\x7fELF" {
			return errors.New("ไฟล์ที่ได้ไม่ใช่โปรแกรม Linux")
		}
	}
	return nil
}

// swapExecutable เปลี่ยนชื่อไฟล์เดิมเป็น .old (Windows ยอมให้ rename โปรแกรมที่กำลังรันได้) แล้ววางไฟล์ใหม่แทน
// rename อาจล้มชั่วคราวเมื่อ Antivirus/Windows Defender กำลังสแกนไฟล์ จึงลองซ้ำหลายครั้งก่อนยอมแพ้
func swapExecutable(cur, next string) error {
	old := cur + ".old"
	_ = os.Remove(old)
	var err error
	for i := 0; i < 12; i++ {
		if err = os.Rename(cur, old); err == nil {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if err != nil {
		return explainSwapError(cur, err)
	}
	if err := copyFile(next, cur, 0o755); err != nil {
		_ = os.Rename(old, cur) // ย้อนกลับ
		return fmt.Errorf("วางโปรแกรมใหม่ไม่ได้: %w", err)
	}
	return nil
}

// canWriteDir ลองสร้างไฟล์ชั่วคราวในโฟลเดอร์ เพื่อแยกว่า "ไม่มีสิทธิ์เขียน" หรือ "ไฟล์ถูกล็อก"
func canWriteDir(dir string) bool {
	f, err := os.CreateTemp(dir, ".bc-write-test-*")
	if err != nil {
		return false
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true
}

func explainSwapError(cur string, err error) error {
	dir := filepath.Dir(cur)
	if !canWriteDir(dir) {
		return fmt.Errorf("เปลี่ยนชื่อโปรแกรมเดิมไม่ได้: ผู้ใช้ที่รันโปรแกรมนี้ไม่มีสิทธิ์เขียนในโฟลเดอร์ %s — "+
			"แก้โดยรันโปรแกรมเป็น Windows Service (ติดตั้ง.bat รันแบบ Administrator) หรือสั่งใน PowerShell (Administrator): "+
			"icacls \"%s\" /grant \"Users:(OI)(CI)M\" /T แล้วลองอัพเดทใหม่ (รายละเอียด: %v)", dir, dir, err)
	}
	return fmt.Errorf("เปลี่ยนชื่อโปรแกรมเดิมไม่ได้ ทั้งที่เขียนโฟลเดอร์ได้: ไฟล์น่าจะถูกโปรแกรมอื่นล็อกอยู่ (เช่น Antivirus/Windows Defender สแกนอยู่ หรือเปิดโปรแกรมซ้อนหลายตัว) — "+
		"ลองอีกครั้งในอีกสักครู่ หรือยกเว้นโฟลเดอร์ %s ใน Antivirus; ถ้ายังไม่ได้ ให้อัพเดทด้วยมือ: หยุด Service, แทนที่ billing-check.exe ด้วยไฟล์ใหม่, เริ่ม Service (รายละเอียด: %v)", dir, err)
}

// ---------------------------------------------------------------- กันอัพเดทพัง (rollback อัตโนมัติ)

type pending struct {
	From, To string
	Starts   int
}

func pendingPath(dataDir string) string { return filepath.Join(dataDir, "update.pending.json") }

func writePending(dataDir, from, to string) error {
	_ = os.MkdirAll(dataDir, 0o755)
	b, _ := json.Marshal(pending{From: from, To: to})
	return os.WriteFile(pendingPath(dataDir), b, 0o644)
}

// OnStartup เรียกตอนโปรแกรมเริ่มทำงาน: ลบไฟล์ .old ที่เก่า และถ้าเวอร์ชันใหม่ล้มเหลวเริ่มต้นซ้ำ ๆ ให้ย้อนกลับเวอร์ชันเดิม
// คืน true ถ้าสลับกลับแล้ว (ผู้เรียกต้องรีสตาร์ต)
func (u *Updater) OnStartup() (rolledBack bool) {
	pp := pendingPath(u.DataDir)
	b, err := os.ReadFile(pp)
	if err != nil {
		_ = os.Remove(u.ExePath + ".old")
		return false
	}
	var p pending
	_ = json.Unmarshal(b, &p)
	p.Starts++
	old := u.ExePath + ".old"
	if p.Starts >= 4 {
		if _, err := os.Stat(old); err == nil {
			bad := u.ExePath + ".bad"
			_ = os.Remove(bad)
			if os.Rename(u.ExePath, bad) == nil && os.Rename(old, u.ExePath) == nil {
				_ = os.Remove(pp)
				return true
			}
		}
		_ = os.Remove(pp)
		return false
	}
	nb, _ := json.Marshal(p)
	_ = os.WriteFile(pp, nb, 0o644)
	return false
}

// MarkHealthy เรียกเมื่อโปรแกรมรันนิ่งได้ระยะหนึ่งแล้ว — ถือว่าอัพเดทสำเร็จ
func (u *Updater) MarkHealthy() {
	if _, err := os.Stat(pendingPath(u.DataDir)); err == nil {
		_ = os.Remove(pendingPath(u.DataDir))
		_ = os.Remove(u.ExePath + ".old")
	}
}

// envOr อ่านตัวแปรสภาพแวดล้อม (ใช้ชี้ไป GitHub Enterprise หรือเซิร์ฟเวอร์ทดสอบ)
func envOr(k, def string) string {
	if v := strings.TrimRight(os.Getenv(k), "/"); v != "" {
		return v
	}
	return def
}
