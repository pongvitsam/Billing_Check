/**
 * เตรียมภาพเอกสารก่อน OCR (ฝั่งเบราว์เซอร์): ลบเส้นตาราง แล้วขยาย
 * เอกสารที่แคปจากจอมักตัวเล็ก (ตัวเลขสูง ~8 px) และเส้นตารางทำให้ tesseract อ่านไม่ได้
 */
export async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("เปิดไฟล์ภาพไม่ได้"));
      i.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** ลบเส้นแนวนอน/แนวตั้งที่ยาวเกินตัวอักษร แล้วขยาย `scale` เท่า */
export function removeGridAndScale(img: HTMLImageElement, scale: number, thr = 170): HTMLCanvasElement {
  const W = img.width;
  const H = img.height;
  // ความยาวเส้นขั้นต่ำ ปรับตามขนาดภาพ (ภาพใหญ่ ตัวอักษรใหญ่ตาม)
  const unit = Math.max(1, W / 740);
  const hLine = Math.round(40 * unit);
  const vLine = Math.round(14 * unit);
  const c0 = document.createElement("canvas");
  c0.width = W;
  c0.height = H;
  const x0 = c0.getContext("2d")!;
  x0.drawImage(img, 0, 0);
  const d = x0.getImageData(0, 0, W, H);
  const dark = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    dark[i] = 0.299 * d.data[p] + 0.587 * d.data[p + 1] + 0.114 * d.data[p + 2] < thr ? 1 : 0;
  }
  const kill = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let s = -1;
    for (let x = 0; x <= W; x++) {
      const on = x < W && dark[y * W + x];
      if (on && s < 0) s = x;
      if (!on && s >= 0) {
        if (x - s >= hLine) for (let k = s; k < x; k++) kill[y * W + k] = 1;
        s = -1;
      }
    }
  }
  for (let x = 0; x < W; x++) {
    let s = -1;
    for (let y = 0; y <= H; y++) {
      const on = y < H && dark[y * W + x];
      if (on && s < 0) s = y;
      if (!on && s >= 0) {
        if (y - s >= vLine) for (let k = s; k < y; k++) kill[k * W + x] = 1;
        s = -1;
      }
    }
  }
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    const g = kill[i] ? 255 : 0.299 * d.data[p] + 0.587 * d.data[p + 1] + 0.114 * d.data[p + 2];
    d.data[p] = d.data[p + 1] = d.data[p + 2] = g;
  }
  x0.putImageData(d, 0, 0);
  const c = document.createElement("canvas");
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const x = c.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.drawImage(c0, 0, 0, c.width, c.height);
  return c;
}
