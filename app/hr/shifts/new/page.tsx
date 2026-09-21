import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createShift } from "../actions";
import { ShiftRequirementsFields } from "@/app/_components/ShiftRequirementsFields";
import { ShiftWhenFields } from "@/app/_components/ShiftWhenFields";
import { ShiftBasicsFields } from "@/app/_components/ShiftBasicsFields";
import { ShiftPerksFields } from "@/app/_components/ShiftPerksFields";

export default async function NewShiftPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  if (!user.hrProfile) redirect("/onboarding/hr");

  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });

  return (
    <div className="max-w-2xl mx-auto">
      <Link href="/hr" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900 mb-6">
        <ArrowLeft className="w-4 h-4" /> К дашборду
      </Link>
      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-1">Новая смена</h1>
        <p className="text-ink-500 text-sm">Опубликуйте — и сразу начнёте получать заявки</p>
      </div>
      <form action={createShift} className="card space-y-5">
        <ShiftBasicsFields positions={positions} />

        <ShiftWhenFields />

        <div className="grid sm:grid-cols-[1fr,160px] gap-4">
          <div>
            <label className="label">Оплата за смену, ₽</label>
            <input name="payment" type="number" min={0} step={100} className="input" required placeholder="4500" />
          </div>
          <div>
            <label className="label">Доп. (опц.)</label>
            <input name="paymentNote" className="input" placeholder="+ чай" />
          </div>
        </div>

        <div>
          <label className="label">Адрес</label>
          <input name="address" className="input" required defaultValue={user.hrProfile.address} />
        </div>

        <ShiftPerksFields />

        <ShiftRequirementsFields />

        <button className="btn-primary w-full !py-3">Опубликовать</button>
      </form>
    </div>
  );
}
