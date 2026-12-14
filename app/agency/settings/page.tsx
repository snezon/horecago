import { redirect } from "next/navigation";
import Link from "next/link";
import { Building2, CheckCircle2, Crown, Landmark, Trash2, Users } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { assessAgencyPayoutRequisites } from "@/lib/domain/agency-requisites";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { PasswordSection } from "@/app/_components/PasswordSection";
import { MessengerConnectCard } from "@/app/_components/MessengerConnectCard";
import { CitySelect } from "@/app/_components/CitySelect";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { AgencyAccessPanel } from "./AgencyAccessPanel";
import {
  removeAgencyTeamMember,
  transferAgencyOwnership,
  updateAgencyRequisites,
} from "./actions";
import { ConfirmForm } from "@/components/ui/ConfirmForm";

export const dynamic = "force-dynamic";

export default async function AgencySettingsPage({
  searchParams,
}: {
  searchParams: { saved?: string; transferred?: string; password?: string; error?: string; verify?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const [org, myMembership, joinCode, members, rawInvites, joinRequests] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: agencyId } },
    }),
    ensureOrgJoinCode(agencyId),
    prisma.membership.findMany({
      where: { orgId: agencyId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.orgInvite.findMany({
      where: { orgId: agencyId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.orgJoinRequest.findMany({
      where: { orgId: agencyId, status: "PENDING" },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  if (!org) redirect("/onboarding/agency");
  const isOwner = myMembership?.role === "OWNER";
  const canManage = isOwner || myMembership?.role === "ADMIN";
  const invites = rawInvites.filter((i) => i.usedCount < i.maxUses);
  const requisitesStatus = assessAgencyPayoutRequisites(org);

  const errorMessages: Record<string, string> = {
    owner_only: "Это действие доступно только владельцу или администратору агентства.",
    invalid_inn: "Проверьте ИНН — он должен содержать 10 цифр (ООО/юрлицо) или 12 цифр (ИП) с корректной контрольной суммой ФНС.",
    invalid_kpp: "Проверьте КПП — он должен содержать ровно 9 цифр (для ИП поле оставьте пустым).",
    invalid_bank_account: "Проверьте расчётный счёт — он должен содержать ровно 20 цифр.",
    invalid_bik: "Проверьте БИК банка — он должен содержать ровно 9 цифр и начинаться с 04.",
    invalid_corr_account: "Проверьте корреспондентский счёт — он должен содержать ровно 20 цифр и начинаться с 30101.",
  };
  const pageError = searchParams.error ? errorMessages[searchParams.error] : undefined;

  const appUrl = process.env.APP_URL || "https://horecago.tech";

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-light text-black/45 mb-1.5">
          HR-агентство · {org.name}
        </p>
        <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
          Настройки агентства
        </h1>
        <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
          Юридические и банковские реквизиты для автоматических выплат через API Т-Банка и УПД 5.03, команда и безопасность аккаунта.
        </p>
      </div>

      {searchParams.verify === "sent" && (
        <div className="rounded-[18px] bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
          Письмо для подтверждения почты отправлено — проверьте «Входящие» и «Спам».
        </div>
      )}
      {(searchParams.verify === "wait" || searchParams.verify === "rate") && (
        <div className="rounded-[18px] bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E]">
          Письмо уже отправлялось недавно — подождите пару минут перед повторной отправкой.
        </div>
      )}

      {searchParams.saved === "1" && (
        <div className="rounded-[18px] bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {requisitesStatus.ready
                ? "Реквизиты сохранены — автоматические выплаты по API Т-Банка и подача сотрудников на смены открыты."
                : "Реквизиты сохранены. Заполните оставшиеся обязательные поля ниже, чтобы открыть подачу сотрудников на смены."}
            </span>
          </span>
          {requisitesStatus.ready && (
            <Link
              href="/agency/shifts"
              className="inline-flex items-center rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              Перейти к сменам
            </Link>
          )}
        </div>
      )}
      {searchParams.saved === "team" && (
        <div className="rounded-[18px] bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Изменения в команде сохранены.</span>
        </div>
      )}
      {searchParams.transferred === "1" && (
        <div className="rounded-[18px] bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Права владельца переданы. Вы переведены в роль Администратора с полным доступом к команде.</span>
        </div>
      )}
      {searchParams.error === "owner_only" && pageError && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-[#111111] flex items-center gap-2.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#111111] shrink-0" aria-hidden="true" />
          <span>{pageError}</span>
        </div>
      )}

      {/* Реквизиты для автоматических выплат (Т-Банк Бизнес API) и УПД */}
      <section
        id="requisites"
        className="scroll-mt-24 rounded-[24px] bg-white border border-black/[0.08] p-5 sm:p-6 shadow-[0_8px_28px_rgba(0,0,0,0.04)] space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#5250F7]" />
            <h2 className="text-lg font-medium text-[#111111]">
              Реквизиты для выплат (Т-Банк API) и УПД 5.03
            </h2>
          </div>
          {requisitesStatus.ready ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Готово к выплатам
            </span>
          ) : (
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#F4F4F5] text-black/60 text-xs font-medium">
              Не заполнены
            </span>
          )}
        </div>

        {pageError && searchParams.error !== "owner_only" && (
          <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-xs sm:text-sm text-[#111111] flex items-center gap-2.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#111111] shrink-0" aria-hidden="true" />
            <span>{pageError}</span>
          </div>
        )}

        {!requisitesStatus.ready && (
          <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-xs text-black/65 leading-relaxed">
            Чтобы предлагать сотрудников на смены отелей и получать автоматические выплаты по API Т-Банка,
            укажите: <span className="font-medium text-[#111111]">{requisitesStatus.missing.join(", ")}</span>.
          </div>
        )}

        <form action={updateAgencyRequisites} className="space-y-5">
          <div className="space-y-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
              1. Юридическое лицо или ИП
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Название агентства (видят отели) *
                </label>
                <input name="name" defaultValue={org.name} required className="input !text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Полное юридическое наименование *
                </label>
                <input
                  name="legalName"
                  defaultValue={org.legalName ?? ""}
                  required
                  placeholder="ООО «ПрофСтафф» или ИП Иванов Иван Иванович"
                  className="input !text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  ИНН (10 цифр ООО / 12 ИП) *
                </label>
                <input
                  name="inn"
                  inputMode="numeric"
                  maxLength={12}
                  required
                  defaultValue={org.inn ?? ""}
                  placeholder="7701234567"
                  className="input !text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  КПП (9 цифр, для ООО обязательно)
                </label>
                <input
                  name="kpp"
                  inputMode="numeric"
                  maxLength={9}
                  defaultValue={org.kpp ?? ""}
                  placeholder="770101001 (для ИП пусто)"
                  className="input !text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Режим НДС (для назначения платежа) *
                </label>
                <select
                  name="vatRate"
                  defaultValue={String(org.vatRate ?? 0)}
                  className="input !text-sm"
                >
                  <option value="0">Без НДС (УСН)</option>
                  <option value="5">НДС 5% (УСН)</option>
                  <option value="7">НДС 7% (УСН)</option>
                  <option value="20">НДС 20% (ОСНО)</option>
                  <option value="22">НДС 22% (ОСНО)</option>
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  ID ЭДО (Диадок / СБИС)
                </label>
                <input
                  name="edoId"
                  defaultValue={org.edoId ?? ""}
                  placeholder="2BM-..."
                  className="input !text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">Город</label>
                <CitySelect
                  name="city"
                  label={null}
                  defaultValue={org.city ?? "Москва"}
                  placeholder="Москва"
                  inputClassName="input !text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Юридический / офисный адрес
                </label>
                <AddressAutocomplete
                  name="address"
                  latName=""
                  lngName=""
                  city={org.city ?? undefined}
                  defaultValue={org.address ?? ""}
                  placeholder="г. Москва, ул. Тверская, д. 1"
                  inputClassName="input !text-sm"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3.5 pt-4 border-t border-black/[0.06]">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-black/45">
              <Landmark className="w-3.5 h-3.5 text-[#5250F7]" />
              <span>2. Банковский счёт для автоматических выплат (Т-Банк Бизнес API)</span>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Расчётный счёт (20 цифр) *
                </label>
                <input
                  name="bankAccount"
                  inputMode="numeric"
                  maxLength={20}
                  required
                  defaultValue={org.bankAccount ?? ""}
                  placeholder="40702810000000000000"
                  className="input !text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  БИК банка (9 цифр) *
                </label>
                <input
                  name="bankBik"
                  inputMode="numeric"
                  maxLength={9}
                  required
                  defaultValue={org.bankBik ?? ""}
                  placeholder="044525974"
                  className="input !text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Корреспондентский счёт (20 цифр) *
                </label>
                <input
                  name="bankCorrAccount"
                  inputMode="numeric"
                  maxLength={20}
                  required
                  defaultValue={org.bankCorrAccount ?? ""}
                  placeholder="30101810145250000974"
                  className="input !text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Наименование банка *
                </label>
                <input
                  name="bankName"
                  required
                  defaultValue={org.bankName ?? ""}
                  placeholder="АО «ТБанк»"
                  className="input !text-sm"
                />
              </div>
            </div>
          </div>

          {canManage ? (
            <div className="pt-1">
              <button
                type="submit"
                className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-6 py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
              >
                Сохранить реквизиты
              </button>
            </div>
          ) : (
            <p className="text-xs text-black/45">
              Изменять реквизиты и управлять доступом команды может владелец или администратор агентства.
            </p>
          )}
        </form>
      </section>

      {/* Команда, код организации и инвайт-ссылки */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-[#5250F7]" />
          <h2 className="text-lg font-medium text-[#111111]">Команда агентства и приглашения</h2>
        </div>

        {canManage && (
          <AgencyAccessPanel
            joinCode={joinCode}
            appUrl={appUrl}
            joinRequests={joinRequests.map((r) => ({
              id: r.id,
              userId: r.userId,
              userName: r.user.name || r.user.email,
              userEmail: r.user.email,
              note: r.note,
              createdAtLabel: r.createdAt.toLocaleDateString("ru-RU", {
                day: "numeric",
                month: "short",
              }),
            }))}
            invites={invites.map((i) => ({
              id: i.id,
              token: i.token,
              roleLabel:
                i.role === "OWNER"
                  ? "Владелец"
                  : i.role === "ADMIN"
                    ? "Администратор"
                    : "Менеджер / рекрутер",
              department: i.department,
              usedCount: i.usedCount,
              maxUses: i.maxUses,
              expiresAtLabel: i.expiresAt.toLocaleDateString("ru-RU", {
                day: "numeric",
                month: "short",
              }),
            }))}
          />
        )}

        {members.length > 0 && (
          <div className="rounded-[20px] bg-white border border-black/[0.08] overflow-hidden">
            <div className="bg-[#5250F7] px-5 py-2.5 text-[12px] font-medium text-white flex items-center justify-between">
              <span>Участники кабинета</span>
              <span>{members.length}</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {members.map((m) => (
                <div
                  key={`${m.userId}-${m.orgId}`}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#111111] truncate">
                      {m.user.name || m.user.email}
                      {m.userId === user.id && (
                        <span className="ml-2 text-[11px] font-normal text-black/45">(вы)</span>
                      )}
                    </div>
                    <div className="text-xs font-light text-black/50 truncate">
                      {m.user.email}
                      {m.department ? ` · ${m.department}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                      {m.role === "OWNER"
                        ? "Владелец"
                        : m.role === "ADMIN"
                          ? "Администратор"
                          : "Менеджер"}
                    </span>
                    {isOwner && m.userId !== user.id && m.role !== "OWNER" && (
                      <ConfirmForm
                        action={transferAgencyOwnership}
                        confirmMessage={`Передать права владельца агентства пользователю ${m.user.name || m.user.email}? Вы станете Администратором.`}
                        hiddenFields={{ targetUserId: m.userId }}
                        buttonClassName="inline-flex items-center gap-1 rounded-full border border-black/15 px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F4F5]"
                        buttonLabel={
                          <>
                            <Crown className="w-3 h-3 text-[#4F46E5]" />
                            Передать владение
                          </>
                        }
                      />
                    )}
                    {canManage &&
                      m.userId !== user.id &&
                      m.role !== "OWNER" &&
                      (m.role !== "ADMIN" || isOwner) && (
                        <ConfirmForm
                          action={removeAgencyTeamMember}
                          confirmMessage={`Удалить ${m.user.name || m.user.email} из команды агентства?`}
                          hiddenFields={{ userId: m.userId }}
                          buttonClassName="p-1.5 rounded-full text-black/40 hover:text-[#BE123C] hover:bg-[#FFF1F2]"
                          buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                        />
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Подключение Telegram и MAX для уведомлений о принятии кандидатов */}
      <MessengerConnectCard
        userId={user.id}
        telegramId={user.telegramId}
        telegramUsername={user.telegramUsername}
        maxUserId={user.maxUserId}
        maxUsername={user.maxUsername}
      />

      {/* Пароль для входа */}
      <PasswordSection
        hasPassword={Boolean(user.passwordHash)}
        status={searchParams.password}
      />
    </div>
  );
}
