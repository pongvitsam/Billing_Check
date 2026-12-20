/**
 * งวดการเรียกเก็บ (ปรับตามเอกสารจริง ดู docs/MAERIM_REFERENCE.md)
 * - ชื่องวด = เดือนของวันสุดท้ายในช่วงอ่าน = เดือนของ (วันที่อ่านหน่วย − 1 วัน) (YYYY-MM ค.ศ.)
 * - งวดที่ n นับต่อเนื่องจาก firstPeriod ของสถานที่ (n/240 หรือ n/300)
 * - ปีสัญญาที่ = ceil(n / 12)
 * - ช่วงเวลาที่อ่านหน่วย = วันอ่านครั้งก่อน → วันอ่านครั้งนี้ − 1 วัน (งวดแรกเริ่มที่วันเริ่มให้บริการ)
 * ใช้วันที่แบบ UTC ล้วน (ไม่มีเวลา) เพื่อไม่ให้เพี้ยนตามโซนเวลา
 */

export type Period = string; // "YYYY-MM"
const DAY = 86400000;

export function toDateOnly(d: Date | string): Date {
  const x = typeof d === "string" ? new Date(d) : d;
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
}

export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: Date, n: number): Date {
  return new Date(toDateOnly(d).getTime() + n * DAY);
}

function daysInMonth(y: number, m0: number): number {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}

export function periodOf(d: Date): Period {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function parsePeriod(p: Period): { y: number; m: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (!m) throw new Error(`รูปแบบงวดไม่ถูกต้อง: ${p}`);
  return { y: Number(m[1]), m: Number(m[2]) };
}

export function isValidPeriod(p: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

export function shiftPeriod(p: Period, months: number): Period {
  const { y, m } = parsePeriod(p);
  return periodOf(new Date(Date.UTC(y, m - 1 + months, 1)));
}

export function monthsBetween(a: Period, b: Period): number {
  const x = parsePeriod(a);
  const y = parsePeriod(b);
  return (y.y - x.y) * 12 + (y.m - x.m);
}

/** งวดที่ n (1-based; ≤ 0 = ก่อนเริ่มให้บริการ) */
export function periodIndex(firstPeriod: Period, period: Period): number {
  return monthsBetween(firstPeriod, period) + 1;
}

export function periodByIndex(firstPeriod: Period, index: number): Period {
  return shiftPeriod(firstPeriod, index - 1);
}

export function contractYearOf(index: number): number {
  return Math.floor((index - 1) / 12) + 1;
}
export function monthInYearOf(index: number): number {
  return ((index - 1) % 12) + 1;
}

/**
 * เดือนของงวด = เดือนของ "วันสุดท้ายของช่วงอ่าน" (= วันที่อ่านหน่วย − 1 วัน)
 * แม่ริม: อ่าน 21 ม.ค. → ช่วงจบ 20 ม.ค. → งวด ม.ค. | แม่กวง: อ่าน 1 ก.พ. → ช่วงจบ 31 ม.ค. → งวด ม.ค.
 */
export function periodOfReadDate(readDate: Date): Period {
  return periodOf(addDays(readDate, -1));
}

/** วันที่อ่านตามปกติของงวด (ใช้เมื่อยังไม่ได้กรอกวันที่จริง) — อ่านวันที่ 1 = วันที่ 1 ของเดือนถัดไป */
export function defaultReadDate(period: Period, readDay: number): Date {
  const { y, m } = parsePeriod(period);
  if (readDay <= 1) return new Date(Date.UTC(y, m, 1));
  return new Date(Date.UTC(y, m - 1, Math.min(readDay, daysInMonth(y, m - 1))));
}

/** งวดที่ 1 ค่าตั้งต้น = เดือนที่ครบ 1 เดือนแรกนับจากวันเริ่มให้บริการสิ้นสุด (เริ่ม 21 ธ.ค. → ม.ค., เริ่ม 1 ม.ค. → ม.ค.) */
export function defaultFirstPeriod(serviceStart: Date): Period {
  const s = toDateOnly(serviceStart);
  const day = s.getUTCDate();
  const y = s.getUTCFullYear();
  const m0 = s.getUTCMonth() + 1;
  const firstRead = new Date(Date.UTC(y, m0, Math.min(day, daysInMonth(y + Math.floor(m0 / 12), m0 % 12))));
  return periodOfReadDate(firstRead);
}

export interface ReadRange {
  start: Date;
  end: Date;
}

/** ช่วงเวลาที่อ่านหน่วย = (วันอ่านครั้งก่อน หรือวันเริ่มให้บริการ) → วันอ่านครั้งนี้ − 1 */
export function readRange(index: number, serviceStart: Date, prevReadDate: Date | null, readDate: Date): ReadRange {
  const start = index <= 1 || !prevReadDate ? toDateOnly(serviceStart) : toDateOnly(prevReadDate);
  return { start, end: addDays(readDate, -1) };
}

const TH_MONTHS = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];
export const TH_MONTHS_FULL = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
];

export function periodLabelTH(p: Period, full = false): string {
  const { y, m } = parsePeriod(p);
  return `${(full ? TH_MONTHS_FULL : TH_MONTHS)[m - 1]} ${y + 543}`;
}

export function dateTH(d: Date | null | undefined, full = false): string {
  if (!d) return "-";
  const x = toDateOnly(d);
  return `${x.getUTCDate()} ${(full ? TH_MONTHS_FULL : TH_MONTHS)[x.getUTCMonth()]} ${x.getUTCFullYear() + 543}`;
}

/** แบบสั้นปี 2 หลัก เช่น "21 ต.ค. 69" (ตามตารางรหัสหมายเหตุในเอกสาร) */
export function dateTHShort(d: Date | null | undefined): string {
  if (!d) return "-";
  const x = toDateOnly(d);
  return `${x.getUTCDate()} ${TH_MONTHS[x.getUTCMonth()]} ${String((x.getUTCFullYear() + 543) % 100).padStart(2, "0")}`;
}

/** dd/mm/yyyy (พ.ศ.) แบบในเอกสาร เช่น 21/12/2568 */
export function dateSlashTH(d: Date): string {
  const x = toDateOnly(d);
  return `${String(x.getUTCDate()).padStart(2, "0")}/${String(x.getUTCMonth() + 1).padStart(2, "0")}/${x.getUTCFullYear() + 543}`;
}

/** d/m/yy (พ.ศ. 2 หลัก) เช่น 1/11/69 */
export function dateSlashShortTH(d: Date): string {
  const x = toDateOnly(d);
  return `${x.getUTCDate()}/${x.getUTCMonth() + 1}/${String((x.getUTCFullYear() + 543) % 100).padStart(2, "0")}`;
}

export function yearBE(p: Period): number {
  return parsePeriod(p).y + 543;
}

/** มิเตอร์ใช้งานในงวดนี้หรือไม่ (ติดตั้งไม่หลังวันสิ้นช่วง และไม่ถอดก่อนวันเริ่มช่วง) */
export function meterActiveIn(range: ReadRange, installedAt: Date, removedAt: Date | null): boolean {
  if (toDateOnly(installedAt).getTime() > range.end.getTime()) return false;
  if (removedAt && toDateOnly(removedAt).getTime() < range.start.getTime()) return false;
  return true;
}
