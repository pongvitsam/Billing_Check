"use client";

import { useEffect, useRef, useState } from "react";
import { HELP, type HelpKey } from "@/lib/helpText";

/**
 * ปุ่ม "?" มุมบนของหัวข้อ/ช่องที่มีการคำนวณ — กดดูคำอธิบายวิธีคิด
 * กล่องคำอธิบายใช้ position: fixed เพื่อไม่ถูกตัดในตารางที่เลื่อนแนวนอนได้ · ไม่พิมพ์ออกกระดาษ
 */
export function Help({ k, text }: { k?: HelpKey; text?: string }) {
  const body = text ?? (k ? HELP[k] : "");
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "mousedown" && (e.target as HTMLElement).closest("[data-help-pop]")) return;
      setPos(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  if (!body) return null;
  const W = 320;
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label="คำอธิบายวิธีคำนวณ"
        title="กดดูวิธีคำนวณ"
        className="no-print relative -top-1.5 ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-sky-400 bg-sky-50 align-top text-[10px] font-bold leading-none text-sky-700 hover:bg-sky-100"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pos) return setPos(null);
          const r = btn.current!.getBoundingClientRect();
          const left = Math.max(8, Math.min(r.left - W / 2, window.innerWidth - W - 8));
          setPos({ top: r.bottom + 6, left });
        }}
      >
        ?
      </button>
      {pos && (
        <div
          data-help-pop
          role="dialog"
          style={{ position: "fixed", top: pos.top, left: pos.left, width: W, zIndex: 60 }}
          className="no-print whitespace-pre-line rounded-md border border-sky-200 bg-white p-3 text-left text-xs font-normal leading-relaxed text-gray-800 shadow-lg"
        >
          {body}
        </div>
      )}
    </>
  );
}
