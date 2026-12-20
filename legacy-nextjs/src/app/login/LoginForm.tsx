"use client";

import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label className="lbl" htmlFor="username">ชื่อผู้ใช้</label>
        <input id="username" name="username" className="inp" autoComplete="username" required autoFocus />
      </div>
      <div>
        <label className="lbl" htmlFor="password">รหัสผ่าน</label>
        <input id="password" name="password" type="password" className="inp" autoComplete="current-password" required />
      </div>
      {state?.error && <div className="text-sm text-bad">{state.error}</div>}
      <button className="btn btn-primary w-full justify-center" disabled={pending}>
        {pending ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}
      </button>
    </form>
  );
}
