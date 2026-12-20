import Decimal from "decimal.js";

// ใช้ Decimal ทุกจุดที่เป็นเงินหรือหน่วย ห้ามใช้ float
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export type DecimalLike = Decimal | string | number | { toString(): string };

export function D(v: DecimalLike | null | undefined): Decimal {
  if (v === null || v === undefined || v === "") return new Decimal(0);
  if (v instanceof Decimal) return v;
  return new Decimal(typeof v === "number" ? v : v.toString());
}

export function Dn(v: DecimalLike | null | undefined): Decimal | null {
  if (v === null || v === undefined || v === "") return null;
  return D(v);
}

/** ปัดเศษแบบ Excel ROUND (half away from zero) */
export function round(v: Decimal, dp = 2): Decimal {
  return v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

export const ZERO = new Decimal(0);
