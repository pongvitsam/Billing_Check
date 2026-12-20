import type { Metadata } from "next";
import { Sarabun } from "next/font/google";
import "./globals.css";

const sarabun = Sarabun({ subsets: ["thai", "latin"], weight: ["300", "400", "500", "600", "700"], variable: "--font-sarabun", display: "swap" });

export const metadata: Metadata = {
  title: "Billing Check — ตรวจค่าจัดการพลังงาน",
  description: "ระบบตรวจและคำนวณค่าจัดการพลังงาน Solar Rooftop",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th" className={`${sarabun.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
