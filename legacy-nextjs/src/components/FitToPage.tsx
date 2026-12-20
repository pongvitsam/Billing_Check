"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** ความสูงพื้นที่เนื้อหาของกระดาษ A4 (297mm − ขอบบนล่าง 10mm × 2) */
const PAGE_INNER_MM = 277;
/** ย่อได้ไม่เกินนี้ — ถ้าความสูงต้องย่อมากกว่านี้ตัวหนังสือจะเล็กเกินอ่าน ให้ไหลต่อหน้าถัดไปตามปกติ */
const MIN_SCALE = 0.6;

/**
 * บังคับเนื้อหาของใบสรุป "เรื่องเดียว = 1 หน้า A4": ย่อขนาดอัตโนมัติให้พอดีทั้งความกว้างและความสูง
 * (ทั้งหน้าจอและตอนพิมพ์) — ถ้าความสูงต้องย่อต่ำกว่า minScale จะย่อเฉพาะให้พอดีความกว้าง
 * แล้วยอมไหลเป็นหลายหน้า (ตัวเลขไม่ถูกตัดขอบขวา)
 */
export function FitToPage({ children, minScale = MIN_SCALE }: { children: ReactNode; minScale?: number }) {
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ scale: number; overflow: boolean }>({ scale: 1, overflow: false });

  useEffect(() => {
    const measure = () => {
      const el = inner.current;
      if (!el) return;
      const avail = (PAGE_INNER_MM * 96) / 25.4;
      const prev = el.style.zoom;
      // หาสเกลที่พอดีความกว้างก่อน แล้วค่อยตรวจความสูง (วนซ้ำเพราะข้อความขึ้นบรรทัดใหม่เมื่อย่อ)
      const solve = (withHeight: boolean) => {
        let s = 1;
        for (let i = 0; i < 6; i++) {
          el.style.zoom = String(s);
          const w = el.scrollWidth, cw = el.clientWidth;
          const h = el.getBoundingClientRect().height;
          let next = s;
          if (w > cw + 1) next = Math.min(next, s * (cw / w) * 0.995);
          if (withHeight && h > avail) next = Math.min(next, s * (avail / h) * 0.995);
          if (next >= s - 0.001) break;
          s = next;
        }
        return s;
      };
      const full = solve(true);
      let result: { scale: number; overflow: boolean };
      if (full >= minScale) result = { scale: full, overflow: false };
      else result = { scale: solve(false), overflow: true };
      el.style.zoom = prev;
      setFit(result);
    };
    measure();
    document.fonts?.ready.then(measure);
    window.addEventListener("resize", measure);
    window.addEventListener("beforeprint", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("beforeprint", measure);
    };
  }, [minScale]);

  const { scale, overflow } = fit;
  return (
    <div style={overflow ? { minHeight: `${PAGE_INNER_MM}mm` } : { height: `${PAGE_INNER_MM}mm`, overflow: "hidden" }}>
      <div ref={inner} style={{ zoom: scale }}>
        {children}
      </div>
    </div>
  );
}
