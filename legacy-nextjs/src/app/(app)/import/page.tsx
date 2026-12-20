import { pickerProjects } from "@/lib/queries";
import { currentPeriod } from "@/lib/service";
import { ImportClient } from "./ImportClient";

export default async function ImportPage() {
  const projects = await pickerProjects();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">นำเข้า / ส่งออก Excel</h1>
      <section className="card p-4">
        <h2 className="mb-2 font-semibold">1) ดาวน์โหลดแม่แบบ</h2>
        <p className="mb-2 text-sm text-muted">แม่แบบจะเติมเลขมิเตอร์ของโครงการไว้ให้ กรอกเลขอ่านสะสม Rate A/B/C ของแต่ละงวด (หลายงวดในไฟล์เดียวได้ — เหมาะกับนำเข้าข้อมูลย้อนหลังปี 2568–2569)</p>
        <form action="/api/export/template" method="get" className="flex flex-wrap items-end gap-2">
          <div>
            <label className="lbl">โครงการ</label>
            <select name="project" className="inp">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl">งวด (YYYY-MM)</label>
            <input name="period" className="inp" defaultValue={currentPeriod()} />
          </div>
          <button className="btn">ดาวน์โหลดแม่แบบ .xlsx</button>
        </form>
      </section>
      <ImportClient />
      <section className="card p-4 text-sm">
        <h2 className="mb-2 font-semibold">ส่งออก</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>ใบสรุปรายเดือนต่อสถานที่ — เมนู “ใบสรุปรายเดือน” → ส่งออก Excel / พิมพ์ PDF</li>
          <li>สรุปรายโครงการ (ทุกสถานที่) — เมนู “สรุปรายโครงการ” → ส่งออก Excel</li>
          <li>ตารางประมาณการ 240/300 งวด — เมนู “ประมาณการ 20/25 ปี” → ส่งออก Excel</li>
        </ul>
      </section>
    </div>
  );
}
