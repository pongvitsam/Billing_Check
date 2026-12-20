import { requireAdmin } from "@/lib/auth";
import { getPeakSunHours, getThresholds } from "@/lib/service";
import { ActionForm, Field } from "@/components/ActionForm";
import { saveLetterhead, saveSettings, saveSunHours } from "../users/actions";
import { getLetterhead } from "@/lib/letterhead";

export default async function SettingsPage() {
  await requireAdmin();
  const t = await getThresholds();
  const sunHours = await getPeakSunHours();
  const lh = await getLetterhead();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">ตั้งค่า</h1>
      <section className="card max-w-xl p-4">
        <h2 className="mb-2 font-semibold">เกณฑ์เตือนค่าผิดปกติ</h2>
        <p className="mb-3 text-sm text-muted">เทียบหน่วยรวมกับประมาณการของเดือนนั้น (ถ้าไม่มีประมาณการ เทียบค่าเฉลี่ยย้อนหลัง 6 เดือน) — เกินเกณฑ์ต้องกดยืนยันก่อนนับเข้ายอดรวม</p>
        <ActionForm action={saveSettings} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="ต่ำกว่า (% ของประมาณการ)"><input name="anomaly_low_pct" className="inp" defaultValue={t.lowPct.toString()} /></Field>
            <Field label="สูงกว่า (% ของประมาณการ)"><input name="anomaly_high_pct" className="inp" defaultValue={t.highPct.toString()} /></Field>
          </div>
        </ActionForm>
      </section>
      <section className="card max-w-xl p-4">
        <h2 className="mb-2 font-semibold">เกณฑ์เตือนผลิตได้ต่ำกว่าปกติ</h2>
        <p className="mb-3 text-sm text-muted">ค่าปกติ = kWp ติดตั้ง × ชั่วโมงแดดต่อวัน × จำนวนวันของรอบอ่านหน่วย — ถ้าหน่วยที่ผลิตได้ต่ำกว่านี้ หน้ากรอกเลขมิเตอร์จะเตือนให้ติดตามหาสาเหตุ (ใช้ kWp ติดตั้งจริง ถ้าไม่ได้กรอกใช้ kWp ตามสัญญา)</p>
        <ActionForm action={saveSunHours} className="space-y-3">
          <Field label="ชั่วโมงแดดต่อวัน (ชม.)"><input name="peak_sun_hours" className="inp" inputMode="decimal" defaultValue={String(sunHours)} /></Field>
        </ActionForm>
      </section>
      <section className="card max-w-xl p-4">
        <h2 className="mb-2 font-semibold">หัวกระดาษใบสรุป</h2>
        <p className="mb-3 text-sm text-muted">หน้า 1 (หนังสือยืนยัน) แสดงโลโก้และข้อมูลบริษัท · หน้า 2 (สรุปผู้รับบริการ) แสดงโลโก้ กฟภ. — ไฟล์ PNG / JPG / WEBP ไม่เกิน 400 KB</p>
        <ActionForm action={saveLetterhead} className="space-y-3">
          <Field label="ข้อมูลบริษัท (แสดงใต้โลโก้ บรรทัดละรายการ เช่น ชื่อ ที่อยู่ เลขผู้เสียภาษี โทร)">
            <textarea name="companyInfo" className="inp" rows={4} defaultValue={lh.info} />
          </Field>
          <LogoField name="logoCompany" label="โลโก้บริษัท (หน้า 1)" current={lh.companyLogo} />
          <LogoField name="logoPea" label="โลโก้ กฟภ. (หน้า 2)" current={lh.peaLogo} />
        </ActionForm>
      </section>
    </div>
  );
}

function LogoField({ name, label, current }: { name: string; label: string; current: string | null }) {
  return (
    <div>
      <label className="lbl">{label}</label>
      <div className="flex flex-wrap items-center gap-3">
        {current ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL จากฐานข้อมูล
          <img src={current} alt={label} className="h-14 max-w-40 rounded border border-line object-contain p-1" />
        ) : (
          <span className="text-sm text-muted">ยังไม่มีไฟล์</span>
        )}
        <input type="file" name={name} accept="image/png,image/jpeg,image/webp" className="text-sm" />
        {current && <label className="flex items-center gap-1 text-sm"><input type="checkbox" name={`${name}_remove`} value="1" /> ลบโลโก้</label>}
      </div>
    </div>
  );
}
