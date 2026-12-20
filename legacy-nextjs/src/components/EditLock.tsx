"use client";

import { useState, type ReactNode } from "react";

/**
 * กันกดแก้ข้อมูลที่กรอกไว้แล้วโดยไม่ตั้งใจ: แสดงข้อมูลแบบอ่านอย่างเดียว (view)
 * ต้องกดรูปดินสอก่อนจึงจะเห็นฟอร์มแก้ไข (edit) · กด ✕ เพื่อยกเลิก
 */
export function EditLock({ view, edit, label = "แก้ไข" }: { view: ReactNode; edit: ReactNode; label?: string }) {
  const [editing, setEditing] = useState(false);
  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button type="button" className={`btn px-2 ${editing ? "btn-danger" : ""}`} title={editing ? "ยกเลิกการแก้ไข" : label} onClick={() => setEditing((v) => !v)}>
          {editing ? "✕ ยกเลิก" : `✏️ ${label}`}
        </button>
      </div>
      {editing ? edit : view}
    </div>
  );
}
