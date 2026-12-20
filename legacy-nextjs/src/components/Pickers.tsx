"use client";

import { useEffect, useId, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function useSetParams() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    router.push(`${pathname}?${p.toString()}`);
  };
}


/** ช่องที่พิมพ์ค้นหาได้ หรือกดลูกศรเลือกจากรายการ (datalist) — เลือกแล้วเรียก onPick(value) */
function Combo({ options, value, onPick, placeholder, disabled, className }: {
  options: { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
  placeholder: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const current = options.find((o) => o.value === value)?.label ?? "";
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  const commit = (v: string) => {
    const hit = options.find((o) => o.label === v) ?? options.find((o) => o.label.toLowerCase() === v.trim().toLowerCase());
    if (hit) {
      setText(hit.label);
      if (hit.value !== value) onPick(hit.value);
    }
  };
  return (
    <>
      <input
        className={`inp ${className ?? ""}`}
        list={id}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
        onBlur={() => setText(current)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(text); } }}
      />
      <datalist id={id}>
        {options.map((o) => <option key={o.value} value={o.label} />)}
      </datalist>
    </>
  );
}

export interface PickerProject {
  id: string;
  name: string;
  sites: { id: string; name: string }[];
}

/** ตัวเลือก โครงการ → สถานที่ → งวด (เขียนลง query string) */
export function SitePeriodPicker({
  projects,
  projectId,
  siteId,
  period,
  showSite = true,
  showPeriod = true,
  showProject = true,
}: {
  projects: PickerProject[];
  projectId?: string;
  siteId?: string;
  period?: string;
  showSite?: boolean;
  showPeriod?: boolean;
  showProject?: boolean;
}) {
  const set = useSetParams();
  const proj = projects.find((p) => p.id === projectId);
  const [y, m] = (period ?? "").split("-").map(Number);
  const years: number[] = [];
  for (let yy = 2024; yy <= 2052; yy++) years.push(yy);
  const step = (d: number) => {
    const t = new Date(Date.UTC(y, m - 1 + d, 1));
    set({ period: `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}` });
  };
  const siteIdx = proj?.sites.findIndex((s) => s.id === siteId) ?? -1;
  return (
    <div className="no-print flex flex-wrap items-end gap-3">
      {showProject && <div>
        <label className="lbl">โครงการ</label>
        <Combo
          className="min-w-48"
          value={projectId ?? ""}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
          placeholder="พิมพ์หรือเลือกโครงการ"
          onPick={(v) => set({ project: v, site: null, period: null })}
        />
      </div>}
      {showSite && (
        <div className="flex items-end gap-1">
          <div>
            <label className="lbl">สถานที่ {proj ? `(${proj.sites.length})` : ""}</label>
            <Combo
              className="min-w-80"
              value={siteId ?? ""}
              options={(proj?.sites ?? []).map((s, i) => ({ value: s.id, label: `${i + 1}. ${s.name}` }))}
              placeholder="พิมพ์หรือเลือกสถานที่"
              disabled={!proj}
              onPick={(v) => set({ site: v })}
            />
          </div>
          {proj && siteIdx >= 0 && (
            <>
              <button className="btn px-2" title="สถานที่ก่อนหน้า" disabled={siteIdx <= 0} onClick={() => set({ site: proj.sites[siteIdx - 1].id })}>‹</button>
              <button className="btn px-2" title="สถานที่ถัดไป" disabled={siteIdx >= proj.sites.length - 1} onClick={() => set({ site: proj.sites[siteIdx + 1].id })}>›</button>
            </>
          )}
        </div>
      )}
      {showPeriod && period && (
        <div className="flex items-end gap-1">
          <button className="btn px-2" onClick={() => step(-1)} title="เดือนก่อน">‹</button>
          <div>
            <label className="lbl">งวดเดือน</label>
            <div className="flex gap-1">
              <select className="inp min-w-24" value={m} onChange={(e) => set({ period: `${y}-${String(e.target.value).padStart(2, "0")}` })}>
                {TH.map((t, i) => (
                  <option key={i} value={i + 1}>{t}</option>
                ))}
              </select>
              <select className="inp min-w-28" value={y} onChange={(e) => set({ period: `${e.target.value}-${String(m).padStart(2, "0")}` })}>
                {years.map((yy) => (
                  <option key={yy} value={yy}>{yy + 543}</option>
                ))}
              </select>
            </div>
          </div>
          <button className="btn px-2" onClick={() => step(1)} title="เดือนถัดไป">›</button>
        </div>
      )}
    </div>
  );
}
