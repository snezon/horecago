import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { toDateInput } from "@/lib/datetime";
import { LocationFields } from "@/app/_components/LocationFields";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { WorkerPassportFields } from "@/app/_components/WorkerPassportFields";
import { PhoneInput } from "@/app/_components/PhoneInput";
import { METRO_CITIES } from "@/lib/domain/metro";
import { saveWorkerOnboarding } from "./actions";

export const dynamic = "force-dynamic";

export default async function WorkerOnboardingPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=WORKER");
  if (user.role !== "WORKER") redirect("/");

  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });
  const existingSkills = user.workerProfile
    ? await prisma.workerSkill.findMany({ where: { workerId: user.id } })
    : [];
  const skillIds = new Set(existingSkills.map((s) => s.positionId));

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10">
      <div className="mb-6">
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Шаг 1 из 1</div>
        <h1 className="text-3xl font-bold mb-1">Профиль соискателя</h1>
        <p className="text-ink-500 text-sm">Эту информацию увидит работодатель в вашем отклике</p>
      </div>

      {searchParams.error === "consent" && (
        <div className="mb-4 text-sm text-red-600">
          Без согласия на обработку персональных данных профиль сохранить нельзя.
        </div>
      )}

      <form action={saveWorkerOnboarding} className="card space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Имя</label>
            <input name="name" className="input" defaultValue={user.name ?? ""} required />
          </div>
          <div>
            <label className="label">Телефон</label>
            <PhoneInput name="phone" defaultValue={user.phone} required />
          </div>
        </div>
        <LocationFields
          defaultCity={user.workerProfile?.city ?? ""}
          defaultMetro={user.workerProfile?.metro ?? ""}
          metroCities={METRO_CITIES}
        />
        <div>
          <label className="label">Адрес места жительства</label>
          <AddressAutocomplete
            defaultValue={user.workerProfile?.homeAddress ?? ""}
            defaultLat={user.workerProfile?.homeLat ?? null}
            defaultLng={user.workerProfile?.homeLng ?? null}
            city={user.workerProfile?.city ?? undefined}
          />
          <p className="text-xs text-ink-500 mt-1">
            Отели и агентства рядом с вами смогут предлагать ближайшие смены в первую очередь.
          </p>
        </div>
        <WorkerPassportFields
          defaultInn={user.workerProfile?.inn}
          defaultBirthDate={user.workerProfile?.birthDate}
          defaultPassportSeries={user.workerProfile?.passportSeries}
          defaultPassportNumber={user.workerProfile?.passportNumber}
          defaultMedBookNumber={user.workerProfile?.medBookNumber}
        />
        <div>
          <label className="label">О себе</label>
          <textarea name="about" className="input min-h-[90px]" defaultValue={user.workerProfile?.about ?? ""} placeholder="Опыт, языки, что важно..." />
        </div>
        <div>
          <label className="label">Желаемая ставка за смену, ₽</label>
          <input name="minPayment" type="number" min={0} step={1} className="input" defaultValue={user.workerProfile?.minPayment ?? ""} placeholder="4000" />
          <p className="text-xs text-ink-500 mt-1">
            Необязательно. Это ориентир для работодателя, когда он сам ищет
            людей. Откликаться на смены с меньшей оплатой он вам не мешает.
          </p>
        </div>
        <div>
          <label className="label">На каких позициях работаете (необязательно)</label>
          <p className="text-xs text-ink-500 mb-2">
            Можно не заполнять: позиция добавится сама, когда вы откликнетесь на смену.
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            {positions.map((p) => (
              <label key={p.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-ink-200 hover:border-ink-300 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  name="skills"
                  value={p.id}
                  defaultChecked={skillIds.has(p.id)}
                  className="accent-ink-900"
                />
                {p.name}
              </label>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-ink-200 p-4 space-y-3">
          <div className="text-sm font-semibold text-ink-900">Допуск к работе</div>
          <label className="flex items-start gap-2.5 text-sm text-ink-700">
            <input type="checkbox" name="hasMedBook" value="1" defaultChecked={user.workerProfile?.hasMedBook ?? false} className="accent-ink-900 mt-0.5" />
            <span>Есть медицинская книжка</span>
          </label>
          <div className="sm:max-w-[220px]">
            <label className="label">Медкнижка действует до</label>
            <input
              type="date"
              name="medBookExpiresAt"
              className="input"
              defaultValue={user.workerProfile?.medBookExpiresAt ? toDateInput(user.workerProfile.medBookExpiresAt) : ""}
            />
          </div>
          <div>
            <div className="label">Гражданство</div>
            <div className="flex flex-wrap gap-3 text-sm text-ink-700">
              <label className="flex items-center gap-2">
                <input type="radio" name="citizenship" value="RU" defaultChecked={user.workerProfile?.isRussianCitizen === true} className="accent-ink-900" />
                <span>Гражданин РФ</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="citizenship" value="OTHER" defaultChecked={user.workerProfile?.isRussianCitizen === false} className="accent-ink-900" />
                <span>Другое гражданство</span>
              </label>
            </div>
          </div>
          <label className="flex items-start gap-2.5 text-sm text-ink-700">
            <input type="checkbox" name="hasWorkPermit" value="1" defaultChecked={user.workerProfile?.hasWorkPermit ?? false} className="accent-ink-900 mt-0.5" />
            <span>Есть разрешение на работу в РФ — нужно, если гражданство другое</span>
          </label>
          <p className="text-xs text-ink-500">Заказчик видит это как ваши слова. Скан можно приложить в профиле, в разделе «Документы».</p>
        </div>
        <label className="flex items-start gap-2.5 text-sm text-ink-700">
          <input type="checkbox" name="consent" value="1" required className="accent-ink-900 mt-0.5" />
          <span>
            Я согласен на обработку персональных данных согласно{" "}
            <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">
              политике обработки персональных данных
            </a>
          </span>
        </label>
        <button className="btn-primary w-full !py-3">Сохранить и продолжить</button>
      </form>
    </div>
  );
}
