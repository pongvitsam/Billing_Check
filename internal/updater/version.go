package updater

import (
	"strconv"
	"strings"
)

// Version = ตัวเลขเวอร์ชันที่แยกแล้ว (รองรับ "v1.2.3", "1.2.3", "1.2.3-beta.1", "1.2")
type Version struct {
	Nums [3]int
	Pre  string
	OK   bool
}

func ParseVersion(s string) Version {
	s = strings.TrimSpace(s)
	s = strings.TrimLeft(s, "vV")
	if i := strings.IndexByte(s, '+'); i >= 0 { // build metadata ไม่นับ
		s = s[:i]
	}
	pre := ""
	if i := strings.IndexByte(s, '-'); i >= 0 {
		s, pre = s[:i], s[i+1:]
	}
	parts := strings.Split(s, ".")
	if len(parts) == 0 || len(parts) > 3 || s == "" {
		return Version{}
	}
	v := Version{Pre: pre, OK: true}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return Version{}
		}
		v.Nums[i] = n
	}
	return v
}

// Compare คืน -1 / 0 / 1 (a เทียบ b); เวอร์ชันที่แยกไม่ได้ถือว่าเก่าสุด
func Compare(a, b Version) int {
	if !a.OK || !b.OK {
		switch {
		case !a.OK && !b.OK:
			return 0
		case !a.OK:
			return -1
		}
		return 1
	}
	for i := 0; i < 3; i++ {
		if a.Nums[i] != b.Nums[i] {
			if a.Nums[i] < b.Nums[i] {
				return -1
			}
			return 1
		}
	}
	switch {
	case a.Pre == b.Pre:
		return 0
	case a.Pre == "":
		return 1 // release > pre-release
	case b.Pre == "":
		return -1
	case a.Pre < b.Pre:
		return -1
	}
	return 1
}

func (v Version) String() string {
	if !v.OK {
		return ""
	}
	s := strconv.Itoa(v.Nums[0]) + "." + strconv.Itoa(v.Nums[1]) + "." + strconv.Itoa(v.Nums[2])
	if v.Pre != "" {
		s += "-" + v.Pre
	}
	return s
}
