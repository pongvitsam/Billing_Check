"use client";

import { useEffect, useRef, useState } from "react";

const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const DAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

/** "2026-10-21" → { y: 2026, m: 9, d: 21 } */
function parseIso(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}
const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** แสดงแบบพิมพ์: 21/10/2569 */
const toTyped = (v: string) => {
  const p = parseIso(v);
  return p ? `${pad(p.d)}/${pad(p.m + 1)}/${p.y + 543}` : "";
};
/** แสดงแบบอ่าน: วันอังคารที่ 21 ตุลาคม 2569 */
const toLong = (v: string) => {
  const p = parseIso(v);
  if (!p) return "";
  const wd = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"][new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()];
  return `วัน${wd}ที่ ${p.d} ${MONTHS[p.m]} ${p.y + 543}`;
};
/** รับ "21/10/2569", "21/10/69", "21-10-2026", "2026-10-21" → ISO หรือ null */
function parseTyped(s: string): string | null {
  const t = s.trim();
  if (!t) return "";
  if (parseIso(t)) return t;
  const m = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2,4})$/.exec(t);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]) - 1;
  let y = Number(m[3]);
  if (y < 100) y += 2500; // 69 → 2569
  if (y > 2400) y -= 543; // พ.ศ. → ค.ศ.
  if (mo < 0 || mo > 11 || d < 1 || d > daysIn(y, mo)) return null;
  return toIso(y, mo, d);
}

/**
 * ช่องวันที่ภาษาไทย (ปี พ.ศ.) — พิมพ์ วว/ดด/ปปปป หรือเลือกจากปฏิทิน
 * ส่งค่าในฟอร์มเป็น YYYY-MM-DD (ค.ศ.) ผ่าน input hidden ชื่อ `name`
 */
export function ThaiDateInput({
  name,
  value,
  defaultValue = "",
  onChange,
  required,
  disabled,
  placeholder = "วว/ดด/ปปปป (พ.ศ.)",
}: {
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (iso: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const iso = controlled ? value : inner;
  const [typed, setTyped] = useState(toTyped(iso));
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState(false);
  const p0 = parseIso(iso);
  const today = new Date();
  const [view, setView] = useState({ y: p0?.y ?? today.getFullYear(), m: p0?.m ?? today.getMonth() });
  const box = useRef<HTMLDivElement>(null);

  // ซิงก์ข้อความที่แสดงเมื่อค่าจากภายนอกเปลี่ยน
  const [lastIso, setLastIso] = useState(iso);
  if (iso !== lastIso) {
    setLastIso(iso);
    setTyped(toTyped(iso));
    setBad(false);
  }

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const commit = (v: string) => {
    if (!controlled) setInner(v);
    onChange?.(v);
    setTyped(toTyped(v));
    setBad(false);
    const p = parseIso(v);
    if (p) setView({ y: p.y, m: p.m });
  };

  const shift = (n: number) => setView((v) => ({ y: v.y + Math.floor((v.m + n) / 12), m: (((v.m + n) % 12) + 12) % 12 }));
  const first = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: daysIn(view.y, view.m) }, (_, i) => i + 1)];
  const todayIso = toIso(today.getFullYear(), today.getMonth(), today.getDate());
  const years: number[] = [];
  for (let y = today.getFullYear() - 6; y <= today.getFullYear() + 30; y++) years.push(y);
  if (!years.includes(view.y)) years.push(view.y);

  return (
    <div className="relative" ref={box}>
      <input type="hidden" name={name} value={iso} />
      <div className="flex gap-1">
        <input
          className={`inp ${bad ? "border-red-500 bg-red-50" : ""}`}
          style={{ minWidth: "7.5rem" }}
          value={typed}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          inputMode="numeric"
          onChange={(e) => {
            setTyped(e.target.value);
            const v = parseTyped(e.target.value);
            if (v !== null && (v === "" || e.target.value.replace(/\D/g, "").length >= 6)) {
              if (!controlled) setInner(v);
              onChange?.(v);
              setBad(false);
              const p = parseIso(v);
              if (p) setView({ y: p.y, m: p.m });
            }
          }}
          onBlur={() => {
            const v = parseTyped(typed);
            if (v === null) setBad(true);
            else commit(v);
          }}
        />
        <button type="button" className="btn shrink-0 px-2" disabled={disabled} onClick={() => setOpen((o) => !o)} title="เลือกจากปฏิทิน" aria-label="เปิดปฏิทิน">
          📅
        </button>
      </div>
      {iso && !bad && <div className="mt-0.5 text-xs text-muted">{toLong(iso)}</div>}
      {bad && <div className="mt-0.5 text-xs text-bad">รูปแบบวันที่ไม่ถูกต้อง (เช่น 21/10/2569)</div>}

      {open && (
        <div className="absolute left-0 top-full z-40 mt-1 w-72 rounded-lg border border-line bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center gap-1">
            <button type="button" className="btn shrink-0 px-2 py-1" onClick={() => shift(-1)} aria-label="เดือนก่อน">‹</button>
            <select className="inp px-1" style={{ width: "auto", flex: "1 1 0", minWidth: 0 }} value={view.m} onChange={(e) => setView((v) => ({ ...v, m: Number(e.target.value) }))}>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <select className="inp px-1" style={{ width: "5.25rem", flex: "none" }} value={view.y} onChange={(e) => setView((v) => ({ ...v, y: Number(e.target.value) }))}>
              {years.sort((a, b) => a - b).map((y) => <option key={y} value={y}>{y + 543}</option>)}
            </select>
            <button type="button" className="btn shrink-0 px-2 py-1" onClick={() => shift(1)} aria-label="เดือนถัดไป">›</button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-sm">
            {DAYS.map((d, i) => (
              <div key={d} className={`py-1 text-xs font-semibold ${i === 0 ? "text-bad" : "text-muted"}`}>{d}</div>
            ))}
            {cells.map((d, i) => {
              if (!d) return <div key={`e${i}`} />;
              const v = toIso(view.y, view.m, d);
              const sel = v === iso;
              const isToday = v === todayIso;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    commit(v);
                    setOpen(false);
                  }}
                  className={`rounded-md py-1.5 ${sel ? "bg-brand font-semibold text-white" : isToday ? "border border-brand text-brand" : i % 7 === 0 ? "text-bad hover:bg-gray-100" : "hover:bg-brand-soft"}`}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-xs">
            <button type="button" className="text-brand hover:underline" onClick={() => { commit(todayIso); setOpen(false); }}>วันนี้</button>
            {!required && <button type="button" className="text-muted hover:underline" onClick={() => { commit(""); setOpen(false); }}>ล้างค่า</button>}
            <button type="button" className="text-muted hover:underline" onClick={() => setOpen(false)}>ปิด</button>
          </div>
        </div>
      )}
    </div>
  );
}
