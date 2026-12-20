// สร้างชุด OCR ฝั่งเบราว์เซอร์สำหรับแอป Go (รันเฉพาะผู้พัฒนา — ผู้ใช้ปลายทางไม่ต้องมี node)
//   node go-app/tools/build-ocr.mjs
// ผลลัพธ์ (commit เข้า repo): go-app/internal/web/assets/static/ocr/
//   bill-ocr.js.gz            ตรรกะอ่าน/ตรวจเอกสาร (รวม src/lib/ocr + tesseract.js + pdf.js) → window.BillOCR
//   worker.min.js.gz          tesseract worker
//   core/*.wasm.js.gz         tesseract core เฉพาะที่จำเป็น (simd-lstm, lstm) — relaxedsimd ใช้ไฟล์ simd แทน (ดู readings_ocr.go)
//   lang/eng.traineddata.gz   โมเดลภาษาอังกฤษ (ไฟล์ gzip อยู่แล้ว ส่งตามเดิม)
//   pdf.worker.min.mjs.gz     pdf.js worker
// ไฟล์ .gz ถูกส่งแบบ Content-Encoding: gzip โดย handler ใน internal/web/readings_ocr.go
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname; // go-app/tools
const goApp = path.resolve(here, "..");
const root = path.resolve(goApp, "../legacy-nextjs"); // โปรเจกต์ Next.js เดิม (มี node_modules)
const out = path.join(goApp, "internal/web/assets/static/ocr");
const nm = (p) => path.join(root, "node_modules", p);

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "core"), { recursive: true });
mkdirSync(path.join(out, "lang"), { recursive: true });

const gz = (src, dest) => writeFileSync(dest, gzipSync(readFileSync(src), { level: 9 }));
const kb = (f) => (statSync(f).size / 1024).toFixed(0) + " KB";

// 1) bundle ตรรกะ OCR/ตรวจเอกสาร
const srcDir = path.join(root, "src");
const tmpJs = path.join(here, ".bill-ocr.tmp.js");
await build({
  entryPoints: [path.join(here, "ocr-entry.ts")],
  outfile: tmpJs,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@": srcDir },
  nodePaths: [path.join(root, "node_modules")],
  plugins: [
    {
      // pdfPages.ts ชี้ worker ไป /pdfjs/... (ของ Next.js) → เปลี่ยนเป็น /static/ocr/ ของแอป Go
      name: "pdfjs-worker-path",
      setup(b) {
        b.onLoad({ filter: /pdfPages\.ts$/ }, (a) => ({
          contents: readFileSync(a.path, "utf8").replace("/pdfjs/pdf.worker.min.mjs", "/static/ocr/pdf.worker.min.mjs"),
          loader: "ts",
        }));
      },
    },
  ],
});
gz(tmpJs, path.join(out, "bill-ocr.js.gz"));
rmSync(tmpJs);

// 2) tesseract worker / core / ภาษา, pdf.js worker
gz(nm("tesseract.js/dist/worker.min.js"), path.join(out, "worker.min.js.gz"));
// เบราว์เซอร์ที่รองรับ SIMD ใช้ simd-lstm (relaxedsimd ถูก alias มาที่ไฟล์นี้) · ที่ไม่รองรับใช้ lstm
const core = nm("tesseract.js-core");
for (const f of ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]) gz(path.join(core, f), path.join(out, "core", f + ".gz"));
const lang = nm("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz");
cpSync(lang, path.join(out, "lang", "eng.traineddata.gz"));
gz(nm("pdfjs-dist/build/pdf.worker.min.mjs"), path.join(out, "pdf.worker.min.mjs.gz"));

let total = 0;
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else {
      total += statSync(p).size;
      console.log(path.relative(out, p).padEnd(48), kb(p));
    }
  }
};
walk(out);
console.log("รวม", (total / 1048576).toFixed(1), "MB");
