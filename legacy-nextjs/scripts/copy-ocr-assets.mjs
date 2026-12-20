// คัดลอกไฟล์ OCR (tesseract.js) ไปไว้ใน public/ เพื่อใช้งานแบบออฟไลน์บน intranet ได้
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "public", "tesseract");
mkdirSync(path.join(out, "core"), { recursive: true });
mkdirSync(path.join(out, "lang"), { recursive: true });
cpSync(path.join(root, "node_modules/tesseract.js/dist/worker.min.js"), path.join(out, "worker.min.js"));
const core = path.join(root, "node_modules/tesseract.js-core");
for (const f of readdirSync(core)) if (/^tesseract-core.*\.(js|wasm)$/.test(f)) cpSync(path.join(core, f), path.join(out, "core", f));
cpSync(path.join(root, "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), path.join(out, "lang", "eng.traineddata.gz"));
// PDF.js worker (อ่านไฟล์ PDF ในเบราว์เซอร์)
mkdirSync(path.join(root, "public", "pdfjs"), { recursive: true });
cpSync(path.join(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"), path.join(root, "public", "pdfjs", "pdf.worker.min.mjs"));
console.log("OCR assets copied to public/tesseract and public/pdfjs");
