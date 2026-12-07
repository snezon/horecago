import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { agencyIdsOf } from "@/lib/domain/access";
import { saveAgencyOnboarding } from "./actions";
import { CitySelect } from "@/app/_components/CitySelect";
import { PhoneInput } from "@/app/_components/PhoneInput";

export const dynamic = "force-dynamic";

export default async function AgencyOnboardingPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const existing = await agencyIdsOf(user.id);
  if (existing.length > 0) redirect("/agency/shifts");

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10">
      <div className="mb-6">
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Шаг 1 из 1</div>
        <h1 className="text-3xl font-bold mb-1">Профиль агентства</h1>
        <p className="text-ink-500 text-sm">Эти данные увидят заказчики и работники, которых вы приглашаете</p>
      </div>

      {searchParams.error === "name" && (
        <div className="mb-4 rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          Укажите название агентства.
        </div>
      )}

      <form action={saveAgencyOnboarding} className="card space-y-5">
        <div>
          <label className="label">Название агентства</label>
          <input name="name" className="input" required />
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Контактное лицо</label>
            <input name="contactName" className="input" defaultValue={user.name ?? ""} required />
          </div>
          <div>
            <label className="label">Телефон (необязательно)</label>
            <PhoneInput name="phone" defaultValue={user.phone} required={false} />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <CitySelect />
          <div>
            <label className="label">Юридическое лицо</label>
            <input name="legalName" className="input" placeholder="ООО «Кадры»" />
          </div>
          <div>
            <label className="label">ИНН</label>
            <input name="inn" className="input" placeholder="7712345678" />
          </div>
        </div>
        <button className="btn-primary w-full !py-3">Сохранить и перейти к сменам</button>
      </form>
      <p className="text-xs text-ink-500 mt-4">
        Сразу после сохранения откроется лента открытых смен от отелей и ресторанов платформы.
      </p>
    </div>
  );
}
