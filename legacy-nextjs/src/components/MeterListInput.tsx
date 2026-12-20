"use client";

import { useState } from "react";

/** เพิ่มเครื่องวัดทีละเครื่อง: หมายเลขเครื่องวัด + ชื่อ (เช่น อาคารปลอดประสพ) — ส่งเป็น meterNo[] / meterName[] */
export function MeterListInput() {
  const [rows, setRows] = useState([{ id: 1, no: "", name: "" }]);
  const [next, setNext] = useState(2);
  const upd = (id: number, k: "no" | "name", v: string) => setRows((r) => r.map((x) => (x.id === id ? { ...x, [k]: v } : x)));
  return (
    <div className="space-y-2">
      <table className="tbl max-w-3xl">
        <thead>
          <tr>
            <th className="w-12">#</th>
            <th>หมายเลขเครื่องวัด *</th>
            <th>ชื่อ (อาคาร/จุดติดตั้ง)</th>
            <th className="w-16"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td className="text-center">{i + 1}</td>
              <td><input name="meterNo" className="inp font-mono" value={r.no} onChange={(e) => upd(r.id, "no", e.target.value)} placeholder="เช่น 213140424 หรือ WP079291" required={i === 0} /></td>
              <td><input name="meterName" className="inp" value={r.name} onChange={(e) => upd(r.id, "name", e.target.value)} placeholder="เช่น อาคารปลอดประสพ" /></td>
              <td className="text-center">
                {rows.length > 1 && (
                  <button type="button" className="text-bad hover:underline" onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))} title="ลบแถวนี้">ลบ</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="btn"
        onClick={() => {
          setRows((r) => [...r, { id: next, no: "", name: "" }]);
          setNext((n) => n + 1);
        }}
      >
        + เพิ่มเครื่องวัด
      </button>
      <span className="ml-2 text-xs text-muted">มีทั้งหมด {rows.length} เครื่อง · มิเตอร์ใหม่เริ่มนับจาก 0</span>
    </div>
  );
}
