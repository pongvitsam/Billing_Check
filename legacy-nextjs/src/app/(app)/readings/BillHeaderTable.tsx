"use client";

import { useState, useTransition } from "react";
import { HEADER_FIELDS, readDateText, type HeaderKey, type HeaderOverrides, type HeaderValues } from "@/lib/billHeader";
import { saveHeaderField } from "./actions";
import { Help } from "@/components/Help";
import type { HelpKey } from "@/lib/helpText";

const HEADER_HELP: Partial<Record<HeaderKey, HelpKey>> = {
  contractLife: "contractLife",
  feeMonth: "feeMonth",
  periodNo: "periodNo",
  readDate: "readDate",
  shareRatio: "shareRatio",
};

/**
 * หัวตาราง "สรุปค่าจัดการพลังงาน" รูปแบบตายตัวตามเอกสารบริษัท — ค่าอัตโนมัติทุกเดือน
 * แก้รายช่องได้เฉพาะงวดนี้ (งวดถัดไประบบรันค่าอัตโนมัติต่อเอง)
 */
export function BillHeaderTable({
  siteId,
  period,
  auto,
  overrides,
  readDate,
  locked,
  shortName,
}: {
  /** ชื่อย่อโครงการ — หน้านี้แสดงชื่อย่อเพื่อประหยัดพื้นที่ (ใบสรุปใช้ชื่อเต็ม) */
  shortName?: string;
  siteId: string;
  period: string;
  auto: HeaderValues;
  overrides: HeaderOverrides;
  /** วันที่อ่านหน่วยในฟอร์ม (YYYY-MM-DD) — ช่องนี้ตามฟอร์มทันที */
  readDate: string;
  locked: boolean;
}) {
  const [editing, setEditing] = useState<HeaderKey | null>(null);
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const autoOf = (k: HeaderKey) => (k === "readDate" ? readDateText(readDate ? new Date(readDate + "T00:00:00Z") : null) : auto[k]);
  const valueOf = (k: HeaderKey) => overrides[k] ?? autoOf(k);
  const save = (k: HeaderKey, v: string | null) =>
    start(async () => {
      const r = await saveHeaderField(siteId, period, k, v);
      setMsg(r.ok ? { ok: true, text: r.message ?? "บันทึกแล้ว" } : { ok: false, text: r.errors?.join(" · ") ?? "บันทึกไม่ได้" });
      if (r.ok) setEditing(null);
    });

  return (
    <section className="card overflow-x-auto p-4">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h2 className="font-semibold">สรุปค่าจัดการพลังงาน — หัวตาราง (ใช้ตรวจกับไฟล์บริษัท)<Help k="headerAuto" /></h2>
        <span className="text-xs text-muted">ค่าอัตโนมัติทุกเดือน · แก้รายช่องได้เฉพาะงวดนี้ งวดถัดไปกลับเป็นอัตโนมัติ</span>
        {Object.keys(overrides).length > 0 && <span className="badge bg-amber-100 text-amber-800">แก้เฉพาะงวดนี้ {Object.keys(overrides).length} ช่อง</span>}
      </div>
      <table className="tbl text-sm">
        <tbody>
          {HEADER_FIELDS.map((f) => {
            const ov = overrides[f.key] !== undefined;
            return (
              <tr key={f.key} className={ov ? "bg-amber-50" : undefined}>
                <td className="w-60 whitespace-nowrap">
                  {f.label}
                  {HEADER_HELP[f.key] && <Help k={HEADER_HELP[f.key]} />}
                </td>
                <td>
                  {editing === f.key ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="inp min-w-64 flex-1"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          // อยู่ในฟอร์มกรอกเลข: กด Enter ต้องไม่ส่งฟอร์มหลัก
                          if (e.key === "Enter") {
                            e.preventDefault();
                            save(f.key, draft);
                          } else if (e.key === "Escape") setEditing(null);
                        }}
                        autoFocus
                      />
                      <button type="button" className="btn btn-primary" disabled={pending} onClick={() => save(f.key, draft)}>{pending ? "กำลังบันทึก..." : "บันทึกเฉพาะงวดนี้"}</button>
                      <button type="button" className="btn" disabled={pending} onClick={() => setEditing(null)}>ยกเลิก</button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {f.key === "projectName" && shortName && !ov ? (
                        <details className="text-sm">
                          <summary className="cursor-pointer">
                            {shortName} <span className="text-xs text-muted">(ใบสรุปใช้ชื่อเต็ม — กดดู)</span>
                          </summary>
                          <div className="mt-1 text-muted">{valueOf(f.key)}</div>
                        </details>
                      ) : (
                        <span className={ov ? "font-semibold text-amber-900" : undefined}>{valueOf(f.key)}</span>
                      )}
                      {ov && (
                        <span className="text-xs text-muted">
                          (แก้เฉพาะงวดนี้ · ค่าอัตโนมัติ: {autoOf(f.key)})
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className="w-40 whitespace-nowrap text-right">
                  {!locked && editing !== f.key && f.key !== "readDate" && (
                    <>
                      <button type="button" className="text-xs text-brand hover:underline" onClick={() => { setDraft(valueOf(f.key)); setEditing(f.key); setMsg(null); }}>แก้ไข</button>
                      {ov && (
                        <button type="button" className="ml-2 text-xs text-bad hover:underline" disabled={pending} onClick={() => save(f.key, null)}>กลับเป็นอัตโนมัติ</button>
                      )}
                    </>
                  )}
                  {f.key === "readDate" && <span className="text-xs text-muted">แก้ที่ช่อง “วันที่อ่านหน่วย”</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {msg && <div className={`mt-2 text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</div>}
    </section>
  );
}
