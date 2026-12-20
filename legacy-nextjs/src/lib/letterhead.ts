import "server-only";
import { prisma } from "./prisma";

/** หัวกระดาษใบสรุป: ข้อมูลบริษัท + โลโก้บริษัท (หน้า 1) + โลโก้ กฟภ. (หน้า 2) — เก็บในตาราง settings (โลโก้เป็น data URL) */
export const LETTERHEAD_KEYS = { info: "letterhead_company_info", company: "letterhead_logo_company", pea: "letterhead_logo_pea" } as const;
export const MAX_LOGO_BYTES = 400 * 1024;

export interface Letterhead {
  info: string;
  companyLogo: string | null;
  peaLogo: string | null;
}

export async function getLetterhead(): Promise<Letterhead> {
  const rows = await prisma.setting.findMany({ where: { key: { in: Object.values(LETTERHEAD_KEYS) } } });
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return {
    info: m.get(LETTERHEAD_KEYS.info) ?? "",
    companyLogo: m.get(LETTERHEAD_KEYS.company) || null,
    peaLogo: m.get(LETTERHEAD_KEYS.pea) || null,
  };
}
