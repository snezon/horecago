import { redirect } from "next/navigation";
import { toDateInput } from "@/lib/datetime";
import { LocationFields } from "@/app/_components/LocationFields";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { WorkerPassportFields } from "@/app/_components/WorkerPassportFields";
import { WorkerPayoutFields } from "@/app/_components/WorkerPayoutFields";
import { WorkerSkillsField } from "@/app/_components/WorkerSkillsField";
import {
  checkWorkerPayoutRequisites,
  type WorkerPayoutMethod,
  type WorkerTaxStatus,
} from "@/lib/domain/finance";
import { METRO_CITIES } from "@/lib/domain/metro";
import { FileText, Trash2, Upload, ExternalLink, Lock } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { representingAgencies } from "@/lib/domain/representation";
import { hasConsent } from "@/lib/domain/consent";
import { saveWorkerOnboarding } from "@/app/onboarding/worker/actions";
import {
  acceptAgencyRepresentation,
  cancelPendingEmail,
  declineAgencyRepresentation,
  deleteDocument,
  revokeMyRepresentation,
  saveStaffProfile,
  updateUserEmail,
  updateOrgPlan,
} from "./actions";
import { saveHrOnboarding } from "@/app/onboarding/hr/actions";
import { getHotelContext } from "@/lib/domain/permissions";
import { agencyIdsOf } from "@/lib/domain/access";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { OnboardingGuide, type GuideStep, type GuideShareAction } from "@/app/_components/OnboardingGuide";
import { PasswordSection } from "@/app/_components/PasswordSection";
import { MessengerConnectCard } from "@/app/_components/MessengerConnectCard";
import { WorkerPhoto } from "@/app/_components/WorkerPhoto";
import { PhoneInput } from "@/app/_components/PhoneInput";
import { WelcomeChecklist } from "@/app/_components/WelcomeChecklist";
import { WorkerPersonalDataCard } from "./WorkerPersonalDataCard";
import { gradeMeta } from "@/lib/domain/grades";

