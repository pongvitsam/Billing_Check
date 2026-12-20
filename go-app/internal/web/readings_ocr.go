package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// ไฟล์ OCR ฝั่งเบราว์เซอร์ (tesseract.js / pdf.js) ฝังในไฟล์ .exe — ดู go-app/tools/build-ocr.mjs
// ไฟล์ที่เก็บเป็น .gz จะส่งแบบ Content-Encoding: gzip (ย่อขนาดไบนารี) ส่วน eng.traineddata.gz ส่งตามจริง (tesseract แตกไฟล์เอง)

func (s *Server) ocrAsset(w http.ResponseWriter, r *http.Request) {
	name := path.Clean("/" + r.PathValue("file"))[1:]
	if name == "" || strings.Contains(name, "..") {
		http.NotFound(w, r)
		return
	}
	// tesseract.js เลือก core ตามความสามารถของเบราว์เซอร์ — เราเก็บไว้เฉพาะ simd-lstm และ lstm
	// (relaxed-simd ใช้ไฟล์ simd ได้เพราะรองรับ SIMD อยู่แล้ว)
	if dir, base := path.Split(name); dir == "core/" && strings.HasPrefix(base, "tesseract-core") && strings.HasSuffix(base, ".wasm.js") {
		if strings.Contains(base, "simd") {
			name = "core/tesseract-core-simd-lstm.wasm.js"
		} else {
			name = "core/tesseract-core-lstm.wasm.js"
		}
	}
	ctype := "application/octet-stream"
	switch {
	case strings.HasSuffix(name, ".js"), strings.HasSuffix(name, ".mjs"):
		ctype = "text/javascript; charset=utf-8"
	}
	h := w.Header()
	h.Set("Cache-Control", "public, max-age=86400")
	h.Set("Vary", "Accept-Encoding")
	h.Set("X-Content-Type-Options", "nosniff")
	if b, err := fs.ReadFile(assets, "assets/static/ocr/"+name); err == nil {
		h.Set("Content-Type", ctype)
		_, _ = w.Write(b)
		return
	}
	gz, err := fs.ReadFile(assets, "assets/static/ocr/"+name+".gz")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h.Set("Content-Type", ctype)
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		_, _ = w.Write(gz)
		return
	}
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		http.Error(w, "ไฟล์เสียหาย", http.StatusInternalServerError)
		return
	}
	defer zr.Close()
	_, _ = io.Copy(w, zr)
}

