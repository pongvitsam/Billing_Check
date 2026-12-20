"use client";

import { useState } from "react";
import { countChecks, showValue, type CheckItem, type CheckStatus } from "@/lib/ocr/verifyBill";
import { Help } from "@/components/Help";

const STATUS: Record<CheckStatus, { label: string; cls: string }> = {
  ok: { label: "ตรง", cls: "bg-green-100 text-green-800" },
  mismatch: { label: "ไม่ตรง", cls: "bg-red-100 text-red-700" },
  uncertain: { label: "ไม่มั่นใจ", cls: "bg-amber-100 text-amber-800" },
  unreadable: { label: "อ่านไม่ได้", cls: "bg-gray-100 text-gray-600" },
};

/** ผลตรวจเอกสารบริษัททุกส่วน เทียบกับที่โปรแกรมคำนวณ (คำนวณใหม่ทันทีเมื่อแก้เลขในฟอร์ม) */
export function BillCheckPanel({ items, onClose }: { items: CheckItem[]; onClose: () => void }) {
  const n = countChecks(items);
  const [onlyIssues, setOnlyIssues] = useState(true);
  const shown = onlyIssues ? items.filter((i) => i.status !== "ok" || i.anomaly) : items;
  const groups = [...new Set(shown.map((i) => i.group))];

  const verdict =
    n.mismatch > 0
      ? { cls: "border-red-300 bg-red-50 text-red-800", text: `เอกสารไม่ตรงกับที่โปรแกรมคำนวณ ${n.mismatch} รายการ — เอกสารน่าจะผิด: ตรวจ/แก้ไฟล์ แล้ววางภาพใหม่` }
      : n.uncertain + n.unreadable > 0
        ? { cls: "border-amber-300 bg-amber-50 text-amber-900", text: `ยังไม่พบจุดที่ไม่ตรง แต่มี ${n.uncertain + n.unreadable} รายการที่ต้องดูกับภาพ (อ่านไม่ชัด) — แก้เลขล่าสุดที่ขึ้นสีเหลืองให้ถูก ผลตรวจจะคำนวณใหม่ทันที` }
        : { cls: "border-green-300 bg-green-50 text-green-800", text: "เอกสารตรงกับที่โปรแกรมคำนวณทุกส่วน ✓" };

  return (
    <section className="no-print card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">ผลตรวจเอกสารบริษัท เทียบกับที่โปรแกรมคำนวณ<Help k="billCheck" /></h2>
        {(Object.keys(STATUS) as CheckStatus[]).map((s) => (
          <span key={s} className={`badge ${STATUS[s].cls}`}>{STATUS[s].label} {n[s]}</span>
        ))}
        {n.anomaly > 0 && <span className="badge bg-orange-100 text-orange-800">ผิดปกติ {n.anomaly}</span>}
        <label className="ml-auto flex items-center gap-1 text-sm">
          <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} />
          แสดงเฉพาะรายการที่ต้องดู
        </label>
        <button type="button" className="btn" onClick={onClose}>ปิดผลตรวจ</button>
      </div>
      <div className={`rounded-md border p-3 text-sm font-medium ${verdict.cls}`}>{verdict.text}</div>
      <p className="text-xs text-muted">
        โปรแกรมใช้ <b>เลขล่าสุด</b> จากเอกสาร (PDF/ภาพ) + <b>เลขครั้งก่อนในระบบ</b> แล้วคำนวณหน่วย ค่าจัดการ และส่วนแบ่งเอง จากนั้นเทียบกับตัวเลขในเอกสารทุกช่อง ·
        <b> ไม่ตรง</b> = ตัวเลขในเอกสารอ่านได้ชัดแต่ไม่เท่ากับที่คำนวณ · <b>ไม่มั่นใจ</b> = ต่างกันแบบที่อาจเป็นการอ่านภาพพลาด ให้ดูภาพ · <b>ผิดปกติ</b> = หน่วยต่างจากงวดก่อนเกิน ±50%
      </p>

      {shown.length === 0 ? (
        <div className="text-sm text-ok">ไม่มีรายการที่ต้องดู</div>
      ) : (
        <div className="max-h-[480px] overflow-auto">
          <table className="tbl text-xs">
            <thead>
              <tr><th>รายการ</th><th className="num">ในเอกสาร</th><th className="num">โปรแกรมคำนวณ / ในระบบ</th><th>ผล</th><th>รายละเอียด</th></tr>
            </thead>
            <tbody>
              {groups.map((g) => [
                <tr key={`g-${g}`}><td colSpan={5} className="bg-gray-50 font-semibold">{g}</td></tr>,
                ...shown
                  .filter((i) => i.group === g)
                  .map((i) => (
                    <tr key={i.id} className={i.status === "mismatch" ? "bg-red-50/60" : undefined}>
                      <td>{i.label}</td>
                      <td className="num">{showValue(i.doc, i.dp)}</td>
                      <td className="num font-semibold">{showValue(i.prog, i.dp)}</td>
                      <td className="whitespace-nowrap">
                        <span className={`badge ${STATUS[i.status].cls}`}>{STATUS[i.status].label}</span>
                        {i.anomaly && <span className="badge ml-1 bg-orange-100 text-orange-800">ผิดปกติ</span>}
                      </td>
                      <td className="max-w-md">{[i.note, i.anomaly].filter(Boolean).join(" · ")}</td>
                    </tr>
                  )),
              ])}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
