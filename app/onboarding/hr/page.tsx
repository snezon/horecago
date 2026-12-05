import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { saveHrOnboarding } from "./actions";

export default async function HROnboardingPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10">
      <div className="mb-6">
        <div className="text-xs font-medium uppercase tracking-wide text-black/45 mb-1">
          Шаг 1 из 1
        </div>
        <h1 className="text-3xl font-medium tracking-[-0.02em] text-[#111111] mb-1">
          Профиль отеля или ресторана
        </h1>
        <p className="text-sm font-light text-black/55">
          Адрес и город нужны для автоподбора ближайших сотрудников и агентств.
        </p>
      </div>

      <form
        action={saveHrOnboarding}
        className="rounded-[24px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] p-6 space-y-5"
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Контактное лицо *</label>
            <input name="name" className="input" defaultValue={user.name ?? ""} required />
          </div>
          <div>
            <label className="label">Телефон *</label>
            <input
              name="phone"
              className="input"
              defaultValue={user.phone ?? ""}
              required
              placeholder="+7 999 000-00-00"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Название отеля или ресторана *</label>
            <input
              name="hotelName"
              className="input"
              defaultValue={user.hrProfile?.hotelName ?? ""}
              required
              placeholder="Cosmos Hotel / Ресторан Форрест"
            />
          </div>
          <div>
            <label className="label">Город *</label>
            <input
              name="city"
              className="input"
              defaultValue={user.hrProfile?.city ?? "Москва"}
              required
              placeholder="Москва"
            />
          </div>
        </div>
        <div>
          <label className="label">Адрес объекта *</label>
          <AddressAutocomplete
            name="address"
            latName="lat"
            lngName="lng"
            defaultValue={user.hrProfile?.address ?? ""}
            city={user.hrProfile?.city ?? "Москва"}
            placeholder="Улица и дом объекта (например: г Москва, пр-кт Мира, д 150)"
            required
          />
        </div>
        <button className="w-full rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white py-3 text-sm font-medium transition-colors">
          Сохранить и открыть кабинет
        </button>
      </form>
    </div>
  );
}
