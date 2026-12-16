import { redirect } from "next/navigation";
import Link from "next/link";
import { Building2, CheckCircle2, Crown, Trash2, Users } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { assessAgencyPayoutRequisites } from "@/lib/domain/agency-requisites";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { PasswordSection } from "@/app/_components/PasswordSection";
import { MessengerConnectCard } from "@/app/_components/MessengerConnectCard";
import { AgencyAccessPanel } from "./AgencyAccessPanel";
import { AgencyRequisitesForm } from "./AgencyRequisitesForm";
import {
  removeAgencyTeamMember,
  transferAgencyOwnership,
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

        <AgencyRequisitesForm
          canManage={canManage}
          initialReady={requisitesStatus.ready}
          initialSummary={requisitesStatus.summary}
          org={{
            name: org.name,
            legalName: org.legalName,
            inn: org.inn,
            kpp: org.kpp,
            vatRate: org.vatRate,
            edoId: org.edoId,
            city: org.city,
            address: org.address,
            bankAccount: org.bankAccount,
            bankBik: org.bankBik,
            bankCorrAccount: org.bankCorrAccount,
            bankName: org.bankName,
          }}
        />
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
