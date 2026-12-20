import { prisma } from "@/lib/prisma";
import { listDepartments, requireAdmin } from "@/lib/auth";
import { DepartmentInput } from "@/components/DepartmentInput";
import { ActionForm, Field } from "@/components/ActionForm";
import { saveUser } from "./actions";
import type { User } from "@/generated/prisma/client";

export default async function UsersPage() {
  await requireAdmin();
  const users = await prisma.user.findMany({ orderBy: { username: "asc" } });
  const departments = await listDepartments();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">ผู้ใช้งาน</h1>
      <p className="text-sm text-muted">ADMIN = จัดการโครงการ/เรท/ผู้ใช้ แก้ “ครั้งก่อน” และปลดล็อกงวด · USER = กรอกเลขมิเตอร์ ดูรายงาน ส่งออก และแก้ไขข้อมูลโครงการที่ “แผนก” ตรงกับของตัวเอง · VIEWER = ดูข้อมูล ใบสรุป และส่งออกได้อย่างเดียว แก้ไข/กรอก/นำเข้าไม่ได้</p>
      <div className="space-y-2">
        {users.map((u) => (
          <details key={u.id} className="card p-3">
            <summary className="cursor-pointer">
              <b>{u.username}</b> — {u.displayName} · {u.role === "ADMIN" ? "ผู้ดูแลระบบ" : u.role === "VIEWER" ? "Viewer (ดูอย่างเดียว)" : "ผู้ใช้งาน"}{u.department ? ` · แผนก ${u.department}` : ""} {u.active ? "" : "(ปิดใช้งาน)"}
            </summary>
            <UserFields u={u} departments={departments} />
          </details>
        ))}
        <details className="card p-3" open={users.length <= 1}>
          <summary className="cursor-pointer font-semibold">+ เพิ่มผู้ใช้</summary>
          <UserFields departments={departments} />
        </details>
      </div>
    </div>
  );
}

function UserFields({ u, departments }: { u?: User; departments: string[] }) {
  return (
    <ActionForm action={saveUser} className="mt-2 space-y-2">
      {u && <input type="hidden" name="id" value={u.id} />}
      <div className="grid gap-2 md:grid-cols-6">
        <Field label="ชื่อผู้ใช้"><input name="username" className="inp" defaultValue={u?.username} required /></Field>
        <Field label="ชื่อที่แสดง"><input name="displayName" className="inp" defaultValue={u?.displayName} /></Field>
        <Field label={u ? "รหัสผ่านใหม่ (ว่าง = ไม่เปลี่ยน)" : "รหัสผ่าน (กี่ตัวก็ได้)"}><input name="password" type="password" className="inp" autoComplete="new-password" /></Field>
        <Field label="สิทธิ์">
          <select name="role" className="inp" defaultValue={u?.role ?? "USER"}>
            <option value="USER">ผู้ใช้งาน</option>
            <option value="VIEWER">Viewer (ดูอย่างเดียว)</option>
            <option value="ADMIN">ผู้ดูแลระบบ</option>
          </select>
        </Field>
        <Field label="แผนก (แก้ไขโครงการของแผนกเดียวกันได้)"><DepartmentInput departments={departments} defaultValue={u?.department} placeholder="พิมพ์ หรือเลือกจากรายการ" /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" value="1" defaultChecked={u?.active ?? true} /> ใช้งาน</label>
      </div>
    </ActionForm>
  );
}