// คำอธิบายวิธีคำนวณ (ปุ่ม "?") — ตรงกับ src/lib/helpText.ts
var rdHelp = map[string]string{
	"previous":      "เลขอ่านครั้งก่อน (สะสม)\n• งวดแรก: กรอกตามเอกสาร = ค่าเริ่มต้นของมิเตอร์\n• งวดถัดไป: ดึงเลขอ่านครั้งล่าสุดของงวดก่อนมาให้อัตโนมัติ\n• ผู้ดูแลแก้ได้ (ติ๊ก “แก้ครั้งก่อน”) เมื่อมีปัญหา",
	"usedKwh":       "หน่วยที่ใช้ = ครั้งล่าสุด − ครั้งก่อน (แยก A / B / C)\n• เปลี่ยนมิเตอร์/รีเซ็ต: (เลขสุดท้ายมิเตอร์เก่า − ครั้งก่อน) + (ครั้งล่าสุด − เลขเริ่มมิเตอร์ใหม่)\n• ติดลบ = เลขอ่านถอยหลัง → บันทึกไม่ได้\n• แถว “รวม” = A + B + C",
	"baseRate":      "อัตราค่าไฟฟ้าปกติ (เรทฐาน) ตามสัญญา ต่อหน่วย แยก A On-peak / B Off-peak / C Holiday — ตั้งไว้ในหน้าโครงการ (เรทเฉพาะสถานที่ใช้แทนถ้ามี)",
	"paidRate":      "เรทหลังหักส่วนลด = ROUND(อัตราค่าไฟฟ้าปกติ × (1 − ส่วนลด%), 4)\nเช่น 4.1839 × (1 − 15%) = 3.5563\nแก้เองได้ในหน้าโครงการ (ช่องสีเหลือง)",
	"baseLine":      "ก่อนส่วนลด (ต่อเรท) = ROUND(หน่วย × อัตราค่าไฟฟ้าปกติ, 2)\nแถวรวม = ผลรวมของ A + B + C",
	"amountLine":    "ค่าจัดการพลังงาน (ต่อเรท) = ROUND(หน่วย × เรทหลังส่วนลด, 2)\nแถวรวม = ผลรวมของ A + B + C (ปัดทีละเรทก่อนรวม ตามเอกสารบริษัท)\nไม่รวม VAT",
	"peaShare":      "ส่วนแบ่ง กฟภ. = ROUND(ค่าจัดการพลังงานรวม × % กฟภ., 2)\nคิดส่วน กฟภ. ก่อนเสมอ",
	"companyShare":  "ส่วนแบ่งบริษัท = ค่าจัดการพลังงานรวม − ส่วน กฟภ.\n(กฟภ. + บริษัท = ค่าจัดการรวมพอดีทุกครั้ง)",
	"vat":           "VAT 7% = ROUND(ค่าจัดการพลังงานรวม × 7%, 2) — แสดงเพื่อทราบเท่านั้น\nเอกสารบริษัทเป็นยอด “ไม่รวม VAT” และส่วนแบ่งคิดจากยอดก่อน VAT",
	"amountInclVat": "ค่าจัดการรวม VAT = ค่าจัดการพลังงานรวม + VAT 7%",
	"forecastMonth": "ประมาณการต่อเดือน = ค่าของปีสัญญานั้น ÷ 12 (จากตารางประเมินตลอดสัญญาของสถานที่)\n• หน่วย = หน่วย/ปี ÷ 12\n• บาท = ค่าจัดการ/ปี หรือ ค่าผลประหยัด/ปี ÷ 12 (ตามที่ตั้งในโครงการ)\nปีสัญญา: งวด 1–12 = ปีที่ 1, 13–24 = ปีที่ 2 …",
	"actual":        "ผลิตได้จริง = หน่วยรวมทุกมิเตอร์ของงวดนี้ / บาท = ก่อนส่วนลดรวม",
	"diff":          "ส่วนต่าง = จริง − ประมาณการ\n% = ส่วนต่างหน่วย ÷ ประมาณการหน่วย × 100\nติดลบ = ผลิตได้ต่ำกว่าประมาณการ\nเกินเกณฑ์ที่ตั้งไว้ (เช่น ±50%) ระบบจะเตือนและต้องยืนยันก่อนบันทึก",
	"companyCheck":  "เทียบกับยอดที่กรอกในช่อง “ตามเอกสารบริษัท”\n• ตรงกัน = เท่ากันทุกสตางค์ (หน่วย 4 ตำแหน่ง)\n• ต่าง = บริษัทเรียกเก็บ − โปรแกรมคำนวณ",
	"periodNo":      "งวดที่ n / N\n• n = จำนวนเดือนนับจากงวดที่ 1 (งวดที่ 1 = เดือนที่ใช้ไฟครบเดือนแรกหลังวันเริ่มให้บริการ)\n• N = อายุสัญญา (ปี) × 12",
	"feeMonth":      "เดือนของค่าจัดการ = เดือนของ (วันที่อ่านหน่วย − 1 วัน)\nเช่น อ่าน 1 ก.ค. → ค่าจัดการเดือน มิ.ย.",
	"readDate":      "วันที่อ่านหน่วย ตามช่องวันที่ในฟอร์ม (ค่าเริ่มต้น = วันอ่านประจำของสถานที่ในเดือนถัดไป)\nช่วงอ่านหน่วย = วันที่อ่านครั้งก่อน ถึง วันที่อ่านครั้งนี้ − 1 วัน",
	"contractLife":  "อายุสัญญา = ปี ( ปี × 12 เดือน ) ตามข้อมูลโครงการ",
	"shareRatio":    "อัตราส่วนแบ่งตามที่ตั้งในหน้าโครงการ (กฟภ. + บริษัท = 100%)",
	"headerAuto":    "ทุกช่องสร้างอัตโนมัติทุกเดือนจากข้อมูลโครงการ/สถานที่/งวด\nกด “แก้ไข” เพื่อแก้เฉพาะงวดนี้ — งวดถัดไปกลับเป็นค่าอัตโนมัติ",
	"billCheck":     "เทียบเอกสารที่วางกับที่โปรแกรมคำนวณ ทีละช่อง\n• ตรง = เท่ากัน\n• ไม่ตรง = ตัวเลขในเอกสารชัดเจนแต่ต่างจากโปรแกรม (เอกสารน่าจะผิด)\n• ไม่มั่นใจ = อ่านภาพได้ไม่ชัด หรือหาตัวเลขอื่นยืนยันไม่ได้ — ดูภาพ\n• อ่านไม่ได้ = หาช่องนี้ในภาพไม่เจอ",
}
