import { LoginForm } from "./LoginForm";

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const next = typeof sp.next === "string" ? sp.next : "/";
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm p-8">
        <div className="mb-6 text-center">
          <div className="text-2xl font-bold text-brand">Billing Check</div>
          <div className="text-sm text-muted">ระบบตรวจค่าจัดการพลังงาน Solar Rooftop</div>
        </div>
        <LoginForm next={next} />
      </div>
    </div>
  );
}
