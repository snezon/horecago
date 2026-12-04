import { redirect } from "next/navigation";
import { Calendar, Zap, FileCode2, Send, AlertTriangle, CheckCircle2, Building2 } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { submitAgencyCandidate } from "./actions";

export const dynamic = "force-dynamic";

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default async function AgencyShiftsPage({
  searchParams,
}: {
  searchParams: { ok?: string; error?: string; msg?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const [agencyOrg, links, reps] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId, active: true },
      include: { clientOrg: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.representation.findMany({
      where: { agencyId, status: "ACTIVE" },
      include: { worker: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);

  const clientOrgIds = links.map((l) => l.clientOrgId);
  const linkByClient = new Map(links.map((l) => [l.clientOrgId, l]));

  const shifts = clientOrgIds.length
    ? await prisma.shift.findMany({
        where: {
          orgId: { in: clientOrgIds },
          status: "OPEN",
          shiftEnd: { gt: new Date() },
        },
        include: {
          org: true,
          position: true,
          department: true,
          grade: true,
          applications: {
            where: { agencyId },
            include: { worker: true },
          },
        },
        orderBy: [{ isUrgent: "desc" }, { shiftStart: "asc" }],
        take: 100,
      })
    : [];

  const now = new Date();
  const monthStart = toYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = toYmd(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  return (
    <div className="space-y-8">
      <div>
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
          Кабинет HR-агентства · {agencyOrg?.name}
        </div>
        <h1 className="text-3xl font-bold text-ink-900">Заявки от аккредитованных отелей</h1>
        <p className="text-sm text-ink-500 mt-1">
          Подавайте кандидатов с вашей ставкой — подтверждённые смены автоматически попадают в готовый УПД XML для Диадока и оплачиваются в ускоренном цикле.
        </p>
      </div>

      {searchParams.ok === "submitted" && (
        <div className="card !p-4 border-emerald-200 bg-emerald-50/70 flex items-center gap-2 text-sm text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          Кандидат отправлен в отель и поставлен в очередь СБ.
        </div>
      )}

      {searchParams.error && (
        <div className="card !p-4 border-red-200 bg-red-50/70 flex items-start gap-2 text-sm text-red-900">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>
            {searchParams.msg
              ? decodeURIComponent(searchParams.msg)
              : "Не удалось отправить кандидата — проверьте поля формы и статус смены."}
          </span>
        </div>
      )}

      {/* Подключённые отели и 1-клик скачивание УПД XML */}
      {links.length > 0 && (
        <section className="card space-y-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-accent-600" />
            <h2 className="section-title">Ваши отели и закрывающие УПД (Диадок)</h2>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {links.map((l) => (
              <div key={l.id} className="p-3.5 rounded-xl border border-ink-200/80 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-semibold text-ink-900">{l.clientOrg.name}</div>
                  <div className="text-xs text-ink-500">
                    Договор {l.contractNumber || "—"} · Оплата {l.paymentDays} дн. · Комиссия сервиса {l.commissionPct}% · НДС {l.vatRate}%
                  </div>
                </div>
                <a
                  href={`/api/hr/export-upd?clientOrgId=${l.clientOrgId}&from=${monthStart}&to=${monthEnd}`}
                  className="btn-secondary !py-1.5 !px-3 text-xs shrink-0"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  УПД XML за месяц
                </a>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Лента открытых заявок от отелей */}
      <section className="space-y-4">
        <h2 className="section-title">Открытые заявки ({shifts.length})</h2>
        {links.length === 0 ? (
          <div className="card text-center py-12 text-ink-500 text-sm">
            Ваше агентство ещё не аккредитовано ни в одном отеле. Попросите управляющего отеля подключить вас в разделе «Настройки».
          </div>
        ) : shifts.length === 0 ? (
          <div className="card text-center py-12 text-ink-500 text-sm">
            Сейчас все заявки от ваших отелей закрыты.
          </div>
        ) : (
          <ul className="space-y-4">
            {shifts.map((s) => {
              const link = s.orgId ? linkByClient.get(s.orgId) : undefined;
              const remaining = Math.max(0, s.headcount - s.hiredCount);
              return (
                <li key={s.id} className="card space-y-4">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap mb-1.5">
                        <span className="font-semibold text-xs text-accent-700 uppercase tracking-wide">
                          {s.org?.name}
                        </span>
                        <span className="badge-neutral">{s.position.name}</span>
                        {s.grade && <span className="badge-muted">{s.grade.name}</span>}
                        {s.department && <span className="badge-muted">{s.department.name}</span>}
                        {s.isUrgent && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800">
                            <Zap className="w-3 h-3" /> Экстрастафф
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-ink-900">{s.title}</h3>
                      <div className="text-sm text-ink-600 flex flex-wrap gap-4 mt-1">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-ink-400" />
                          {shiftLabel(s.shiftStart, s.shiftEnd)}
                        </span>
                        <span>
                          Целевая ставка отеля: <b>{s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч` : `${formatRub(s.payment)} ₽/смена`}</b>
                        </span>
                        {link && (
                          <span className="text-xs text-ink-500 self-center">
                            Комиссия {link.commissionPct}% · Оплата {link.paymentDays} дн.
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl font-bold text-ink-900">
                        {remaining} <span className="text-sm font-normal text-ink-400">из {s.headcount}</span>
                      </div>
                      <div className="text-xs text-ink-500">свободных мест</div>
                    </div>
                  </div>

                  {s.applications.length > 0 && (
                    <div className="p-3 rounded-lg bg-ink-50 border border-ink-200/70 text-xs space-y-1">
                      <div className="font-semibold text-ink-700">Уже подано вашим агентством:</div>
                      {s.applications.map((a) => (
                        <div key={a.id} className="flex items-center justify-between gap-2">
                          <span>
                            {a.worker.name || a.worker.email} · <b>{a.quotedHourlyRate ?? s.hourlyRate} ₽/ч</b>
                          </span>
                          <span className={a.status === "HIRED" ? "badge-success" : a.status === "REJECTED" ? "badge-muted" : "badge-warning"}>
                            {a.status === "HIRED" ? "Подтверждён отелем" : a.status === "REJECTED" ? "Отклонён" : "На рассмотрении"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Форма подачи кандидата (из базы или быстрый ввод ФИО+телефон) */}
                  <form action={submitAgencyCandidate} className="pt-3 border-t border-ink-100 space-y-3">
                    <input type="hidden" name="shiftId" value={s.id} />
                    <div className="grid sm:grid-cols-4 gap-2.5">
                      <select name="workerId" className="input !py-1.5 text-sm">
                        <option value="">— Или введите ФИО и тел. справа —</option>
                        {reps.map((r) => (
                          <option key={r.workerId} value={r.workerId}>
                            {r.worker.name || r.worker.email} ({r.worker.phone || "без тел."})
                          </option>
                        ))}
                      </select>
                      <input
                        name="quickName"
                        placeholder="Новый: ФИО работника"
                        className="input !py-1.5 text-sm"
                      />
                      <input
                        name="quickPhone"
                        placeholder="Телефон (+7999...)"
                        className="input !py-1.5 text-sm"
                      />
                      <input
                        name="quotedHourlyRate"
                        type="number"
                        min={100}
                        step={10}
                        required
                        defaultValue={s.hourlyRate ?? 550}
                        placeholder="Ваша ставка ₽/ч"
                        className="input !py-1.5 text-sm font-medium"
                      />
                    </div>
                    <div className="grid sm:grid-cols-4 gap-2">
                      <input
                        name="inn"
                        placeholder="ИНН (12 цифр, для Jump/ФНС)"
                        className="input !py-1.5 text-xs"
                      />
                      <input
                        name="passportSeries"
                        placeholder="Паспорт серия (4 цифры)"
                        className="input !py-1.5 text-xs"
                      />
                      <input
                        name="passportNumber"
                        placeholder="Паспорт номер (6 цифр)"
                        className="input !py-1.5 text-xs"
                      />
                      <input
                        name="medBookNumber"
                        placeholder="№ медкнижки (ЛМК)"
                        className="input !py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <input
                        name="note"
                        placeholder="Комментарий для HR отеля (опыт, наличие медкнижки, замена)"
                        className="input !py-1.5 text-xs flex-1 min-w-[200px]"
                      />
                      <button className="btn-primary !py-2 !px-4 text-xs shrink-0">
                        <Send className="w-3.5 h-3.5" />
                        Подать кандидата со ставкой
                      </button>
                    </div>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
