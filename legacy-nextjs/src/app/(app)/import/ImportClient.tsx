"use client";

import { useActionState, useState, useTransition } from "react";
import { commitImport, previewImport, type PreviewState } from "./actions";
import { kwh } from "@/lib/format";

export function ImportClient() {
  const [state, action, pending] = useActionState<PreviewState, FormData>(previewImport, undefined);
  const [result, setResult] = useState<PreviewState>();
  const [overwrite, setOverwrite] = useState(false);
  const [saving, start] = useTransition();
  const view = result ?? state;
  const rows = view?.rows ?? [];
  const count = (s: string) => rows.filter((r) => r.status === s).length;

  return (
    <section className="card p-4">
      <h2 className="mb-2 font-semibold">2) อัปโหลดและตรวจก่อนบันทึก</h2>
      <form action={(f) => { setResult(undefined); action(f); }} className="flex flex-wrap items-center gap-2">
        <input type="file" name="file" accept=".xlsx" className="text-sm" required />
        <button className="btn btn-primary" disabled={pending}>{pending ? "กำลังตรวจ..." : "ตรวจไฟล์"}</button>
      </form>
      {view?.errors?.map((e, i) => <div key={i} className="mt-2 text-sm text-bad">• {e}</div>)}
      {view?.message && <div className="mt-2 text-sm text-ok">{view.message}</div>}

      {rows.length > 0 && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>{view?.fileName}: {rows.length} แถว</span>
            <span className="badge bg-green-100 text-green-800">ผ่าน {count("ok")}</span>
            <span className="badge bg-amber-100 text-amber-800">เขียนทับ {count("warn")}</span>
            <span className="badge bg-red-100 text-red-700">ผิดพลาด (ข้าม) {count("error")}</span>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> อนุญาตให้เขียนทับค่าเดิม
            </label>
            <button
              className="btn btn-primary"
              disabled={saving || count("ok") + (overwrite ? count("warn") : 0) === 0}
              onClick={() =>
                start(async () => {
                  const input = rows.map(({ line, meterNo, period, readDate, on, off, hol, docNo, companyKwh, companyAmount }) => ({ line, meterNo, period, readDate, on, off, hol, docNo, companyKwh, companyAmount }));
                  setResult(await commitImport(JSON.stringify(input), overwrite, view?.fileName ?? "upload.xlsx"));
                })
              }
            >
              {saving ? "กำลังบันทึก..." : `บันทึก ${count("ok") + (overwrite ? count("warn") : 0)} แถว`}
            </button>
          </div>
          <div className="max-h-[560px] overflow-auto">
            <table className="tbl">
              <thead>
                <tr><th>แถว</th><th>มิเตอร์</th><th>สถานที่</th><th>งวด</th><th>วันที่อ่าน</th><th>A</th><th>B</th><th>C</th><th>ครั้งก่อน (รวม)</th><th>หน่วย</th><th>ผลตรวจ</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.status === "error" ? "bg-red-50" : r.status === "warn" ? "bg-amber-50" : ""}>
                    <td className="text-center">{r.line}</td>
                    <td>{r.meterNo}</td>
                    <td className="text-xs">{r.site}</td>
                    <td>{r.period}</td>
                    <td>{r.readDate ?? ""}</td>
                    <td className="num">{r.on}</td>
                    <td className="num">{r.off}</td>
                    <td className="num">{r.hol}</td>
                    <td className="num">{kwh(r.previous, "")}</td>
                    <td className="num">{kwh(r.kwh, "")}</td>
                    <td className="text-xs">{r.status === "ok" ? "✓" : r.messages.join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
