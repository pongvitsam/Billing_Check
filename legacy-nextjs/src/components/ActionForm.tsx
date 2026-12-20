"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";

export type ActionResult = { ok: boolean; message?: string; errors?: string[] } | undefined;
type Action = (prev: ActionResult, form: FormData) => Promise<ActionResult>;

export function ActionForm({
  action,
  children,
  className = "",
  submitLabel = "บันทึก",
  confirm,
  danger,
  hideSubmit,
  closeOnSuccess,
}: {
  action: Action;
  children?: ReactNode;
  className?: string;
  submitLabel?: string;
  confirm?: string;
  danger?: boolean;
  hideSubmit?: boolean;
  /** บันทึกสำเร็จ → พับกล่อง <details> ที่ครอบฟอร์ม เลื่อนขึ้นไปหัวข้อ และแสดงแจ้งเตือนมุมจอ */
  closeOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!closeOnSuccess || !state?.ok) return;
    const det = ref.current?.closest("details");
    if (det) {
      det.open = false;
      det.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- แจ้งผลหลังบันทึก (ครั้งเดียวต่อผลลัพธ์)
    setToast(state.message ?? "บันทึกแล้ว");
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [state, closeOnSuccess]);
  return (
    <>
    {toast && (
      <div role="status" className="no-print fixed right-4 top-4 z-[70] rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm font-semibold text-green-800 shadow-lg">
        ✓ {toast}
      </div>
    )}
    <form
      ref={ref}
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      {!hideSubmit && (
        <div className="flex flex-wrap items-center gap-3">
          <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={pending}>
            {pending ? "กำลังบันทึก..." : submitLabel}
          </button>
          {state && (
            <span className={`text-sm ${state.ok ? "text-ok" : "text-bad"}`}>
              {state.message}
              {state.errors?.map((e, i) => <span key={i} className="block">• {e}</span>)}
            </span>
          )}
        </div>
      )}
    </form>
    </>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="lbl">{label}</label>
      {children}
    </div>
  );
}
