import { requireUser } from "@/lib/auth";
import { ActionForm, Field } from "@/components/ActionForm";
import { changeOwnPassword } from "../users/actions";

export default async function AccountPage() {
  const me = await requireUser();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">บัญชีของฉัน — {me.displayName}</h1>
      <section className="card max-w-md p-4">
        <h2 className="mb-2 font-semibold">เปลี่ยนรหัสผ่าน</h2>
        <ActionForm action={changeOwnPassword} className="space-y-3">
          <Field label="รหัสผ่านปัจจุบัน"><input name="current" type="password" className="inp" autoComplete="current-password" required /></Field>
          <Field label="รหัสผ่านใหม่ (กี่ตัวก็ได้)"><input name="password" type="password" className="inp" autoComplete="new-password" required /></Field>
          <Field label="ยืนยันรหัสผ่านใหม่"><input name="confirm" type="password" className="inp" autoComplete="new-password" required /></Field>
        </ActionForm>
      </section>
    </div>
  );
}
