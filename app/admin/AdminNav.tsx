import Link from "next/link";
import { Building2, Receipt } from "lucide-react";

export function AdminNav({ active }: { active: "finance" | "orgs" }) {
  const cls = (isActive: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-colors ${
      isActive
        ? "bg-[#111111] text-white"
        : "bg-black/[0.05] text-black/70 hover:bg-black/[0.1] hover:text-[#111111]"
    }`;

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <Link href="/admin" className={cls(active === "finance")}>
        <Receipt className="w-3.5 h-3.5" />
        Финансы, комиссия и УПД (ЭДО)
      </Link>
      <Link href="/admin/orgs" className={cls(active === "orgs")}>
        <Building2 className="w-3.5 h-3.5" />
        Организации и факторинг
      </Link>
    </div>
  );
}
