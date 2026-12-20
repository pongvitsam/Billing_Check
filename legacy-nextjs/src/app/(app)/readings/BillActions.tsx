"use client";

import { useState, useTransition } from "react";
import { cancelBill, restoreBill, setVerified, type SaveResult } from "./actions";

/**
 * ปุ่ม "แก้ไข/ยกเลิกบิล" ของงวด
 * - แก้ไข: แก้ตัวเลขในฟอร์มแล้วบันทึกทับ (งวดที่ตรวจแล้วต้องให้ผู้ดูแลปลดล็อกก่อน)
 * - ยกเลิกบิล: ลบเลขอ่าน + ข้อมูลงวดนี้ (ต้องระบุเหตุผล, เก็บสำเนาใน audit log)
 * - กู้คืนบิลที่ยกเลิก: ย้อนกลับเป็นข้อมูลเดิมก่อนยกเลิก
 */
export function BillActions({
  siteId,
  period,
  isAdmin,
  verified,
  hasData,
  cancelled,
}: {
  siteId: string;
  period: string;
  isAdmin: boolean;
  verified: boolean;
  hasData: boolean;
  cancelled: { auditId: string; at: string; by: string; detail: string } | null;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<SaveResult>();
  const [pending, start] = useTransition();

  if (!hasData) {
    if (!cancelled) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-violet-300 bg-violet-50 px-3 py-2 text-sm">
        <span>
          งวดนี้ถูกยกเลิกบิลเมื่อ {new Date(cancelled.at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })} โดย {cancelled.by}
          <span className="block text-xs text-muted">{cancelled.detail}</span>
        </span>
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={() => {
            if (window.confirm("กู้คืนบิลงวดนี้กลับเป็นข้อมูลเดิมก่อนยกเลิก?")) start(async () => setResult(await restoreBill(cancelled.auditId)));
          }}
        >
          ↩ กู้คืนบิลที่ยกเลิก
        </button>
        <Msg r={result} />
      </div>
    );
  }

  return (
    <div className="relative">
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)}>แก้ไข/ยกเลิกบิล</button>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-[26rem] space-y-3 rounded-lg border border-line bg-white p-4 text-sm shadow-lg">
          <div className="font-semibold">แก้ไข/ยกเลิกบิล งวด {period}</div>
          <div className="space-y-1">
            <div className="font-medium">แก้ไข</div>
            <p className="text-xs text-muted">แก้ตัวเลข/วันที่/ยอดบริษัทในฟอร์มด้านบน แล้วกด “บันทึก” ทับได้เลย — ค่าเดิมเก็บไว้ในประวัติการแก้ไข</p>
            {verified &&
              (isAdmin ? (
                <button type="button" className="btn text-xs" disabled={pending} onClick={() => start(async () => setResult(await setVerified(siteId, period, false)))}>
                  ปลดล็อกเพื่อแก้ไข
                </button>
              ) : (
                <p className="text-xs text-bad">งวดนี้ตรวจแล้ว (ล็อก) — ให้แอดมินหรือผู้ใช้แผนกเดียวกับโครงการปลดล็อกก่อน</p>
              ))}
          </div>
          <div className="space-y-1 border-t border-line pt-3">
            <div className="font-medium text-bad">ยกเลิกบิลงวดนี้</div>
            <p className="text-xs text-muted">ลบเลขอ่านทุกมิเตอร์และข้อมูลงวดนี้ (ยกเลิกได้เฉพาะงวดล่าสุด) — กู้คืนได้ภายหลังด้วยปุ่ม “กู้คืนบิลที่ยกเลิก”</p>
            <input className="inp" placeholder="เหตุผลที่ยกเลิก (บังคับ) เช่น กรอกผิดสถานที่" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button
              type="button"
              className="btn btn-danger"
              disabled={pending || !reason.trim() || (verified && !isAdmin)}
              onClick={() => {
                if (window.confirm(`ยืนยันยกเลิกบิลงวด ${period}?\nเหตุผล: ${reason}`)) start(async () => setResult(await cancelBill(siteId, period, reason)));
              }}
            >
              {pending ? "กำลังดำเนินการ..." : "ยกเลิกบิล"}
            </button>
          </div>
          <Msg r={result} />
          <div className="text-right">
            <button type="button" className="text-xs text-muted hover:underline" onClick={() => setOpen(false)}>ปิด</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Msg({ r }: { r?: SaveResult }) {
  if (!r) return null;
  return (
    <div className={`text-sm ${r.ok ? "text-ok" : "text-bad"}`}>
      {r.message}
      {r.errors?.map((e, i) => <div key={i}>• {e}</div>)}
    </div>
  );
}
