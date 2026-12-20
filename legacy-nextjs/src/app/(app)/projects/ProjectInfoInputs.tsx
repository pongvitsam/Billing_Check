"use client";

import { DepartmentInput } from "@/components/DepartmentInput";
import { useState } from "react";
import type { Project } from "@/generated/prisma/client";
import { Field } from "@/components/ActionForm";
import { REPORT_PAGES } from "@/lib/reportPages";

export type ProjectType = "nationwide" | "single";

/** ช่องข้อมูลโครงการ — nationwide ระบุ phase ได้, single (สถานที่เดียว) ไม่ต้องมี phase */
export function ProjectInfoInputs({
  p,
  type: typeProp,
  onTypeChange,
  lifeYears: lifeProp,
  onLifeYearsChange,
  basis: basisProp,
  onBasisChange,
  hideType = false,
  departmentLocked = false,
  departments = [],
  lockedDepartment,
}: {
  departments?: string[];
  /** ผู้ใช้ทั่วไปสร้างโครงการ: ใช้แผนกของตัวเองเสมอ */
  lockedDepartment?: string;
  /** ผู้ใช้ทั่วไปเปลี่ยนแผนกเจ้าของโครงการไม่ได้ */
  departmentLocked?: boolean;
  /** ซ่อนตัวเลือกประเภท (ฟอร์มสร้างโครงการมีตัวเลือกของตัวเอง) */
  hideType?: boolean;
  p?: Pick<Project, "name" | "fullName" | "contractNo" | "customerContractNo" | "lifeYears" | "company" | "customer" | "inspector" | "department" | "peaNexusPhase" | "notes" | "active" | "projectType" | "forecastBasis" | "companyShareMethod" | "hiddenReportPages" | "meterLayout" | "statsBaht"> | null;
  type?: ProjectType;
  onTypeChange?: (t: ProjectType) => void;
  lifeYears?: number;
  onLifeYearsChange?: (n: number) => void;
  basis?: "fee" | "savings";
  onBasisChange?: (b: "fee" | "savings") => void;
}) {
  const [basisLocal, setBasisLocal] = useState<"fee" | "savings">(p?.forecastBasis === "savings" ? "savings" : "fee");
  const basis = basisProp ?? basisLocal;
  const setBasis = (b: "fee" | "savings") => (onBasisChange ? onBasisChange(b) : setBasisLocal(b));
  const [typeLocal, setTypeLocal] = useState<ProjectType>((p?.projectType as ProjectType) ?? "nationwide");
  const type = typeProp ?? typeLocal;
  const setType = (t: ProjectType) => (onTypeChange ? onTypeChange(t) : setTypeLocal(t));
  return (
    <div className="space-y-3">
      {hideType ? <input type="hidden" name="projectType" value={type} /> : <div className="flex flex-wrap gap-4 text-sm">
        <span className="lbl self-center">ประเภทโครงการ *</span>
        <label className="flex items-center gap-1">
          <input type="radio" name="projectType" value="nationwide" checked={type === "nationwide"} onChange={() => setType("nationwide")} />
          Nationwide — หลายสถานที่ แบ่งเป็นระยะ/phase (เช่น กปภ.)
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" name="projectType" value="single" checked={type === "single"} onChange={() => setType("single")} />
          โครงการสถานที่เดียว (เช่น สถานีบริการน้ำมัน, โรงพยาบาล, มหาวิทยาลัย)
        </label>
      </div>}
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="ชื่อโครงการ (ชื่อย่อ แสดงในโปรแกรม) *" className="md:col-span-4"><input name="name" className="inp" defaultValue={p?.name} required placeholder="เช่น กรมประมง เขตจตุจักร หรือ กปภ. ระยะที่ 3" /></Field>
        <Field label="ชื่อโครงการเต็ม (แสดงในใบสรุป) — ว่าง = ใช้ชื่อย่อ" className="md:col-span-4"><input name="fullName" className="inp" defaultValue={p?.fullName} placeholder="โครงการจัดการพลังงานไฟฟ้าจากระบบผลิตไฟฟ้าพลังงานแสงอาทิตย์ที่ติดตั้งบนหลังคา (Solar Rooftop) ..." /></Field>
        <Field label="บริษัทผู้ให้บริการ *" className="md:col-span-2"><input name="company" className="inp" defaultValue={p?.company} required /></Field>
        <Field label="ผู้รับบริการ"><input name="customer" className="inp" defaultValue={p?.customer} /></Field>
        <Field label="ผู้ตรวจ (ชื่อผู้ตรวจโครงการนี้)"><input name="inspector" className="inp" defaultValue={p?.inspector} /></Field>
        <Field label="แผนกเจ้าของโครงการ (ผู้ใช้แผนกเดียวกันแก้ไขได้)"><DepartmentInput departments={departments} defaultValue={p?.department ?? lockedDepartment} readOnly={departmentLocked} placeholder="พิมพ์ หรือเลือกจากรายการ" /></Field>
        {type === "nationwide" ? (
          <Field label="ระยะ / phase (อ้างอิง PEA NEXUS)"><input name="peaNexusPhase" className="inp" defaultValue={p?.peaNexusPhase} placeholder="เช่น กปภ. เฟส2" /></Field>
        ) : (
          <div />
        )}
        <Field label="เลขที่สัญญา (บริษัท–กฟภ.)"><input name="contractNo" className="inp" defaultValue={p?.contractNo} /></Field>
        <Field label="เลขที่สัญญา (กฟภ.–ผู้รับบริการ)"><input name="customerContractNo" className="inp" defaultValue={p?.customerContractNo} /></Field>
        <Field label="อายุสัญญา *">
          <select
            name="lifeYears"
            className="inp"
            {...(onLifeYearsChange ? { value: lifeProp, onChange: (e) => onLifeYearsChange(Number(e.target.value)) } : { defaultValue: p?.lifeYears ?? 20 })}
          >
            <option value={20}>20 ปี (240 งวด)</option>
            <option value={25}>25 ปี (300 งวด)</option>
          </select>
        </Field>
        <div className="md:col-span-2">
          <span className="lbl">บาทประมาณการรายเดือนมาจากคอลัมน์ไหนของตารางข้อเสนอ *</span>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="forecastBasis" value="fee" checked={basis === "fee"} onChange={() => setBasis("fee")} /> ค่าจัดการพลังงาน/ปี ÷ 12 (แบบ TC)
          </label>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="forecastBasis" value="savings" checked={basis === "savings"} onChange={() => setBasis("savings")} /> ค่าผลประหยัด/ปี ÷ 12 (เช่น SPP)
          </label>
        </div>
        <div className="md:col-span-2">
          <span className="lbl">วิธีคิดส่วนแบ่ง</span>
          <div className="text-sm">ส่วน กฟภ. = ROUND(ค่าจัดการ × % กฟภ., 2) ก่อน แล้ว <b>ส่วนบริษัท = ค่าจัดการ − ส่วน กฟภ.</b></div>
        </div>
        <div className="md:col-span-3 rounded-md border border-gray-200 p-3">
          <input type="hidden" name="reportSettings" value="1" />
          <span className="lbl">หน้าใบสรุปรายเดือนที่แสดง (ติ๊กออก = ปิดหน้านั้น ให้ตรงกับไฟล์ที่บริษัทส่ง)</span>
          <div className="grid gap-1 sm:grid-cols-2">
            {REPORT_PAGES.map((pg) => (
              <label key={pg.n} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="showPage" value={pg.n} defaultChecked={!(p?.hiddenReportPages ?? []).includes(pg.n)} />
                หน้า {pg.n} — {pg.label}
              </label>
            ))}
          </div>
          <span className="lbl mt-3">กรณีหลายเครื่องวัด (ตารางภาพรวมหน้า 1–3)</span>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="meterLayout" value="per_meter" defaultChecked={p?.meterLayout !== "combined"} /> แยกรายเครื่องวัด (หมายเลข + ชื่อ ทีละเครื่อง)
          </label>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="meterLayout" value="combined" defaultChecked={p?.meterLayout === "combined"} /> รวมทุกเครื่องเป็นตารางเดียว
          </label>
          <span className="lbl mt-3">คอลัมน์ &quot;บาท&quot; ในสถิติการจัดการพลังงานรายเดือน (ให้ตรงกับไฟล์บริษัท)</span>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="statsBaht" value="rate" defaultChecked={p?.statsBaht !== "amount"} /> อัตราหลังหักส่วนลด (บาท/หน่วย) — แบบ SPP
          </label>
          <label className="flex items-center gap-1 text-sm">
            <input type="radio" name="statsBaht" value="amount" defaultChecked={p?.statsBaht === "amount"} /> ยอดเงินแต่ละอัตรา (บาท) — แบบ TC
          </label>
        </div>
        <Field label="หมายเหตุ" className="md:col-span-3"><input name="notes" className="inp" defaultValue={p?.notes} /></Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" value="1" defaultChecked={p?.active ?? true} /> ใช้งาน
        </label>
      </div>
    </div>
  );
}
