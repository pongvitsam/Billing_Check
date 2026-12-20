"use client";

import { useState } from "react";
import { D } from "@/lib/calc/decimal";
import { paidFromDiscount, tou } from "@/lib/calc/billing";
import { ThaiDateInput } from "@/components/ThaiDateInput";
import { Help } from "@/components/Help";

type Three = [string, string, string];
const K = ["On", "Off", "Hol"] as const;
const LBL = ["A (On-peak)", "B (Off-peak)", "C (Holiday)"];

/** เรทจ่ายจริงจากส่วนลด = ROUND(เรทฐาน × (1 − ส่วนลด%), 4) */
function calcPaid(base: Three, disc: string): Three | null {
  try {
    if (!disc.trim() || base.some((b) => !b.trim())) return null;
    const p = paidFromDiscount(tou(base[0], base[1], base[2]), tou(disc, disc, disc));
    return [p.on.toFixed(4), p.off.toFixed(4), p.hol.toFixed(4)];
  } catch {
    return null;
  }
}

/**
 * เรทค่าไฟฐาน และส่วนลดตามสัญญา (ลูกค้า)
 * กรอกเรทฐาน A/B/C + % ส่วนลด → ระบบคำนวณเรทหลังส่วนลดแต่ละเรทให้ (แก้เองได้)
 * ส่งค่า baseOn/baseOff/baseHol, paidOn/paidOff/paidHol, discountPct, mode=paid
 */
export function RateFields({
  sites,
  fixedSiteId,
  showEffective = true,
  defaults,
}: {
  sites?: { id: string; name: string }[];
  fixedSiteId?: string;
  showEffective?: boolean;
  defaults?: { base?: Three; discount?: string; paid?: Three };
}) {
  const initBase: Three = defaults?.base ?? ["4.1839", "2.6037", "2.6037"];
  const [base, setBase] = useState<Three>(initBase);
  const [disc, setDisc] = useState(defaults?.discount ?? "");
  const [paid, setPaid] = useState<Three>(defaults?.paid ?? calcPaid(initBase, defaults?.discount ?? "") ?? ["", "", ""]);
  const [manual, setManual] = useState<[boolean, boolean, boolean]>([false, false, false]);

  const recalc = (b: Three, d: string, man = manual) => {
    const p = calcPaid(b, d);
    if (p) setPaid((cur) => cur.map((v, i) => (man[i] ? v : p[i])) as Three);
  };

  // ส่วนลดจริงของแต่ละเรท (ใช้ตรวจเมื่อแก้เรทเอง)
  const actualDisc = (i: number) => {
    try {
      const b = D(base[i]);
      return b.isZero() || !paid[i] ? "" : D(1).minus(D(paid[i]).div(b)).times(100).toFixed(2) + "%";
    } catch {
      return "";
    }
  };

  return (
    <div className="space-y-3">
      <input type="hidden" name="mode" value="paid" />
      {showEffective && (
        <div className="max-w-xs">
          <label className="lbl">วันที่เริ่มให้บริการ *</label>
          <ThaiDateInput name="effectiveFrom" required />
        </div>
      )}
      <table className="tbl max-w-3xl">
        <thead>
          <tr>
            <th>TOU</th>
            <th>อัตราค่าไฟฟ้าปกติ (บาท/หน่วย) *<Help k="baseRate" /></th>
            <th>เรทหลังส่วนลด (คำนวณให้ / แก้ได้) *<Help k="paidRate" /></th>
            <th>ส่วนลดจริง<Help k="actualDiscount" /></th>
          </tr>
        </thead>
        <tbody>
          {K.map((k, i) => (
            <tr key={k}>
              <td className="whitespace-nowrap">RATE {LBL[i]}</td>
              <td>
                <input
                  name={`base${k}`}
                  className="inp num"
                  value={base[i]}
                  required
                  onChange={(e) => {
                    const b = base.map((x, j) => (j === i ? e.target.value : x)) as Three;
                    setBase(b);
                    recalc(b, disc);
                  }}
                />
              </td>
              <td>
                <input
                  name={`paid${k}`}
                  className={`inp num ${manual[i] ? "border-amber-400 bg-amber-50" : ""}`}
                  value={paid[i]}
                  required
                  onChange={(e) => {
                    setPaid((p) => p.map((x, j) => (j === i ? e.target.value : x)) as Three);
                    setManual((m) => m.map((x, j) => (j === i ? true : x)) as [boolean, boolean, boolean]);
                  }}
                  title={manual[i] ? "แก้เอง — ไม่คำนวณจาก % ส่วนลด" : "คำนวณจาก % ส่วนลด"}
                />
              </td>
              <td className="num text-xs text-muted">{actualDisc(i)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <label className="lbl">ส่วนลดตามสัญญา (%) *</label>
          <input
            name="discountPct"
            className="inp num"
            value={disc}
            placeholder="เช่น 25 หรือ 15"
            onChange={(e) => {
              setDisc(e.target.value);
              recalc(base, e.target.value);
            }}
          />
        </div>
        {manual.some(Boolean) && (
          <button
            type="button"
            className="btn text-xs"
            onClick={() => {
              const m: [boolean, boolean, boolean] = [false, false, false];
              setManual(m);
              recalc(base, disc, m);
            }}
          >
            คำนวณจาก % ใหม่ทั้งหมด
          </button>
        )}
        <span className="text-xs text-muted">เรทหลังส่วนลด = ROUND(เรทฐาน × (1 − ส่วนลด%), 4) · ช่องสีเหลือง = แก้เอง</span>
      </div>
      {(sites || fixedSiteId) && (
        <div className="grid gap-2 md:grid-cols-4">
          {fixedSiteId ? (
            <input type="hidden" name="siteId" value={fixedSiteId} />
          ) : (
            <div>
              <label className="lbl">ใช้กับ</label>
              <select name="siteId" className="inp">
                <option value="">ทุกสถานที่ในโครงการ</option>
                {sites!.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="md:col-span-3">
            <label className="lbl">หมายเหตุ</label>
            <input name="rateNote" className="inp" placeholder="เช่น ตามสัญญาข้อ ..." />
          </div>
        </div>
      )}
    </div>
  );
}
