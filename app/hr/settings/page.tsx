import { redirect } from "next/navigation";
import { Building2, Users, Layers, Handshake, Sparkles, Trash2, CheckCircle2, Crown } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getHotelContext,
  PERMISSION_META,
  ROLE_PRESETS,
  parsePermissions,
} from "@/lib/domain/permissions";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { appUrl } from "@/lib/app-url";
import { OrgAccessPanel } from "./OrgAccessPanel";
import {
  updateMemberPermissions,
  removeTeamMember,
  transferOwnershipAction,
  createDepartment,
  deleteDepartment,
  upsertPositionGrade,
  deletePositionGrade,
  linkAgencyToHotel,
  toggleAgencyLink,
  updateOrgRequisites,
} from "./actions";

export const dynamic = "force-dynamic";

export default async function HotelSettingsPage({
  searchParams,
}: {
  searchParams: { invited?: string; transferred?: string; error?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TEAM")) redirect("/hr");

  const [members, departments, grades, positions, links, allAgencies, joinCode, joinRequests, activeInvites] =
    await Promise.all([
      prisma.membership.findMany({
        where: { orgId: ctx.org.id },
        include: { user: true },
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
      prisma.hotelAgencyLink.findMany({
        where: { clientOrgId: ctx.org.id },
        include: { agencyOrg: true },
        orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
      }),
      prisma.org.findMany({
        where: { type: "AGENCY" },
        orderBy: { name: "asc" },
      }),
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
    ]);

  const roleLabels: Record<string, string> = {
    OWNER: "Владелец",
    ADMIN: "Администратор",
    MANAGER: "Менеджер / HR",
    SUPERVISOR: "Супервайзер",
  };
  const baseUrl = appUrl("/").toString().replace(/\/+$/, "");
  const amOwner = ctx.membership.role === "OWNER";

  return (
    <div className="space-y-8">
      <div>
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Управление отелем</div>
        <h1 className="text-3xl font-bold text-ink-900">{ctx.org.name} — Настройки и доступы</h1>
        <p className="text-sm text-ink-500 mt-1">
          Владелец и администраторы приглашают сотрудников и раздают права. Владелец может в любой момент передать владение руководителю (сам перейдёт в роль Администратора).
        </p>
      </div>

      {searchParams.invited && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Приглашение отправлено на <b>{searchParams.invited}</b> — сотрудник добавлен в команду и получил письмо со ссылкой для входа.
          </span>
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

      {/* 1. Команда, приглашение (email / ссылка / код) и галочки прав */}
      <section className="card space-y-5">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-accent-600" />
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
            .map((i) => ({
              id: i.id,
              token: i.token,
              roleLabel: roleLabels[i.role] ?? i.role,
              department: i.department,
              usedCount: i.usedCount,
              maxUses: i.maxUses,
              expiresAtLabel: i.expiresAt.toLocaleDateString("ru-RU", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              }),
            }))}
          rolePresets={Object.entries(ROLE_PRESETS).map(([key, p]) => ({
            key,
            label: p.label,
          }))}
        />

        <div className="space-y-3">
          {members.map((m) => {
            const isOwner = m.role === "OWNER";
            const isAdmin = m.role === "ADMIN";
            const perms = new Set(parsePermissions(m.permissions));
            return (
              <div key={m.userId} className="p-4 rounded-xl border border-ink-200/80 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="font-semibold text-ink-900 flex items-center gap-2 flex-wrap">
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
                    <div className="text-xs text-ink-500 mt-0.5">
                      {m.user.email}{m.department ? ` · ${m.department}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {amOwner && m.userId !== user.id && !isOwner && (
                      <form action={transferOwnershipAction}>
                        <input type="hidden" name="targetUserId" value={m.userId} />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 rounded-full border border-black/15 px-3 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
                          title="Передать права владельца этому сотруднику (вы станете Администратором)"
                        >
                          <Crown className="w-3 h-3 text-[#4F46E5]" />
                          Передать владение
                        </button>
                      </form>
                    )}
                    {m.userId !== user.id && !isOwner && (!isAdmin || amOwner) && (
                      <form action={removeTeamMember}>
                        <input type="hidden" name="userId" value={m.userId} />
                        <button className="btn-ghost !py-1 !px-2 text-xs text-red-600" title="Удалить из команды">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    )}
                  </div>
                </div>

                <form action={updateMemberPermissions} className="space-y-3">
                  <input type="hidden" name="userId" value={m.userId} />
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {PERMISSION_META.map((pm) => {
                      const checked = isOwner || isAdmin || perms.has(pm.key);
                      return (
                        <label
                          key={pm.key}
                          className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs cursor-pointer ${
                            checked
                              ? "bg-accent-50/50 border-accent-200 text-ink-900"
                              : "bg-white border-ink-200/70 text-ink-500"
                          }`}
                        >
                          <input
                            type="checkbox"
                            name={`perm_${pm.key}`}
                            defaultChecked={checked}
                            disabled={isOwner || isAdmin}
                            className="mt-0.5 rounded"
                          />
                          <div>
                            <div className="font-medium">
                              {pm.label}
                              {pm.premium && <span className="text-[10px] text-accent-700 ml-1">PRO</span>}
                            </div>
                            <div className="text-[11px] opacity-80 leading-tight mt-0.5">{pm.description}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  {!isOwner && (
                    <div className="flex items-center gap-3 flex-wrap">
                      <select
                        name="role"
                        defaultValue={m.role}
                        className="input !py-1.5 text-xs !w-auto"
                        aria-label="Роль"
                      >
                        <option value="ADMIN">Администратор (все права)</option>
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
                      <button className="btn-secondary !py-1.5 !px-3 text-xs">Сохранить права</button>
                    </div>
                  )}
                </form>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Подразделения (ЦФО) и Грейды */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="card space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-accent-600" />
            <h2 className="section-title">Подразделения / ЦФО (для УПД и 1С)</h2>
          </div>
          <p className="text-xs text-ink-500">
            Названия ЦФО подставляются прямо в строки УПД Диадока (например: «ИЗЛС.Ресторан Форрест», «ИЗЛС.Служба банкетов»).
          </p>
          <form action={createDepartment} className="flex gap-2 flex-wrap">
            <input name="name" required placeholder="ИЗЛС.Ресторан Форрест" className="input flex-1 min-w-[180px]" />
            <input name="code" placeholder="Код 1С" className="input w-28" />
            <button className="btn-primary !py-2 !px-3 text-sm">Добавить</button>
          </form>
          {departments.length === 0 ? (
            <p className="text-sm text-ink-500">Подразделения ещё не добавлены.</p>
          ) : (
            <ul className="divide-y divide-ink-100 text-sm">
              {departments.map((d) => (
                <li key={d.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-medium text-ink-900">{d.name}</span>
                    {d.code && <span className="text-xs text-ink-400 ml-2">({d.code})</span>}
                  </div>
                  <form action={deleteDepartment}>
                    <input type="hidden" name="id" value={d.id} />
                    <button className="btn-ghost !p-1 text-ink-400 hover:text-red-600">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-accent-600" />
            <h2 className="section-title">Грейды и тарифная сетка</h2>
          </div>
          <form action={upsertPositionGrade} className="space-y-2.5 p-3 rounded-lg bg-ink-50 border border-ink-200/70">
            <div className="grid sm:grid-cols-2 gap-2">
              <select name="positionId" className="input !py-1.5 text-sm" required>
                {positions.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <input name="name" required placeholder="Грейд (напр. G1 Стажёр)" className="input !py-1.5 text-sm" />
            </div>
            <input
              name="serviceName"
              placeholder="Услуга для УПД (напр. Услуги по приготовлению пищи)"
              className="input !py-1.5 text-sm"
            />
            <div className="grid grid-cols-3 gap-2">
              <input name="baseHourlyRate" type="number" min={100} defaultValue={550} required placeholder="₽/час" className="input !py-1.5 text-sm" />
              <input name="urgentMultiplier" type="number" step="0.1" min={1} defaultValue={2.5} placeholder="Коэф. срочн." className="input !py-1.5 text-sm" />
              <button className="btn-primary !py-1.5 text-sm">Сохранить</button>
            </div>
          </form>
          {grades.length === 0 ? (
            <p className="text-sm text-ink-500">Грейды ещё не настроены.</p>
          ) : (
            <ul className="divide-y divide-ink-100 text-sm">
              {grades.map((g) => (
                <li key={g.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-ink-900">
                      {g.position.name} · {g.name}
                    </div>
                    <div className="text-xs text-ink-500">
                      {g.baseHourlyRate} ₽/ч · срочно ×{g.urgentMultiplier} ({Math.round(g.baseHourlyRate * g.urgentMultiplier)} ₽/ч)
                      {g.serviceName ? ` · УПД: «${g.serviceName}»` : ""}
                    </div>
                  </div>
                  <form action={deletePositionGrade}>
                    <input type="hidden" name="id" value={g.id} />
                    <button className="btn-ghost !p-1 text-ink-400 hover:text-red-600">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 3. Аккредитованные HR-агентства */}
      <section className="card space-y-4">
        <div className="flex items-center gap-2">
          <Handshake className="w-5 h-5 text-accent-600" />
          <h2 className="section-title">Аккредитованные HR-агентства (договор, НДС, комиссия 3%)</h2>
        </div>

        <form action={linkAgencyToHotel} className="grid sm:grid-cols-6 gap-2.5 p-3 rounded-lg bg-ink-50 border border-ink-200/70">
          <select name="agencyOrgId" className="input !py-1.5 text-sm sm:col-span-2" required>
            <option value="">Выберите агентство...</option>
            {allAgencies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.inn ? ` (ИНН ${a.inn})` : ""}
              </option>
            ))}
          </select>
          <input name="contractNumber" placeholder="№ договора" className="input !py-1.5 text-sm" />
          <input name="contractDate" placeholder="Дата (01.06.2026)" className="input !py-1.5 text-sm" />
          <div className="flex gap-1.5">
            <select name="vatRate" defaultValue={22} className="input !py-1.5 text-sm" title="НДС">
              <option value={22}>НДС 22%</option>
              <option value={20}>НДС 20%</option>
              <option value={7}>НДС 7%</option>
              <option value={5}>НДС 5%</option>
              <option value={0}>Без НДС</option>
            </select>
            <input name="commissionPct" type="number" step="0.5" defaultValue={3} className="input !py-1.5 text-sm w-20" title="Комиссия платформы %" />
          </div>
          <button className="btn-primary !py-1.5 text-sm">Подключить</button>
        </form>

        {links.length === 0 ? (
          <p className="text-sm text-ink-500">Пока нет подключённых HR-агентств.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2 pr-3">Агентство</th>
                  <th className="py-2 pr-3">Договор</th>
                  <th className="py-2 pr-3">НДС</th>
                  <th className="py-2 pr-3">Комиссия</th>
                  <th className="py-2 pr-3">Оплата</th>
                  <th className="py-2 text-right">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {links.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-ink-900">{l.agencyOrg.name}</div>
                      <div className="text-xs text-ink-500">ИНН {l.agencyOrg.inn || "—"}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-ink-700">
                      {l.contractNumber ? `№ ${l.contractNumber}` : "—"}
                      {l.contractDate ? ` от ${l.contractDate}` : ""}
                    </td>
                    <td className="py-2.5 pr-3">{l.vatRate > 0 ? `${l.vatRate}%` : "Без НДС"}</td>
                    <td className="py-2.5 pr-3 font-medium text-accent-700">{l.commissionPct}%</td>
                    <td className="py-2.5 pr-3">{l.paymentDays} дн.</td>
                    <td className="py-2.5 text-right">
                      <form action={toggleAgencyLink}>
                        <input type="hidden" name="id" value={l.id} />
                        <input type="hidden" name="active" value={l.active ? "false" : "true"} />
                        <button className={l.active ? "badge-success cursor-pointer" : "badge-muted cursor-pointer"}>
                          {l.active ? "Активно" : "Пауза"}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. Реквизиты отеля и тариф Freemium / Premium */}
      <section className="card space-y-4">
        <div className="flex items-center gap-2">
          <Building2 className="w-5 h-5 text-accent-600" />
          <h2 className="section-title">Реквизиты отеля (для УПД Диадок) и тариф</h2>
        </div>
        <form action={updateOrgRequisites} className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Название отеля</label>
            <input name="name" defaultValue={ctx.org.name} className="input" />
          </div>
          <div>
            <label className="label">Полное юр. наименование (для УПД)</label>
            <input name="legalName" defaultValue={ctx.org.legalName ?? ""} placeholder='ООО "Космос Отель Менеджмент"' className="input" />
          </div>
          <div>
            <label className="label">ИНН</label>
            <input name="inn" defaultValue={ctx.org.inn ?? ""} placeholder="5020087545" className="input" />
          </div>
          <div>
            <label className="label">КПП</label>
            <input name="kpp" defaultValue={ctx.org.kpp ?? ""} placeholder="502045001" className="input" />
          </div>
          <div>
            <label className="label">ID участника ЭДО (Диадок)</label>
            <input name="edoId" defaultValue={ctx.org.edoId ?? ""} placeholder="2BM-5020087545-502001001-..." className="input" />
          </div>
          <div>
            <label className="label">Тариф отеля</label>
            <select name="plan" defaultValue={ctx.org.plan} className="input">
              <option value="FREE">Freemium (0 ₽/мес — заявки, СБ, чекин, табель 1С/УПД)</option>
              <option value="PREMIUM">Premium (39 000 ₽/мес — рейтинги, SLA агентств, Топ/Блек-листы)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="label">Юридический адрес</label>
            <input name="address" defaultValue={ctx.org.address ?? ""} className="input" />
          </div>
          <div className="sm:col-span-2">
            <button className="btn-primary !py-2 !px-5">Сохранить реквизиты</button>
          </div>
        </form>
      </section>
    </div>
  );
}
