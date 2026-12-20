"use client";

import { useState } from "react";
import { ActionForm, Field } from "@/components/ActionForm";
import { ForecastEditor } from "@/components/ForecastEditor";
import { MeterListInput } from "@/components/MeterListInput";
import { D } from "@/lib/calc/decimal";
import { defaultFirstPeriod, periodLabelTH } from "@/lib/calc/period";
import { createProjectOrSite } from "../actions";
import { ProjectInfoInputs, type ProjectType } from "../ProjectInfoInputs";
import { RateFields } from "../[id]/RateFields";
import { ThaiDateInput } from "@/components/ThaiDateInput";
import { Help } from "@/components/Help";

export interface ExistingProject {
  id: string;
  name: string;
  fullName: string;
  company: string;
  customer: string;
  contractNo: string;
  customerContractNo: string;
  phase: string;
  lifeYears: number;
  forecastBasis: "fee" | "savings";
  companyShareMethod: string;
  sites: number;
  share: { pea: string; company: string } | null;
  rate: { base: [string, string, string]; paid: [string, string, string]; discount: string } | null;
}

/** ส่วนแบ่ง: กรอก กฟภ. หรือ บริษัท ช่องใดช่องหนึ่ง อีกช่องคำนวณ = 100 − ค่าที่กรอก */
export function ShareInputs({ initPea = "", initCo = "" }: { initPea?: string; initCo?: string } = {}) {
  const [pea, setPea] = useState(initPea);
  const [co, setCo] = useState(initCo);
  const other = (v: string) => {
    try {
      const d = D(v.replace(/,/g, ""));
      return d.gte(0) && d.lte(100) ? D(100).minus(d).toString() : "";
    } catch {
      return "";
    }
  };
  return (
    <>
      <Field label="ส่วนแบ่ง กฟภ. (%) *">
        <input name="peaSharePct" className="inp num" value={pea} placeholder="เช่น 13.55" required onChange={(e) => { setPea(e.target.value); setCo(e.target.value.trim() ? other(e.target.value) : ""); }} />
      </Field>
      <Field label="ส่วนแบ่งบริษัท (%) *">
        <input name="companySharePct" className="inp num" value={co} placeholder="เช่น 86.45" required onChange={(e) => { setCo(e.target.value); setPea(e.target.value.trim() ? other(e.target.value) : ""); }} />
      </Field>
      <div className="self-end pb-2 text-xs text-muted">กรอกช่องใดช่องหนึ่ง อีกช่องคำนวณให้ (รวม 100%)<Help k="shareInput" /></div>
    </>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="lbl">{label}</div>
      <div className="inp bg-gray-50">{value || "-"}</div>
    </div>
  );
}

