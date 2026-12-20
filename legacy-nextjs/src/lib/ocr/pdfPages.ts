/**
 * อ่านไฟล์ PDF ที่บริษัทส่งมา (ในเบราว์เซอร์ ไม่ส่งไฟล์ออกนอกเครื่อง)
 *  - หน้าที่มีข้อความในไฟล์ (PDF ที่สร้างจากโปรแกรม) → ดึงข้อความตรง ๆ แม่นทุกตัวอักษร รวมภาษาไทย
 *  - หน้าที่เป็นภาพสแกน (ไม่มีข้อความ) → วาดเป็นภาพ ให้ OCR อ่านต่อ
 */
export interface PdfPage {
  pageNo: number;
  /** ข้อความเรียงเป็นบรรทัดตามตำแหน่งบนหน้า (null = หน้าสแกน ไม่มีข้อความ) */
  text: string | null;
  /** ภาพของหน้า (เฉพาะหน้าสแกน) */
  image?: Blob;
}

export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

type TextItem = { str: string; transform: number[] };

/** รวมชิ้นข้อความเป็นบรรทัด: กลุ่มตามแนว y แล้วเรียงซ้าย→ขวา */
export function itemsToLines(items: TextItem[]): string {
  const rows: { y: number; parts: { x: number; s: string }[] }[] = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let r = rows.find((row) => Math.abs(row.y - y) < 3);
    if (!r) rows.push((r = { y, parts: [] }));
    r.parts.push({ x, s: it.str.trim() });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ")).join("\n");
}

export async function readPdfPages(file: File, onProgress?: (done: number, total: number) => void): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const out: PdfPage[] = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      const text = itemsToLines(tc.items as TextItem[]);
      if (text.replace(/\s/g, "").length >= 40) out.push({ pageNo: n, text });
      else {
        // หน้าสแกน: วาดความละเอียดสูงให้ OCR อ่าน
        const viewport = page.getViewport({ scale: 2.5 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
        const image = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("แปลงหน้า PDF เป็นภาพไม่ได้"))), "image/png"));
        out.push({ pageNo: n, text: null, image });
      }
      onProgress?.(n, pdf.numPages);
    }
  } finally {
    await task.destroy();
  }
  return out;
}
