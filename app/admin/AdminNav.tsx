import Link from "next/link";
import { Building2, LogOut, Receipt } from "lucide-react";
import { adminLogoutAction } from "./actions";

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
      <form action={adminLogoutAction} className="inline-flex">
        <button
          type="submit"
          title="Выйти из админки (обычная сессия сайта сохранится)"
          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-2 text-xs font-medium text-black/65 hover:text-[#111111] hover:bg-[#F4F4F5] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Выйти из админки
        </button>
      </form>
    </div>
  );
}
