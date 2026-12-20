import type { Site } from "@/generated/prisma/client";
import { Field } from "./ActionForm";
import { inputDate } from "@/lib/format";
import { ThaiDateInput } from "@/components/ThaiDateInput";

/** ช่องข้อมูลสถานที่ — ใช้ในหน้าสถานที่, เพิ่มสถานที่ และสร้างโครงการสถานที่เดียว */
export function SiteInputs({ site, nameRequired = true, namePlaceholder }: { site?: Site | null; nameRequired?: boolean; namePlaceholder?: string }) {
  return (
    <div className="grid gap-3 md:grid-cols-4">
      <Field label={`ชื่อสถานที่${nameRequired ? " *" : ""}`} className="md:col-span-3">
        <input name="siteName" className="inp" defaultValue={site?.name} required={nameRequired} placeholder={namePlaceholder} />
      </Field>
      <Field label="รหัสสถานที่"><input name="siteCode" className="inp" defaultValue={site?.code} /></Field>
      <Field label="วันที่เริ่มให้บริการ (เริ่มตัดบิล) *"><ThaiDateInput name="serviceStart" defaultValue={inputDate(site?.serviceStart)} required /></Field>
      <Field label="เดือนของงวดที่ 1 (YYYY-MM, ว่าง = คำนวณให้)"><input name="firstPeriod" className="inp" defaultValue={site?.firstPeriod} placeholder="เช่น 2026-01" /></Field>
      <Field label="วันที่อ่านหน่วยตามปกติ (ว่าง = วันเดียวกับวันเริ่ม)"><input name="readDay" type="number" min={1} max={31} className="inp" defaultValue={site?.readDay ?? ""} /></Field>
      <Field label="ประเภทอัตรา"><input name="tariffType" className="inp" defaultValue={site?.tariffType ?? "3.2.2"} /></Field>
      <Field label="เขต กฟภ."><input name="peaRegion" className="inp" defaultValue={site?.peaRegion} placeholder="เช่น กฟน.1" /></Field>
      <Field label="ขนาดติดตั้งตามสัญญา kWp"><input name="kwp" className="inp num" defaultValue={site?.kwp?.toString() ?? ""} /></Field>
      <Field label="ขนาดติดตั้งจริง kWp"><input name="kwpActual" className="inp num" defaultValue={site?.kwpActual?.toString() ?? ""} /></Field>
      <Field label="ลำดับแสดง"><input name="sortOrder" type="number" className="inp" defaultValue={site?.sortOrder ?? 100} /></Field>
      <Field label="หมายเหตุ"><input name="siteNotes" className="inp" defaultValue={site?.notes} /></Field>
      {site && (
        <label className="flex items-center gap-2 text-sm">
          <input type="hidden" name="active" value="0" />
          <input type="checkbox" name="active" value="1" defaultChecked={site.active} /> ใช้งาน
        </label>
      )}
    </div>
  );
}
