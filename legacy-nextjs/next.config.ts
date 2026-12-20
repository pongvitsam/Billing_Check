import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ข้อมูลทุกหน้าเป็นข้อมูลสดต่อผู้ใช้ จึงใช้โหมด dynamic ปกติ (ไม่เปิด cacheComponents)
  serverExternalPackages: ["exceljs"],
  // นำเข้า Excel ผ่าน Server Action (ค่าเริ่มต้น 1MB)
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