export function NewProjectForm({ existing, preselect, departments = [], userDepartment }: { existing: ExistingProject[]; preselect?: string; departments?: string[]; userDepartment?: string }) {
  const pre = existing.find((p) => p.id === preselect);
  const [type, setType] = useState<ProjectType>(pre ? "nationwide" : "single");
  const [mode, setMode] = useState<"existing" | "new">(pre || existing.length ? "existing" : "new");
  const [existingId, setExistingId] = useState(pre?.id ?? existing[0]?.id ?? "");
  const [lifeYears, setLifeYears] = useState(20);
  const [basis, setBasis] = useState<"fee" | "savings">("fee");
  const [serviceStart, setServiceStart] = useState("");
  const [siteRate, setSiteRate] = useState(false);

  const useExisting = type === "nationwide" && mode === "existing" && !!existingId;
  const ex = useExisting ? existing.find((p) => p.id === existingId) : undefined;
  const life = ex?.lifeYears ?? lifeYears;
  const fBasis = ex?.forecastBasis ?? basis;
  let firstPeriod = "";
  try {
    if (serviceStart) firstPeriod = periodLabelTH(defaultFirstPeriod(new Date(serviceStart + "T00:00:00Z")), true);
  } catch {
    firstPeriod = "";
  }

  return (
    <ActionForm action={createProjectOrSite} className="space-y-4" submitLabel={useExisting ? "เพิ่มสถานที่ในโครงการ" : "สร้างโครงการ"}>
      {/* 1) ข้อมูลโครงการ */}
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">1) ข้อมูลโครงการ</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" checked={type === "single"} onChange={() => setType("single")} /> โครงการสถานที่เดียว (เช่น กรมประมง, โรงพยาบาล, สถานีบริการน้ำมัน)
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" checked={type === "nationwide"} onChange={() => setType("nationwide")} /> Nationwide — หลายสถานที่ แบ่งเป็นระยะ (เช่น กปภ.)
          </label>
        </div>

        {type === "nationwide" && (
          <div className="rounded-md bg-gray-50 p-3 text-sm">
            <label className="mr-6 inline-flex items-center gap-1">
              <input type="radio" checked={mode === "existing"} onChange={() => setMode("existing")} disabled={!existing.length} /> เพิ่มสถานที่ในโครงการ Nationwide ที่มีอยู่
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="radio" checked={mode === "new"} onChange={() => setMode("new")} /> สร้างโครงการ Nationwide ใหม่ (ระยะใหม่)
            </label>
            {mode === "existing" && (
              <select className="inp mt-2 max-w-xl" value={existingId} onChange={(e) => setExistingId(e.target.value)}>
                {existing.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}{p.phase ? ` (${p.phase})` : ""} — {p.sites} สถานที่</option>
                ))}
              </select>
            )}
          </div>
        )}

        {ex ? (
          <>
            <input type="hidden" name="existingProjectId" value={ex.id} />
            <div className="grid gap-3 md:grid-cols-4">
              <ReadOnly label="ชื่อโครงการ" value={ex.name} />
              <ReadOnly label="บริษัทผู้ให้บริการ" value={ex.company} />
              <ReadOnly label="เลขที่สัญญา (บริษัท–กฟภ.)" value={ex.contractNo} />
              <ReadOnly label="เลขที่สัญญา (กฟภ.–ผู้รับบริการ)" value={ex.customerContractNo} />
              <ReadOnly label="ระยะ / phase" value={ex.phase} />
              <ReadOnly label="อายุสัญญา" value={`${ex.lifeYears} ปี`} />
              <ReadOnly label="บาทประมาณการจาก" value={ex.forecastBasis === "fee" ? "ค่าจัดการพลังงาน/ปี" : "ค่าผลประหยัด/ปี"} />
              <ReadOnly label="ส่วนบริษัท" value="ค่าจัดการ − ส่วน กฟภ." />
            </div>
            <p className="text-xs text-muted">ใช้ข้อมูลของโครงการเดิมทั้งหมด — กรอกเฉพาะสถานที่ใหม่ด้านล่าง</p>
          </>
        ) : (
          <ProjectInfoInputs hideType departments={departments} departmentLocked={userDepartment !== undefined} lockedDepartment={userDepartment} type={type} lifeYears={lifeYears} onLifeYearsChange={setLifeYears} basis={basis} onBasisChange={setBasis} />
        )}
      </section>

      {/* 2) วันเริ่มให้บริการ และส่วนแบ่ง */}
      <section className="card p-4">
        <h2 className="mb-3 font-semibold">2) วันเริ่มให้บริการ และส่วนแบ่งค่าจัดการพลังงาน</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="วันเริ่มให้บริการ *">
            <ThaiDateInput name="serviceStart" required value={serviceStart} onChange={setServiceStart} />
          </Field>
          {ex ? (
            <>
              <ReadOnly label="ส่วนแบ่ง กฟภ. (%)" value={ex.share?.pea ?? ""} />
              <ReadOnly label="ส่วนแบ่งบริษัท (%)" value={ex.share?.company ?? ""} />
            </>
          ) : (
            <ShareInputs />
          )}
        </div>
        <p className="mt-2 text-sm">
          งวดที่ 1 (คำนวณอัตโนมัติเมื่อครบเดือน): <b>{firstPeriod || "—"}</b>
          <span className="ml-2 text-xs text-muted">ส่วนแบ่ง/เรทมีผลตั้งแต่วันเริ่มให้บริการ</span>
        </p>
      </section>

      {/* 3) เรทค่าไฟฐาน และส่วนลดตามสัญญา */}
      <section className="card p-4">
        <h2 className="mb-3 font-semibold">3) เรทค่าไฟฐาน และส่วนลดตามสัญญา (ลูกค้า)</h2>
        {ex ? (
          <div className="space-y-3">
            {ex.rate ? (
              <div className="text-sm">
                ใช้เรทของโครงการ: ฐาน {ex.rate.base.join(" / ")} · ส่วนลด {ex.rate.discount}% · หลังส่วนลด {ex.rate.paid.join(" / ")}
              </div>
            ) : (
              <div className="text-sm text-bad">โครงการนี้ยังไม่มีเรท — ต้องตั้งเรทเฉพาะสถานที่</div>
            )}
            <label className="flex items-center gap-2 text-sm">
              {!ex.rate && <input type="hidden" name="siteRate" value="1" />}
              <input type="checkbox" name={ex.rate ? "siteRate" : undefined} value="1" checked={siteRate || !ex.rate} onChange={(e) => setSiteRate(e.target.checked)} disabled={!ex.rate} />
              สถานที่นี้ใช้เรท/ส่วนลดต่างจากโครงการ
            </label>
            {(siteRate || !ex.rate) && <RateFields showEffective={false} defaults={ex.rate ? { base: ex.rate.base, discount: ex.rate.discount, paid: ex.rate.paid } : undefined} />}
          </div>
        ) : (
          <RateFields showEffective={false} />
        )}
      </section>

      {/* 4) สถานที่ และเครื่องวัด */}
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">4) สถานที่ และเครื่องวัด</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label={type === "single" && !ex ? "ชื่อสถานที่ (ว่าง = ใช้ชื่อโครงการ)" : "ชื่อสถานที่ *"} className="md:col-span-2">
            <input name="siteName" className="inp" required={type !== "single" || !!ex} placeholder="เช่น สถานีผลิตน้ำแม่ริม กปภ.สาขาแม่ริม" />
          </Field>
          <Field label="ประเภทอัตรา"><input name="tariffType" className="inp" defaultValue="3.2.2" /></Field>
          <Field label="เขต กฟภ."><input name="peaRegion" className="inp" placeholder="เช่น กฟน.1" /></Field>
          <Field label="ขนาดติดตั้งตามสัญญา kWp"><input name="kwp" className="inp num" /></Field>
          <Field label="ขนาดติดตั้งจริง kWp"><input name="kwpActual" className="inp num" /></Field>
          <Field label="หมายเหตุ" className="md:col-span-3"><input name="siteNotes" className="inp" /></Field>
        </div>
        <div>
          <div className="lbl mb-1">เครื่องวัด *</div>
          <MeterListInput />
        </div>
      </section>

      {/* 5) ตารางประเมิน */}
      <section className="card p-4">
        <h2 className="mb-1 font-semibold">5) ตารางประเมินค่าจัดการพลังงานตลอดสัญญา {life} ปี *</h2>
        <p className="mb-2 text-xs text-muted">กรอกรายปีตามข้อเสนอโครงการ (ครบทุกปี) — อัปโหลดภาพตารางให้ระบบอ่านตัวเลขได้ ระบบคำนวณรายเดือน/สะสม/รวมให้เอง</p>
        <ForecastEditor key={`${life}-${ex?.id ?? "new"}`} lifeYears={life} basis={fBasis} />
      </section>
    </ActionForm>
  );
}
