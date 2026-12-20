import { Decimal } from "./calc/decimal";

type N = Decimal | string | number | { toString(): string } | null | undefined;

function toD(v: N): Decimal | null {
  if (v === null || v === undefined || v === "") return null;
  try {
    return v instanceof Decimal ? v : new Decimal(v.toString());
  } catch {
    return null;
  }
}

/** จัดรูปแบบตัวเลขพร้อมคั่นหลักพัน (ปัด half-up) */
export function fmt(v: N, dp = 2, dash = "-"): string {
  const d = toD(v);
  if (!d) return dash;
  const s = d.toFixed(dp);
  const [i, f] = s.split(".");
  const neg = i.startsWith("-");
  const int = (neg ? i.slice(1) : i).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${int}${f ? "." + f : ""}`;
}
export const kwh = (v: N, dash = "-") => fmt(v, 4, dash);
export const baht = (v: N, dash = "-") => fmt(v, 2, dash);
export const pct = (v: N, dp = 2) => {
  const d = toD(v);
  return d ? `${fmt(d, dp)}%` : "-";
};

export function str(v: N): string {
  const d = toD(v);
  return d ? d.toString() : "";
}

export function inputDate(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : "";
}