export const dynamic = "force-dynamic";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: {
    password?: string;
    photo?: string;
    photoError?: string;
    doc?: string;
    docError?: string;
    need?: string;
    welcome?: string;
    saved?: string;
    emailStatus?: string;
    verify?: string;
    agency?: string;
    error?: string;
    jump?: string;
    jumpMsg?: string;
    edit?: string;
    savedAt?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "WORKER" && user.role !== "HR" && user.role !== "AGENCY") redirect("/");

  if (user.role === "AGENCY") {
    const [agencyId] = await agencyIdsOf(user.id);
    let agencyGuideSteps: GuideStep[] = [];
    if (agencyId) {
      const [reps, submittedCount, confirmedFinanceCount] = await Promise.all([
        prisma.representation.findMany({
          where: { agencyId, status: "ACTIVE" },
          include: {
            worker: {
              include: {
                workerProfile: {
                  select: { homeAddress: true, inn: true, medBookNumber: true },
                },
              },
            },
          },
          take: 100,
        }),
        prisma.application.count({ where: { agencyId } }),
        prisma.application.count({
          where: { agencyId, status: "HIRED", supervisorConfirmedAt: { not: null } },
        }),
      ]);
      const hasWorkers = reps.length > 0;
      const hasWorkersWithDocsAndAddress = reps.some(
        (r) =>
          Boolean(r.worker.workerProfile?.homeAddress) &&
          (Boolean(r.worker.workerProfile?.inn) || Boolean(r.worker.workerProfile?.medBookNumber)),
      );
      agencyGuideSteps = [
        {
          id: "workers",
          title: "Добавьте сотрудников в базу",
          description:
            "Занесите персонал по ИНН через Jump/ФНС или отсканируйте паспорт и медкнижку камерой телефона.",
          done: hasWorkers,
          href: "/agency/workers",
          ctaLabel: "В базу сотрудников",
        },
        {
          id: "address-docs",
          title: "Укажите адреса проживания и ЛМК",
          description:
            "Система сама будет предлагать ближайших сотрудников рядом с объектом заказчика.",
          done: hasWorkersWithDocsAndAddress,
          href: "/agency/workers",
          ctaLabel: "Заполнить карточки",
        },
        {
          id: "submit",
          title: "Подайте кандидата на любую смену",
          description:
            "Вы видите все открытые смены отелей и ресторанов на платформе — нажмите «Подать» напротив подходящей заявки.",
          done: submittedCount > 0,
          href: "/agency/shifts",
          ctaLabel: "К сменам",
        },
        {
          id: "finance",
          title: "Выгрузите УПД для Диадока и выплаты",
          description:
            "После подтверждения часов супервайзером скачайте УПД XML 5.03 и отметьте оплату по заказчику.",
          done: confirmedFinanceCount > 0,
          href: "/agency/finance",
          ctaLabel: "К финансам",
        },
      ];
    }

    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
        <div>
          <h1 className="text-3xl font-bold mb-1">Личный профиль</h1>
          <p className="text-ink-500 text-sm">
            Личные контакты, почта для входа и пароль сотрудника HR-агентства
          </p>
        </div>

        {searchParams.saved === "1" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
            Профиль сохранён.
          </div>
        )}
        <VerifyBanner status={searchParams.verify} />

        {agencyId && agencyGuideSteps.length > 0 && (
          <OnboardingGuide
            storageKey={`agency-${agencyId}`}
            badge="Инструкция по старту · HR-агентство"
            title="Как быстро закрывать смены и получать выплаты"
            subtitle="Агентство работает независимо и видит все открытые заявки от отелей и ресторанов на платформе."
            steps={agencyGuideSteps}
            defaultCollapsed
            compactGrid
          />
        )}

        <form action={saveStaffProfile} className="card space-y-4">
          <h2 className="section-title mb-1">Личные данные</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Ваше имя</label>
              <input name="name" className="input" defaultValue={user.name ?? ""} required />
            </div>
            <div>
              <label className="label">Телефон (необязательно)</label>
              <PhoneInput name="phone" defaultValue={user.phone} required={false} />
            </div>
          </div>
          <button className="btn-primary">Сохранить</button>
        </form>

        <MessengerConnectCard
          userId={user.id}
          telegramId={user.telegramId}
          telegramUsername={user.telegramUsername}
          maxUserId={user.maxUserId}
          maxUsername={user.maxUsername}
        />

        <EmailEditor
          email={user.email}
          pendingEmail={user.pendingEmail}
          status={searchParams.emailStatus}
        />
        <PasswordSection
          hasPassword={Boolean(user.passwordHash)}
          status={searchParams.password}
          returnTo="/profile"
        />
      </div>
    );
  }

  if (user.role === "HR") {
    const hotelCtx = await getHotelContext(user.id);
    const isOwner = !hotelCtx || hotelCtx.membership.role === "OWNER";

    let hrGuideSteps: GuideStep[] = [];
    let hrShareActions: GuideShareAction[] = [];
    const canDispatch = Boolean(hotelCtx?.can("AGENCIES"));
    if (hotelCtx) {
      const canTeam = hotelCtx.can("TEAM");
      const canCheckin = hotelCtx.can("CHECKIN");
      const [membersCount, joinCode, orgShifts, checkedInAnyCount] = await Promise.all([
        prisma.membership.count({ where: { orgId: hotelCtx.org.id } }),
        ensureOrgJoinCode(hotelCtx.org.id),
        prisma.shift.findMany({
          where: { orgId: hotelCtx.org.id },
          select: { status: true, hiredCount: true },
          take: 50,
        }),
        prisma.application.count({
          where: {
            shift: { orgId: hotelCtx.org.id },
            OR: [{ checkedInAt: { not: null } }, { supervisorConfirmedAt: { not: null } }],
          },
        }),
      ]);
      const hasPublishedShifts = orgShifts.some((s) => s.status === "OPEN" || s.status === "CLOSED");
      const hasAnyRequests = orgShifts.length > 0;
      const hasHired = orgShifts.some((s) => s.hiredCount > 0);

      hrGuideSteps = canDispatch
        ? [
            {
              id: "org-profile",
              title: "Заполните адрес и реквизиты объекта",
              description:
                "Адрес нужен для подбора ближайших сотрудников, а ИНН и КПП — для выгрузки табеля 1С и УПД Диадок.",
              done: Boolean(hotelCtx.org.address && hotelCtx.org.inn),
              ...(canTeam ? { href: "/hr/settings?tab=requisites", ctaLabel: "Реквизиты" } : {}),
            },
            {
              id: "invite-team",
              title: "Пригласите супервайзеров и СБ",
              description:
                "Пригласите коллег по email или ссылке. Агентства регистрируются самостоятельно и сразу увидят ваши смены.",
              done: membersCount > 1,
              ...(canTeam ? { href: "/hr/settings?tab=team", ctaLabel: "Команда" } : {}),
            },
            {
              id: "create-shift",
              title: "Опубликуйте первую смену",
              description:
                "Все независимые HR-агентства и свободные исполнители рядом увидят заявку и начнут подавать кандидатов.",
              done: hasPublishedShifts,
              href: "/hr/shifts/new",
              ctaLabel: "Создать смену",
            },
            {
              id: "checkin-1c",
              title: "Подтвердите выход и выгрузите табель",
              description:
                "Супервайзер отмечает приход/уход в 1 клик, после чего часы автоматически попадают в табель 1С и УПД.",
              done: checkedInAnyCount > 0,
              href: canCheckin ? "/hr/checkin" : "/hr/timesheet",
              ctaLabel: canCheckin ? "К чекину" : "К табелю",
            },
          ]
        : [
            {
              id: "sup-request",
              title: "Создайте запрос на персонал",
              description:
                "Укажите подразделение, должность, дату и количество человек — запрос уйдёт HR на проверку ставки.",
              done: hasAnyRequests,
              href: "/hr/shifts/new",
              ctaLabel: "Запросить смену",
            },
            {
              id: "sup-candidates",
              title: "Дождитесь подтверждения кандидатов",
              description:
                "HR отправит смену агентствам и утвердит проверенных СБ кандидатов — состав появится в таблице и расписании.",
              done: hasHired,
            },
            {
              id: "sup-checkin",
              title: "Отметьте выход и оцените работу",
              description:
                "На чекине нажмите «Пришёл», после смены подтвердите фактические часы и поставьте оценку (1–5).",
              done: checkedInAnyCount > 0,
              href: "/hr/checkin",
              ctaLabel: "Открыть чекин",
            },
          ];

      hrShareActions = canDispatch
        ? [
            {
              label: "Код для команды",
              value: joinCode,
              hint: "Сотрудники вводят этот код при входе или в переключателе организаций",
            },
          ]
        : [];
    }

    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
        <div>
          <h1 className="text-3xl font-bold mb-1">Профиль</h1>
          <p className="text-ink-500 text-sm">
            {isOwner
              ? "Эти данные соискатели видят в ваших сменах"
              : `Личные контакты и пароль для входа (${hotelCtx?.org.name ?? "отель"})`}
          </p>
        </div>

        {searchParams.saved === "1" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
            Профиль сохранён.
          </div>
        )}
        <VerifyBanner status={searchParams.verify} />

        {hotelCtx && hrGuideSteps.length > 0 && (
          <OnboardingGuide
            storageKey={`hr-${hotelCtx.org.id}-${canDispatch ? "hr" : "sup"}`}
            badge={canDispatch ? "Инструкция по старту · Отель / ресторан" : "Инструкция супервайзера"}
            title={
              canDispatch
                ? "С чего начать работу в Horeca.tech"
                : "Как работать со сменами вашего подразделения"
            }
            subtitle={
              canDispatch
                ? "Четыре шага, чтобы подключить команду, привлечь HR-агентства и автоматизировать табель."
                : "Простой цикл: запросили персонал → получили состав → отметили выход на чекине."
            }
            steps={hrGuideSteps}
            shareActions={hrShareActions}
            defaultCollapsed
            compactGrid
          />
        )}

        {searchParams.welcome === "1" && (
          <WelcomeChecklist
            hasPassword={Boolean(user.passwordHash)}
            needsPhoto={false}
            hasPhoto
            nextHref="/hr"
            nextLabel="В кабинет"
          />
        )}

        {isOwner ? (
          <form action={saveHrOnboarding} className="card space-y-4">
            <h2 className="section-title mb-1">Данные работодателя</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Ваше имя</label>
                <input name="name" className="input" defaultValue={user.name ?? ""} required />
              </div>
              <div>
                <label className="label">Телефон (необязательно)</label>
                <PhoneInput name="phone" defaultValue={user.phone} required={false} />
              </div>
            </div>
            <div>
              <label className="label">Название отеля или ресторана</label>
              <input name="hotelName" className="input" defaultValue={hotelCtx?.org.name ?? user.hrProfile?.hotelName ?? ""} required />
            </div>
            <div>
              <label className="label">Адрес объекта</label>
              <AddressAutocomplete
                name="address"
                latName="lat"
                lngName="lng"
                cityName="city"
                defaultValue={hotelCtx?.org.address ?? user.hrProfile?.address ?? ""}
                defaultCity={hotelCtx?.org.city ?? user.hrProfile?.city ?? ""}
                defaultLat={hotelCtx?.org.lat ?? null}
                defaultLng={hotelCtx?.org.lng ?? null}
                placeholder="Город, улица и дом (например: г Москва, ул Тверская, д 1)"
                required
              />
              <p className="text-xs text-ink-500 mt-1.5">
                Город и координаты определяются из адреса автоматически и подставляются в новые смены.
              </p>
            </div>
            <button className="btn-primary">Сохранить</button>
          </form>
        ) : (
          <form action={saveStaffProfile} className="card space-y-4">
            <h2 className="section-title mb-1">Личные данные сотрудника</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Ваше имя</label>
                <input name="name" className="input" defaultValue={user.name ?? ""} required />
              </div>
              <div>
                <label className="label">Телефон (необязательно)</label>
                <PhoneInput name="phone" defaultValue={user.phone} required={false} />
              </div>
            </div>
            <button className="btn-primary">Сохранить</button>
          </form>
        )}

        <MessengerConnectCard
          userId={user.id}
          telegramId={user.telegramId}
          telegramUsername={user.telegramUsername}
          maxUserId={user.maxUserId}
          maxUsername={user.maxUsername}
        />

        <EmailEditor
          email={user.email}
          pendingEmail={user.pendingEmail}
          status={searchParams.emailStatus}
        />
        <PasswordSection
          hasPassword={Boolean(user.passwordHash)}
          status={searchParams.password}
          returnTo="/profile"
        />

        {hotelCtx && (
          <section id="tariff-section" className="card space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="section-title">Тариф — {hotelCtx.org.name}</h2>
                <p className="text-xs text-black/55 mt-0.5">
                  Базовые функции платформы — смены, допуски, чекин, сверка 1С/УПД и аналитика — сейчас доступны бесплатно.
                </p>
              </div>
              <span className={hotelCtx.isPremium ? "badge-success" : "badge-neutral"}>
                {hotelCtx.isPremium ? "Premium" : "Базовый (0 ₽/мес)"}
              </span>
            </div>

            {searchParams.saved === "tariff" && (
              <div className="rounded-2xl bg-[#ECFCCB] px-3.5 py-2.5 text-xs text-[#3F6212]">
                Тариф организации обновлён.
              </div>
            )}
            {searchParams.saved === "tariff_request" && (
              <div className="rounded-2xl bg-[#EEF2FF] px-3.5 py-2.5 text-xs text-[#3730A3]">
                Подключение тарифа Premium выполняется через поддержку Horeca.tech — обратитесь к вашему менеджеру.
              </div>
            )}

            {(hotelCtx.membership.role === "OWNER" || hotelCtx.membership.role === "ADMIN") ? (
              <form action={updateOrgPlan} className="space-y-3">
                <select name="plan" defaultValue={hotelCtx.org.plan} className="input">
                  <option value="FREE">Базовый (0 ₽/мес — смены, допуски, чекин, сверка 1С/УПД, аналитика)</option>
                  <option value="PREMIUM">Premium (расширенные лимиты, приоритетная поддержка и интеграции)</option>
                </select>
                <button className="btn-secondary !py-2 !px-4 text-xs">Сохранить тариф</button>
              </form>
            ) : (
              <p className="text-xs text-black/50">
                Сменить тариф может владелец или администратор организации.
              </p>
            )}
          </section>
        )}
      </div>
    );
  }

  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });
  const skills = await prisma.workerSkill.findMany({ where: { workerId: user.id } });
  const documents = await prisma.document.findMany({
    where: { workerId: user.id },
    orderBy: { createdAt: "desc" },
  });
  const agencies = (await representingAgencies([user.id])).get(user.id) ?? [];
  const pendingAgencyRequests = await prisma.representation.findMany({
    where: { workerId: user.id, status: "PENDING" },
    include: { agency: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  });
  const consented = await hasConsent(user.id);

  const kindLabel: Record<string, string> = {
    PASSPORT: "Паспорт",
    MED_BOOK: "Медкнижка",
    OTHER: "Другое",
  };
  const wp = user.workerProfile;
  const workerTaxStatus: WorkerTaxStatus =
    wp?.taxStatus === "IP" ? "IP" : wp?.taxStatus === "IP_NPD" ? "IP_NPD" : "NPD";
  const workerPayoutMethod: WorkerPayoutMethod =
    workerTaxStatus === "IP" || wp?.payoutMethod === "BANK_ACCOUNT" ? "BANK_ACCOUNT" : "SBP";
  const payoutCheck = checkWorkerPayoutRequisites({
    fullName: user.name,
    inn: wp?.inn,
    birthDate: wp?.birthDate,
    passportSeries: wp?.passportSeries,
    passportNumber: wp?.passportNumber,
    npdStatus: wp?.npdStatus,
    taxStatus: workerTaxStatus,
    payoutMethod: wp?.payoutMethod,
    payoutPhone: wp?.payoutPhone,
    payoutBankName: wp?.payoutBankName,
    payoutBankAccount: wp?.payoutBankAccount,
    payoutBankBik: wp?.payoutBankBik,
  });

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
      <div>
        <h1 className="text-3xl font-bold mb-1">Мой профиль</h1>
        <p className="text-ink-500 text-sm">Эти данные увидит работодатель в вашем отклике</p>
      </div>

      {searchParams.saved === "1" && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm ${
            searchParams.jump === "fail"
              ? "bg-[#FEF3C7] text-[#92400E]"
              : "bg-[#ECFCCB] text-[#3F6212]"
          }`}
        >
          {searchParams.jump === "ok" && user.workerProfile?.jumpContractorId ? (
            <>
              Профиль сохранён · <b>Jump.Finance пройден, можете получать автовыплаты</b>
              {user.workerProfile.npdStatus === "ACTIVE" ? " (статус НПД активен)." : "."}
            </>
          ) : searchParams.jump === "fail" ? (
            <>
              Профиль сохранён, но Jump.Finance не прошёл:{" "}
              <b>{searchParams.jumpMsg || "проверьте ФИО, ИНН и телефон."}</b>
            </>
          ) : (
            "Профиль сохранён."
          )}
        </div>
      )}
      <VerifyBanner status={searchParams.verify} />
      {searchParams.agency === "accepted" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
          Согласие на обработку ПДн (152-ФЗ) подтверждено — HR-агентство добавлено в ваш профиль.
        </div>
      )}
      {searchParams.agency === "declined" && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-black/70">
          Запрос от HR-агентства отклонён.
        </div>
      )}
      {searchParams.error === "consent" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          Чтобы сохранить профиль, отметьте согласие на обработку персональных данных ниже.
        </div>
      )}

      {pendingAgencyRequests.length > 0 && (
        <section className="card border-[#C7D2FE] bg-[#EEF2FF]/60 space-y-3">
          <div>
            <h2 className="section-title mb-1">
              Запрос от HR-агентства · Согласие на обработку ПДн (152-ФЗ)
            </h2>
            <p className="text-xs text-ink-600 leading-relaxed">
              Нажимая «Дать согласие и принять», вы подтверждаете согласие на обработку и передачу
              ваших персональных данных (ФИО, контакты, паспорт, медкнижка) агентству и отелям по{" "}
              <a href="/privacy" target="_blank" className="underline font-medium">
                152-ФЗ
              </a>{" "}
              для подачи на смены. Отозвать доступ можно в любой момент.
            </p>
          </div>
          <ul className="space-y-2">
            {pendingAgencyRequests.map((req) => (
              <li
                key={req.agencyId}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-black/[0.08]"
              >
                <div className="font-medium text-sm text-ink-900">{req.agency.name}</div>
                <div className="flex items-center gap-2">
                  <form action={acceptAgencyRepresentation}>
                    <input type="hidden" name="agencyId" value={req.agencyId} />
                    <button className="btn-primary !py-1.5 !px-4 text-xs">
                      Дать согласие и принять
                    </button>
                  </form>
                  <form action={declineAgencyRepresentation}>
                    <input type="hidden" name="agencyId" value={req.agencyId} />
                    <button className="btn-secondary !py-1.5 !px-3 text-xs">Отклонить</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {searchParams.welcome === "1" && (
        <WelcomeChecklist
          hasPassword={Boolean(user.passwordHash)}
          needsPhoto
          hasPhoto={Boolean(user.workerProfile?.photoUrl)}
          nextHref="/feed"
          nextLabel="К сменам"
        />
      )}

      <section className="card">
        <h2 className="section-title mb-5">Фото</h2>
        {searchParams.need === "photo" && (
          <p className="text-sm text-red-600 mb-3">
            Чтобы откликаться на смены, добавьте фото. Заказчик нанимает
            человека, а не строку, — по безликим откликам он просто не выбирает.
          </p>
        )}
        {searchParams.photo === "ok" && (
          <p className="text-sm text-emerald-600 mb-3">Фото сохранено</p>
        )}
        {searchParams.photoError && (
          <p className="text-sm text-red-600 mb-3">{searchParams.photoError}</p>
        )}
        <div className="flex items-center gap-4 flex-wrap">
          <WorkerPhoto url={user.workerProfile?.photoUrl} name={user.name} size="lg" />
          <form
            action="/api/worker-photo"
            method="post"
            encType="multipart/form-data"
            className="flex flex-wrap items-center gap-3"
          >
            <input type="file" name="file" accept="image/*" required className="text-sm" />
            <button className="btn-secondary">
              {user.workerProfile?.photoUrl ? "Заменить фото" : "Загрузить фото"}
            </button>
          </form>
        </div>
        <p className="text-xs text-ink-500 mt-3">
          Обычное фото лица, как на пропуск. До 8 МБ.
        </p>
      </section>

      <WorkerPersonalDataCard
        defaultCollapsed={
          searchParams.edit !== "1" &&
          searchParams.error !== "consent" &&
          Boolean(
            searchParams.saved === "1" ||
              (user.name?.trim() && user.phone?.trim() && user.workerProfile?.inn),
          )
        }
        savedSignal={
          searchParams.saved === "1" ? searchParams.savedAt || "1" : null
        }
        jumpNotice={{
          status:
            searchParams.jump === "ok"
              ? "ok"
              : searchParams.jump === "fail"
                ? "fail"
                : null,
          message: searchParams.jumpMsg ?? null,
        }}
        summary={{
          fullName: user.name ?? "",
          phone: user.phone ?? null,
          city: user.workerProfile?.city ?? null,
          homeAddress: user.workerProfile?.homeAddress ?? null,
          inn: user.workerProfile?.inn ?? null,
          birthDate: user.workerProfile?.birthDate ?? null,
          passportMasked:
            user.workerProfile?.passportSeries && user.workerProfile?.passportNumber
              ? `${user.workerProfile.passportSeries} •••${user.workerProfile.passportNumber.slice(-3)}`
              : null,
          taxStatus: user.workerProfile?.taxStatus ?? null,
          npdStatus: user.workerProfile?.npdStatus ?? null,
          jumpContractorId: user.workerProfile?.jumpContractorId ?? null,
          payoutReady: payoutCheck.ready,
          payoutMissing: payoutCheck.missing,
          payoutSummary: payoutCheck.summary,
          skillsSummary: skills.map((s) => {
            const posName = positions.find((p) => p.id === s.positionId)?.name ?? "";
            const gLabel = gradeMeta(s.grade)?.label;
            return gLabel ? `${posName} (${gLabel})` : posName;
          }).filter(Boolean),
        }}
      >
        <form action={saveWorkerOnboarding} className="space-y-5">
          <input type="hidden" name="fromProfile" value="1" />
          <div className="space-y-1">
            <div className="text-sm font-semibold text-[#111111]">
              Контакты и локация
            </div>
            <p className="text-xs text-black/55">
              Видит отель в отклике — нужны для связи, пропуска на объект и подбора ближайших смен.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">ФИО полностью</label>
              <input
                name="name"
                className="input"
                defaultValue={user.name ?? ""}
                placeholder="Иванова Мария Александровна"
                required
              />
              <p className="text-[11px] text-ink-400 mt-1">
                Как в паспорте — нужно для пропуска на объект и выплат через Jump.Finance
              </p>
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
              Нужен для умного подбора смен рядом с домом — отели и агентства видят расстояние до объекта.
            </p>
          </div>
          <div className="space-y-2 pt-2 border-t border-black/[0.06]">
            <div>
              <div className="text-sm font-semibold text-[#111111]">
                Паспорт и ИНН
              </div>
              <p className="text-xs text-black/55">
                Нужны службе безопасности отеля для допуска на смену и Jump.Finance для проверки статуса СЗ / ИП.
              </p>
            </div>
            <WorkerPassportFields
              defaultInn={user.workerProfile?.inn}
              defaultBirthDate={user.workerProfile?.birthDate}
              defaultPassportSeries={user.workerProfile?.passportSeries}
              defaultPassportNumber={user.workerProfile?.passportNumber}
              defaultMedBookNumber={user.workerProfile?.medBookNumber}
            />
          </div>

          <WorkerPayoutFields
            initialTaxStatus={workerTaxStatus}
            initialMethod={workerPayoutMethod}
            initialPhone={wp?.payoutPhone ?? user.phone ?? ""}
            initialBankName={wp?.payoutBankName ?? "Т-Банк (Тинькофф)"}
            initialBankAccount={wp?.payoutBankAccount ?? ""}
            initialBankBik={wp?.payoutBankBik ?? ""}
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
          <WorkerSkillsField
            positions={positions}
            initialSkills={skills.map((s) => ({ positionId: s.positionId, grade: s.grade }))}
          />
          {!consented && (
            <label className="flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900 cursor-pointer">
              <input type="checkbox" name="consent" value="1" required className="accent-ink-900 mt-0.5" />
              <span>
                Согласен на обработку персональных данных согласно{" "}
                <a href="/privacy" target="_blank" className="underline font-medium">
                  Политике конфиденциальности
                </a>
                .
              </span>
            </label>
          )}
          <button className="btn-primary !py-2.5">Сохранить</button>
        </form>
      </WorkerPersonalDataCard>

      {agencies.length > 0 && (
        <section className="card">
          <h2 className="section-title mb-5">Кто вас представляет</h2>
          <ul className="space-y-2">
            {agencies.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border border-ink-200/70">
                <div className="font-medium text-sm text-ink-900">{a.name}</div>
                <form action={revokeMyRepresentation}>
                  <input type="hidden" name="agencyId" value={a.id} />
                  <button className="btn-danger-ghost !py-1.5 !px-3 text-sm">Отозвать</button>
                </form>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-500 mt-4">Отзыв не удаляет историю ваших смен.</p>
        </section>
      )}

      <section className="card">
        <h2 className="section-title mb-2">Документы</h2>
        <p className="text-sm text-ink-600 mb-5">
          Паспорт и медкнижка. Работодатель увидит их сразу в отклике.
        </p>

        {searchParams.doc === "ok" && (
          <div className="mb-4 rounded-xl bg-[#ECFCCB] px-3.5 py-2.5 text-sm text-[#3F6212]">
            Документ загружен.
          </div>
        )}
        {searchParams.docError && (
          <div className="mb-4 rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-sm text-[#9F1239]">
            {searchParams.docError}
          </div>
        )}

        {consented ? (
          <form
            action="/api/documents"
            method="post"
            encType="multipart/form-data"
            className="space-y-4 mb-6 p-4 sm:p-5 rounded-2xl bg-[#F4F4F5]/70 border border-black/[0.06]"
          >
            <div className="grid sm:grid-cols-2 gap-3.5 items-start">
              <div>
                <label className="label">Тип документа</label>
                <select name="kind" className="input bg-white">
                  <option value="PASSPORT">Паспорт</option>
                  <option value="MED_BOOK">Медкнижка</option>
                  <option value="OTHER">Другое</option>
                </select>
              </div>
              <div>
                <label className="label">
                  Действует до{" "}
                  <span className="font-normal text-black/45">(для медкнижки)</span>
                </label>
                <input type="date" name="expiresAt" className="input bg-white" />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 min-w-0">
                <label className="label">Файл (фото или PDF)</label>
                <input
                  type="file"
                  name="file"
                  required
                  className="input bg-white !py-2 text-xs file:mr-3 file:py-1 file:px-3 file:rounded-full file:border-0 file:bg-black/[0.07] file:text-[#111111] file:text-xs file:font-medium hover:file:bg-black/[0.12] cursor-pointer"
                />
              </div>
              <button className="btn-primary !py-2.5 !px-5 shrink-0">
                <Upload className="w-4 h-4" />
                Загрузить
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-start gap-3 mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200">
            <Lock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-sm text-amber-800">
              Чтобы загружать документы, нужно принять условия обработки
              персональных данных.{" "}
              <a href="/onboarding/worker" className="underline">
                Сделать это можно здесь
              </a>.
            </p>
          </div>
        )}

        {documents.length === 0 ? (
          <p className="text-sm text-ink-500 text-center py-6">Документы не загружены</p>
        ) : (
          <ul className="space-y-2">
            {documents.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border border-ink-200/70 hover:border-ink-300 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="w-5 h-5 text-ink-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-ink-900">{kindLabel[d.kind] ?? d.kind}</div>
                    <div className="text-xs text-ink-500 truncate">{d.filename}</div>
                    <div className="text-xs text-ink-500 flex flex-wrap gap-x-2">
                      {d.expiresAt && <span>до {d.expiresAt.toLocaleDateString("ru-RU")}</span>}
                      {d.uploadedById && d.uploadedById !== d.workerId && (
                        <span>загружено агентством</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <a href={d.url} target="_blank" className="btn-ghost !py-1.5 !px-2" title="Открыть">
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <form action={deleteDocument}>
                    <input type="hidden" name="id" value={d.id} />
                    <button className="btn-danger-ghost !py-1.5 !px-2" title="Удалить">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <MessengerConnectCard
        userId={user.id}
        telegramId={user.telegramId}
        telegramUsername={user.telegramUsername}
        maxUserId={user.maxUserId}
        maxUsername={user.maxUsername}
      />

      <EmailEditor
        email={user.email}
        pendingEmail={user.pendingEmail}
        status={searchParams.emailStatus}
      />

      <PasswordSection hasPassword={Boolean(user.passwordHash)} status={searchParams.password} />
    </div>
  );
}

function VerifyBanner({ status }: { status?: string }) {
  if (!status) return null;
  if (status === "sent") {
    return (
      <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
        Письмо для подтверждения почты отправлено — проверьте «Входящие» и «Спам».
      </div>
    );
  }
  if (status === "rate" || status === "wait") {
    return (
      <div className="rounded-2xl bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E]">
        Письмо уже отправлялось недавно — подождите пару минут перед повторной отправкой.
      </div>
    );
  }
  if (status === "failed") {
    return (
      <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
        Не удалось отправить письмо подтверждения. Попробуйте ещё раз чуть позже.
      </div>
    );
  }
  return null;
}

function EmailEditor({
  email,
  pendingEmail,
  status,
}: {
  email: string;
  pendingEmail?: string | null;
  status?: string;
}) {
  return (
    <section id="email-section" className="card space-y-3 scroll-mt-24">
      <div>
        <h2 className="section-title">Почта (логин)</h2>
        <p className="text-xs text-black/55 mt-0.5">
          На эту почту приходят уведомления и ссылки для входа. Текущий адрес сохраняется, пока вы не перейдёте по ссылке подтверждения на новом адресе.
        </p>
      </div>

      {status === "verified" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-3.5 py-2.5 text-xs text-[#3F6212]">
          Новый адрес <b>{email}</b> подтверждён и установлен как основной. Прочие сессии завершены.
        </div>
      )}
      {status === "pending" && pendingEmail && (
        <div className="rounded-2xl bg-[#EEF2FF] px-3.5 py-2.5 text-xs text-[#3730A3]">
          Мы отправили письмо подтверждения на <b>{pendingEmail}</b>. Перейдите по ссылке в письме, чтобы завершить смену почты.
        </div>
      )}
      {status === "cancelled" && (
        <div className="rounded-2xl bg-black/[0.05] px-3.5 py-2.5 text-xs text-black/65">
          Запрос на смену почты отменён.
        </div>
      )}
      {status === "updated" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-3.5 py-2.5 text-xs text-[#3F6212]">
          Почта обновлена на <b>{email}</b>. Мы отправили письмо для подтверждения на новый адрес.
        </div>
      )}
      {status === "taken" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
          Этот email уже используется другим аккаунтом.
        </div>
      )}
      {status === "invalid" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
          Введите корректный адрес электронной почты.
        </div>
      )}
      {status === "rate" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
          Слишком много запросов на смену почты. Попробуйте снова через час.
        </div>
      )}
      {status === "need_email_before_unlink" && (
        <div className="rounded-2xl bg-[#FEF3C7] px-3.5 py-2.5 text-xs text-[#92400E]">
          Сначала укажите и подтвердите реальную почту, чтобы не потерять доступ к аккаунту после отвязки мессенджера.
        </div>
      )}
      {status === "same" && (
        <div className="rounded-2xl bg-black/[0.05] px-3.5 py-2.5 text-xs text-black/60">
          Этот адрес уже указан в вашем профиле.
        </div>
      )}

      {pendingEmail && status !== "pending" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FEF3C7]/70 px-3.5 py-2.5 text-xs text-[#92400E]">
          <span>
            Ожидает подтверждения новый адрес: <b>{pendingEmail}</b>
          </span>
          <form action={cancelPendingEmail}>
            <button type="submit" className="underline font-medium hover:text-[#111111]">
              Отменить
            </button>
          </form>
        </div>
      )}

      <form action={updateUserEmail} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="email"
          name="email"
          required
          defaultValue={email}
          placeholder="you@hotel.ru"
          className="input flex-1"
        />
        <button type="submit" className="btn-secondary !py-2.5 !px-5 shrink-0">
          Сменить почту
        </button>
      </form>
    </section>
  );
}
