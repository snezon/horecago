import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Building2,
  Users,
  Layers,
  SlidersHorizontal,
  Briefcase,
  Trash2,
  CheckCircle2,
  Circle,
  Crown,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getHotelContext,
  isHotelRequisitesComplete,
  PERMISSION_META,
  ROLE_PRESETS,
  parsePermissions,
} from "@/lib/domain/permissions";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { appUrl } from "@/lib/app-url";
import { OrgAccessPanel } from "./OrgAccessPanel";
import { RequisitesForm } from "./RequisitesForm";
import { PositionCatalogForm } from "./PositionCatalogForm";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import {
  updateMemberPermissions,
  removeTeamMember,
  transferOwnershipAction,
  createDepartment,
  deleteDepartment,
  upsertPositionGrade,
  deletePositionGrade,
} from "./actions";

export const dynamic = "force-dynamic";

type SettingsTab = "requisites" | "team" | "catalogs";

export default async function HotelSettingsPage({
  searchParams,
}: {
  searchParams: {
    tab?: string;
    invited?: string;
    saved?: string;
    transferred?: string;
    error?: string;
    reason?: string;
    next?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TEAM")) redirect("/hr");

  const [
    members,
    departments,
    grades,
    positions,
    joinCode,
    joinRequests,
    activeInvites,
    shiftsCount,
  ] = await Promise.all([
    prisma.membership.findMany({
      where: { orgId: ctx.org.id },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.department.findMany({
      where: { orgId: ctx.org.id },
      orderBy: { name: "asc" },
    }),
    prisma.positionGrade.findMany({
      where: { orgId: ctx.org.id },
      include: { position: true },
      orderBy: [{ positionId: "asc" }, { baseHourlyRate: "asc" }],
    }),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
    ensureOrgJoinCode(ctx.org.id),
    prisma.orgJoinRequest.findMany({
      where: { orgId: ctx.org.id, status: "PENDING" },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.orgInvite.findMany({
      where: { orgId: ctx.org.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.shift.count({ where: { orgId: ctx.org.id } }),
  ]);

  const roleLabels: Record<string, string> = {
    OWNER: "Владелец",
    ADMIN: "Администратор",
    MANAGER: "Менеджер / HR",
    SUPERVISOR: "Супервайзер",
  };
  const baseUrl = appUrl("/").toString().replace(/\/+$/, "");
  const amOwner = ctx.membership.role === "OWNER";
  const amOwnerOrAdmin = amOwner || ctx.membership.role === "ADMIN";

  const requisitesDone = isHotelRequisitesComplete(ctx.org);
  const safeNextUrl =
    searchParams.next &&
    searchParams.next.startsWith("/hr/shifts/new") &&
    !searchParams.next.startsWith("//")
      ? searchParams.next
      : undefined;
  const teamDone = members.length > 1;
  const shiftDone = shiftsCount > 0;
  const allSetupDone = requisitesDone && teamDone && shiftDone;

  const rawTab = searchParams.tab;
  const activeTab: SettingsTab =
    rawTab === "requisites" || rawTab === "team" || rawTab === "catalogs"
      ? rawTab
      : searchParams.invited || searchParams.transferred === "1"
        ? "team"
        : searchParams.saved === "position" || searchParams.error === "pos_exists"
          ? "catalogs"
          : !requisitesDone
            ? "requisites"
            : "team";

  const setupSteps = [
    {
      num: 1,
      title: "Реквизиты компании",
      subtitle: requisitesDone
        ? `ИНН ${ctx.org.inn} · сохранено`
        : "Юр. название, ИНН и адрес объекта",
      done: requisitesDone,
      href: "/hr/settings?tab=requisites",
    },
    {
      num: 2,
      title: "Команда отеля",
      subtitle: teamDone
        ? `В команде ${members.length} чел.`
        : "Пригласите HR, супервайзера или СБ",
      done: teamDone,
      href: "/hr/settings?tab=team",
    },
    {
      num: 3,
      title: "Первая смена",
      subtitle: shiftDone
        ? `Создано смен: ${shiftsCount}`
        : "Укажите, кто и когда нужен на объект",
      done: shiftDone,
      href: "/hr/shifts/new",
    },
  ];

  const tabs: { key: SettingsTab; label: string; count?: number }[] = [
    { key: "requisites", label: "Реквизиты" },
    { key: "team", label: "Команда", count: members.length },
    {
      key: "catalogs",
      label: "Справочники",
      count: departments.length + grades.length + positions.length,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wide text-black/45 mb-1">
          Настройка организации
        </div>
        <h1 className="text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-[#111111]">
          {ctx.org.name}
        </h1>
        <p className="text-sm font-light text-black/55 mt-1">
          Реквизиты компании, управление командой и единые справочники должностей, подразделений и грейдов.
        </p>
      </div>

      {/* Пошаговая навигация запуска отеля */}
      <section id="setup-guide" className="scroll-mt-24 space-y-3">
        {!allSetupDone && (
          <div className="grid sm:grid-cols-3 gap-2.5">
            {setupSteps.map((s) => (
              <Link key={s.num} href={s.href} className="block">
                <div
                  className={`rounded-2xl p-4 border transition-colors flex items-start gap-3 h-full ${
                    s.done
                      ? "bg-[#F4F4F5]/70 border-black/[0.06]"
                      : "bg-white border-black/[0.12] hover:border-[#4F46E5]"
                  }`}
                >
                  {s.done ? (
                    <CheckCircle2 className="w-5 h-5 text-[#4D7C0F] shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-5 h-5 text-[#4F46E5] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-black/45">
                      Шаг {s.num}
                    </div>
                    <div
                      className={`text-sm font-medium leading-snug ${
                        s.done ? "text-black/60" : "text-[#111111]"
                      }`}
                    >
                      {s.title}
                    </div>
                    <div className="text-xs font-light text-black/55 mt-0.5 leading-snug">
                      {s.subtitle}
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        {/* Баннеры подтверждения с понятным следующим шагом */}
        {searchParams.error === "owner_only" && (
          <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
            Передать права владельца или изменить роль владельца может только действующий владелец отеля.
          </div>
        )}
        {(searchParams.error === "verify_email" || searchParams.error === "verify_org") && (
          <div className="rounded-2xl bg-[#FEF3C7] border border-[#F59E0B]/25 px-4 py-3 text-sm text-[#92400E] flex items-center justify-between gap-3 flex-wrap">
            <span>
              Чтобы отправлять приглашения по email, подтвердите свою рабочую почту (письмо со ссылкой отправлено при регистрации) или используйте вкладку «Ссылка» / «Код организации».
            </span>
            <Link
              href="/profile#email-section"
              className="inline-flex items-center rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors shrink-0"
            >
              Подтвердить почту
            </Link>
          </div>
        )}
        {searchParams.error === "rate_limit" && (
          <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
            Слишком много приглашений за короткое время — попробуйте снова чуть позже или отправьте ссылку-приглашение.
          </div>
        )}
        {searchParams.error === "invalid_email" && (
          <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
            Укажите корректный рабочий email сотрудника.
          </div>
        )}
        {searchParams.error === "protected_role" && (
          <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
            Недостаточно прав для изменения этого аккаунта.
          </div>
        )}
        {searchParams.invited && (
          <div className="rounded-2xl bg-[#ECFCCB] border border-[#84CC16]/30 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-sm text-[#3F6212]">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-[#111111]">
                  Коллега добавлен — приглашение отправлено на {searchParams.invited}
                </div>
                <div className="text-xs text-[#3F6212]/90 mt-0.5">
                  Сотрудник получил письмо со ссылкой для входа в кабинет «{ctx.org.name}». Что делаем дальше?
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-7">
              {!requisitesDone ? (
                <Link
                  href="/hr/settings?tab=requisites"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Заполнить реквизиты компании
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              ) : !shiftDone ? (
                <Link
                  href="/hr/shifts/new"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Создать первую смену — кто нужен
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              ) : (
                <Link
                  href="/hr"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Перейти к сменам
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              )}
              <Link
                href="/hr/settings?tab=team"
                className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/15 text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
              >
                Добавить ещё коллегу
              </Link>
            </div>
          </div>
        )}

        {searchParams.saved === "requisites" && (
          <div className="rounded-2xl bg-[#ECFCCB] border border-[#84CC16]/30 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-sm text-[#3F6212]">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-[#111111]">
                  Реквизиты компании «{ctx.org.name}» сохранены
                </div>
                <div className="text-xs text-[#3F6212]/90 mt-0.5">
                  {!shiftDone
                    ? "Профиль компании готов — теперь можно опубликовать первую смену и указать, кто нужен на объект."
                    : "Данные обновлены и будут использоваться в табелях и закрывающих документах."}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-7">
              {!shiftDone ? (
                <Link
                  href="/hr/shifts/new"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Создать первую смену — кто нужен
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              ) : (
                <Link
                  href="/hr"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Перейти к сменам
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              )}
              {!teamDone && (
                <Link
                  href="/hr/settings?tab=team"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/15 text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
                >
                  Пригласить коллег в команду
                </Link>
              )}
            </div>
          </div>
        )}

        {searchParams.saved === "position" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center justify-between gap-3 flex-wrap">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Новая должность добавлена в справочник и сразу доступна при создании смен.
            </span>
            <Link
              href="/hr/shifts/new"
              className="inline-flex items-center gap-1 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
            >
              К созданию смены <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        )}

        {searchParams.saved === "permissions" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Права и роль сотрудника сохранены.</span>
          </div>
        )}

        {searchParams.saved === "department" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Справочник обновлён.</span>
          </div>
        )}

        {searchParams.transferred === "1" && (
          <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Права владельца переданы. Вы переведены в роль Администратора и сохраняете полный доступ к управлению командой.
            </span>
          </div>
        )}

        {searchParams.reason === "requisites_required" && !requisitesDone && (
          <div className="rounded-2xl bg-[#EEF2FF] border border-[#C7D2FE] px-4 py-3.5 text-sm text-[#3730A3] flex items-start gap-2.5">
            <Building2 className="w-4 h-4 shrink-0 mt-0.5 text-[#5250F7]" />
            <span>
              <b>Сначала заполните реквизиты и контакты отеля</b> — после сохранения автоматически откроется форма публикации смены.
            </span>
          </div>
        )}

        {searchParams.error === "requisites" && (
          <div className="rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 text-sm text-[#9F1239] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              Проверьте реквизиты: укажите название, полное юр. наименование, корректный ИНН (10 или 12 цифр), адрес объекта и телефон для соискателей.
            </span>
          </div>
        )}

        {searchParams.error === "pos_exists" && (
          <div className="rounded-2xl bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Такая должность уже есть в справочнике.</span>
          </div>
        )}
      </section>

      {/* Плоские underline-вкладки настроек */}
      <div className="flex items-center gap-6 border-b border-black/[0.08] overflow-x-auto no-scrollbar">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/hr/settings?tab=${t.key}`}
            className={`pb-3 text-sm -mb-px border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === t.key
                ? "border-[#111111] text-[#111111] font-medium"
                : "border-transparent text-black/45 hover:text-[#111111]"
            }`}
          >
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span className="text-xs text-black/40 tabular-nums">{t.count}</span>
            )}
          </Link>
        ))}
      </div>

      {/* Вкладка 1: Реквизиты компании */}
      {activeTab === "requisites" && (
        <section id="requisites" className="card space-y-4 scroll-mt-24">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#4F46E5]" />
              <h2 className="section-title">Реквизиты компании</h2>
            </div>
            {requisitesDone && <span className="badge-success">Заполнено</span>}
          </div>
          <p className="text-xs text-black/55">
            Реквизиты используются для выгрузки табелей 1С и закрывающих документов, а адрес — для подбора ближайших исполнителей.
          </p>
          <RequisitesForm
            nextUrl={safeNextUrl}
            initialReady={requisitesDone}
            justSaved={searchParams.saved === "1"}
            org={{
              name: ctx.org.name,
              legalName: ctx.org.legalName,
              inn: ctx.org.inn,
              kpp: ctx.org.kpp,
              edoId: ctx.org.edoId,
              address: ctx.org.address,
              contactName: ctx.org.contactName,
              contactPhone: ctx.org.contactPhone,
              contactEmail: ctx.org.contactEmail,
            }}
          />
        </section>
      )}

      {/* Вкладка 2: Команда и доступы */}
      {activeTab === "team" && (
        <section id="team" className="card space-y-5 scroll-mt-24">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#4F46E5]" />
            <h2 className="section-title">Команда и доступы</h2>
          </div>

          <OrgAccessPanel
            joinCode={joinCode}
            appUrl={baseUrl}
            departments={departments.map((d) => d.name)}
            joinRequests={joinRequests.map((r) => ({
              id: r.id,
              userId: r.user.id,
              userName: r.user.name || r.user.email,
              userEmail: r.user.email,
              note: r.note,
              createdAtLabel: r.createdAt.toLocaleDateString("ru-RU", {
                day: "numeric",
                month: "short",
              }),
            }))}
            invites={activeInvites
              .filter((i) => i.usedCount < i.maxUses)
              .map((i) => {
                const iPerms = parsePermissions(i.permissions);
                const label =
                  i.role === "MANAGER" && iPerms.length === 1 && iPerms[0] === "SECURITY"
                    ? "Служба безопасности (СБ)"
                    : roleLabels[i.role] ?? i.role;
                return {
                  id: i.id,
                  token: i.token,
                  roleLabel: label,
                  department: i.department,
                  usedCount: i.usedCount,
                  maxUses: i.maxUses,
                  expiresAtLabel: i.expiresAt.toLocaleDateString("ru-RU", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                };
              })}
            rolePresets={Object.entries(ROLE_PRESETS).map(([key, p]) => ({
              key,
              label: p.label,
            }))}
          />

          <div className="space-y-3">
            {members.map((m) => {
              const isOwner = m.role === "OWNER";
              const isAdmin = m.role === "ADMIN";
              const canEditMember =
                !isOwner &&
                !(isAdmin && !amOwner) &&
                !(m.userId === user.id && !amOwner);
              const perms = new Set(parsePermissions(m.permissions));
              return (
                <div
                  key={m.userId}
                  className="p-4 rounded-2xl bg-white border border-black/[0.08] space-y-3"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <div className="font-medium text-[#111111] flex items-center gap-2 flex-wrap">
                        <span>{m.user.name || m.user.email}</span>
                        {isOwner && <span className="badge-success">Владелец</span>}
                        {isAdmin && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                            Администратор
                          </span>
                        )}
                        {!isOwner && !isAdmin && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-black/[0.06] text-black/60">
                            {roleLabels[m.role] ?? m.role}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-black/50 mt-0.5">
                        {m.user.email}
                        {m.department ? ` · ${m.department}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {amOwner && m.userId !== user.id && !isOwner && (
                        <ConfirmForm
                          action={transferOwnershipAction}
                          hiddenFields={{ targetUserId: m.userId }}
                          confirmMessage={`Передать права владельца сотруднику ${m.user.name || m.user.email}? Вы станете Администратором.`}
                          buttonLabel={
                            <span className="inline-flex items-center gap-1">
                              <Crown className="w-3 h-3 text-[#4F46E5]" />
                              Передать владение
                            </span>
                          }
                          pendingLabel="Передаём…"
                          buttonClassName="inline-flex items-center gap-1 rounded-full border border-black/15 px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
                        />
                      )}
                      {m.userId !== user.id && !isOwner && (!isAdmin || amOwner) && (
                        <ConfirmForm
                          action={removeTeamMember}
                          hiddenFields={{ userId: m.userId }}
                          confirmMessage={`Удалить ${m.user.name || m.user.email} из команды?`}
                          buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                          pendingLabel="Удаляем…"
                          buttonClassName="btn-ghost !py-1 !px-2 text-xs text-red-600"
                        />
                      )}
                    </div>
                  </div>

                  <form action={updateMemberPermissions} className="space-y-3">
                    <input type="hidden" name="userId" value={m.userId} />
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {PERMISSION_META.map((pm) => {
                        const checked = isOwner || isAdmin || perms.has(pm.key);
                        const disabled = isOwner || isAdmin || !canEditMember;
                        return (
                          <label
                            key={pm.key}
                            className={`flex items-start gap-2 p-2.5 rounded-xl border text-xs ${disabled ? "cursor-default opacity-80" : "cursor-pointer"} ${
                              checked
                                ? "bg-[#EEF2FF]/50 border-[#4F46E5]/25 text-[#111111]"
                                : "bg-white border-black/[0.08] text-black/55"
                            }`}
                          >
                            <input
                              type="checkbox"
                              name={`perm_${pm.key}`}
                              defaultChecked={checked}
                              disabled={disabled}
                              className="mt-0.5 rounded"
                            />
                            <div>
                              <div className="font-medium">{pm.label}</div>
                              <div className="text-[11px] opacity-80 leading-tight mt-0.5">
                                {pm.description}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                    {canEditMember && (
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <select
                          name="role"
                          defaultValue={m.role}
                          className="input !py-1.5 text-xs !w-auto max-w-full"
                          aria-label="Роль"
                        >
                          {amOwnerOrAdmin && <option value="ADMIN">Администратор (все права)</option>}
                          <option value="MANAGER">Менеджер / HR</option>
                          <option value="SUPERVISOR">Супервайзер</option>
                        </select>
                        <input
                          name="department"
                          list="hotel-departments-datalist"
                          defaultValue={m.department ?? ""}
                          placeholder="Подразделение"
                          className="input !py-1.5 text-xs max-w-[220px]"
                        />
                        <button className="btn-secondary !py-1.5 !px-3.5 text-xs">
                          Сохранить права
                        </button>
                      </div>
                    )}
                  </form>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Вкладка 3: Справочники (Должности + Подразделения/ЦФО + Грейды) */}
      {activeTab === "catalogs" && (
        <div id="catalogs" className="space-y-6 scroll-mt-24">
          {/* Должности */}
          <section id="positions" className="card space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Briefcase className="w-5 h-5 text-[#4F46E5]" />
                <h2 className="section-title">Должности ({positions.length})</h2>
              </div>
              <span className="text-xs text-black/45">
                Единый справочник для подбора исполнителей без дублей
              </span>
            </div>
            <p className="text-xs text-black/55">
              Базовый список уже покрывает основные позиции HoReCa. Если нужной редкой должности нет — владелец или администратор может добавить её здесь (система предупредит о похожих).
            </p>

            {amOwnerOrAdmin && <PositionCatalogForm positions={positions} />}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {positions.map((p) => (
                <span
                  key={p.id}
                  className="px-3 py-1 rounded-full bg-white border border-black/[0.08] text-xs font-medium text-[#111111]"
                >
                  {p.name}
                </span>
              ))}
            </div>
          </section>

          {/* Подразделения и Грейды */}
          <div className="grid lg:grid-cols-2 gap-6">
            <section className="card space-y-4">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-[#4F46E5]" />
                <h2 className="section-title">Подразделения / ЦФО (для 1С и УПД)</h2>
              </div>
              <p className="text-xs text-black/55">
                Можно добавить здесь или просто вписать прямо при создании смены — подразделение сохранится автоматически.
              </p>
              <form action={createDepartment} className="flex gap-2 flex-wrap">
                <input
                  name="name"
                  required
                  placeholder="Например: Служба банкетов"
                  className="input flex-1 min-w-[180px]"
                />
                <input name="code" placeholder="Код 1С" className="input w-28" />
                <button className="btn-primary !py-2 !px-4 text-sm">Добавить</button>
              </form>
              {departments.length === 0 ? (
                <p className="text-sm text-black/50">Подразделения ещё не добавлены.</p>
              ) : (
                <ul className="divide-y divide-black/[0.06] text-sm">
                  {departments.map((d) => (
                    <li key={d.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-[#111111]">{d.name}</span>
                        {d.code && (
                          <span className="text-xs text-black/45 ml-2">({d.code})</span>
                        )}
                      </div>
                      <ConfirmForm
                        action={deleteDepartment}
                        hiddenFields={{ id: d.id }}
                        confirmMessage={`Удалить подразделение «${d.name}»?`}
                        buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                        pendingLabel="Удаляем…"
                        buttonClassName="btn-ghost !p-1 text-black/40 hover:text-red-600"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card space-y-4">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-[#4F46E5]" />
                <h2 className="section-title">Грейды и тарифная сетка</h2>
              </div>
              <p className="text-xs text-black/55">
                Настройте типовые ставки по должностям (или вписывайте новый грейд прямо при публикации смены).
              </p>
              <form
                action={upsertPositionGrade}
                className="space-y-2.5 p-3.5 rounded-2xl bg-white border border-black/[0.08]"
              >
                <div className="grid sm:grid-cols-2 gap-2">
                  <select name="positionId" className="input !py-2 text-sm" required>
                    {positions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    name="name"
                    required
                    placeholder="Грейд (напр. G1 Стажёр)"
                    className="input !py-2 text-sm"
                  />
                </div>
                <input
                  name="serviceName"
                  placeholder="Услуга для УПД (напр. Услуги по приготовлению пищи)"
                  className="input !py-2 text-sm"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-medium text-black/60 mb-1">
                      Базовая ставка, ₽/час
                    </label>
                    <input
                      name="baseHourlyRate"
                      type="number"
                      min={100}
                      step={1}
                      defaultValue={550}
                      required
                      placeholder="₽/час"
                      className="input !py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-black/60 mb-1">
                      Коэф. срочности
                    </label>
                    <input
                      name="urgentMultiplier"
                      type="number"
                      step="0.1"
                      min={1}
                      defaultValue={2.5}
                      placeholder="2.5"
                      className="input !py-2 text-sm"
                    />
                  </div>
                  <button className="btn-primary !py-2 text-sm">Сохранить</button>
                </div>
              </form>
              {grades.length === 0 ? (
                <p className="text-sm text-black/50">Грейды ещё не настроены.</p>
              ) : (
                <ul className="divide-y divide-black/[0.06] text-sm">
                  {grades.map((g) => (
                    <li key={g.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-[#111111]">
                          {g.position.name} · {g.name}
                        </div>
                        <div className="text-xs text-black/55">
                          {g.baseHourlyRate} ₽/ч · срочно ×{g.urgentMultiplier} (
                          {Math.round(g.baseHourlyRate * g.urgentMultiplier)} ₽/ч)
                          {g.serviceName ? ` · УПД: «${g.serviceName}»` : ""}
                        </div>
                      </div>
                      <ConfirmForm
                        action={deletePositionGrade}
                        hiddenFields={{ id: g.id }}
                        confirmMessage={`Удалить грейд «${g.position.name} · ${g.name}»?`}
                        buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                        pendingLabel="Удаляем…"
                        buttonClassName="btn-ghost !p-1 text-black/40 hover:text-red-600"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
