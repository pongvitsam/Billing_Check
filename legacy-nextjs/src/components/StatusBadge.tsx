const STYLE: Record<string, string> = {
  before: "bg-gray-100 text-gray-500",
  empty: "bg-gray-100 text-gray-600",
  partial: "bg-amber-100 text-amber-800",
  error: "bg-red-100 text-red-700",
  anomaly: "bg-orange-100 text-orange-800",
  mismatch: "bg-red-100 text-red-700",
  ok: "bg-green-100 text-green-800",
  verified: "bg-violet-100 text-violet-800",
};

export function StatusBadge({ status }: { status: { key: string; label: string } }) {
  return <span className={`badge ${STYLE[status.key] ?? ""}`}>{status.label}</span>;
}
