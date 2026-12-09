import Link from "next/link";
import { redirect } from "next/navigation";
import { Star, Ban, TrendingUp, Award, AlertTriangle } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { effectiveHourlyRate, billableHoursOf } from "@/lib/domain/vms";
import { formatRub } from "@/lib/datetime";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("ANALYTICS")) redirect("/hr");
  const canSeeContacts = await canAccessSensitiveWorkerPii(user.id, ctx.org.id);

  const [apps, clearances] = await Promise.all([
    prisma.application.findMany({
      where: {
        status: "HIRED",
        shift: {
          orgId: ctx.org.id,
        },
      },
      include: {
        agency: { select: { id: true, name: true } },
        worker: { select: { id: true, name: true, email: true } },
        shift: { include: { position: true, grade: true, department: true } },
      },
      orderBy: { shift: { shiftStart: "desc" } },
      take: 2000,
    }),
    prisma.workerOrgClearance.findMany({
      where: { orgId: ctx.org.id },
      include: { worker: { select: { id: true, name: true, email: true, phone: true } } },
      take: 500,
    }),
  ]);

  // Агрегация SLA по агентствам
  const agencyStats = new Map<
    string,
    {
      name: string;
      total: number;
      showed: number;
      noShows: number;
      lateCount: number;
      ratingSum: number;
      ratingCount: number;
      rateSum: number;
      spend: number;
      urgentSpend: number;
    }
  >();

  // Бенчмарк ставок по позициям (ловим перекосы вроде «грузчик 590 > повар 570»)
  const rateByPosition = new Map<string, { min: number; max: number; sum: number; count: number }>();

  let totalUrgentOverpay = 0;
  let totalRatedShifts = 0;

  for (const a of apps) {
    const agKey = a.agencyId ?? "__DIRECT__";
    const agName =
      a.agency?.name ??
      (a.payoutChannel === "JUMP_DIRECT" ? "Прямой пул (Jump Т-Банк)" : "Прямой найм");
    const rate = effectiveHourlyRate(a, a.shift);
    const hours = billableHoursOf(a, a.shift);
    const spend = hours * rate;

    if (a.shift.isUrgent && a.shift.grade) {
      const normal = a.shift.grade.baseHourlyRate;
      if (rate > normal && hours > 0) {
        totalUrgentOverpay += (rate - normal) * hours;
      }
    }

    if (a.supervisorRating) totalRatedShifts += 1;

    const st = agencyStats.get(agKey) ?? {
      name: agName,
      total: 0,
      showed: 0,
      noShows: 0,
      lateCount: 0,
      ratingSum: 0,
      ratingCount: 0,
      rateSum: 0,
      spend: 0,
      urgentSpend: 0,
    };
    st.total += 1;
    if (a.outcome === "SHOWED") st.showed += 1;
    if (a.outcome === "NO_SHOW") st.noShows += 1;
    if (a.lateMinutes > 0) st.lateCount += 1;
    if (a.supervisorRating) {
      st.ratingSum += a.supervisorRating;
      st.ratingCount += 1;
    }
    st.rateSum += rate;
    st.spend += spend;
    if (a.shift.isUrgent) st.urgentSpend += spend;
    agencyStats.set(agKey, st);

    const posName = a.shift.position.name;
    const pr = rateByPosition.get(posName) ?? { min: rate, max: rate, sum: 0, count: 0 };
    pr.min = Math.min(pr.min, rate);
    pr.max = Math.max(pr.max, rate);
    pr.sum += rate;
    pr.count += 1;
    rateByPosition.set(posName, pr);
  }

  const agencyList = Array.from(agencyStats.values()).sort((a, b) => b.spend - a.spend);
  const posList = Array.from(rateByPosition.entries()).map(([name, v]) => ({
    name,
    min: v.min,
    max: v.max,
    avg: Math.round(v.sum / v.count),
    count: v.count,
  }));

  const topWorkers = clearances.filter((c) => c.listStatus === "TOP");
  const blackWorkers = clearances.filter((c) => c.listStatus === "BLACKLIST");

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-black/45 mb-1">
            Аналитика и контроль расходов
          </div>
          <h1 className="text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-[#111111]">
            Аналитика по сменам, ставкам и агентствам
          </h1>
          <p className="text-sm font-light text-black/55 mt-1">
            Все показатели собираются автоматически по мере проведения смен и отметок на чекине.
          </p>
        </div>
      </div>

      {/* Сводные счётчики */}
      <div className="grid sm:grid-cols-4 gap-4">
        <div className="card !p-4">
          <div className="text-xs uppercase text-black/45">Проведено смен</div>
          <div className="text-2xl font-bold text-[#111111] mt-1">{apps.length}</div>
          <div className="text-xs text-black/45 mt-0.5">С оценками: {totalRatedShifts}</div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-black/45">Переплата за срочность</div>
          <div className="text-2xl font-bold text-[#111111] mt-1">
            {formatRub(Math.round(totalUrgentOverpay))} ₽
          </div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-black/45">В Топ-листе отеля</div>
          <div className="text-2xl font-bold text-[#3F6212] mt-1">{topWorkers.length}</div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-black/45">В Чёрном списке</div>
          <div className="text-2xl font-bold text-[#9F1239] mt-1">{blackWorkers.length}</div>
        </div>
      </div>

      <div className="space-y-6">
        {/* 1. SLA-рейтинг агентств и прямого найма */}
        <section className="card space-y-4">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-[#4F46E5]" />
            <h2 className="section-title">Статистика по источникам и HR-агентствам</h2>
          </div>
          {agencyList.length === 0 ? (
            <div className="rounded-2xl bg-white border border-black/[0.06] p-6 text-center space-y-2">
              <p className="text-sm font-medium text-[#111111]">Данных пока нет</p>
              <p className="text-xs font-light text-black/55 max-w-md mx-auto">
                Как только на ваши смены выйдут первые сотрудники, здесь автоматически соберётся явка, опоздания, средние оценки и оборот по каждому источнику.
              </p>
              <div className="pt-1">
                <Link href="/hr/shifts/new" className="btn-primary !py-2 !px-4 text-xs">
                  Создать смену
                </Link>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                    <th className="py-2 pr-3">Источник / Агентство</th>
                    <th className="py-2 pr-3 text-right">Смен</th>
                    <th className="py-2 pr-3 text-right">Явка %</th>
                    <th className="py-2 pr-3 text-right">Неявки</th>
                    <th className="py-2 pr-3 text-right">Опоздания</th>
                    <th className="py-2 pr-3 text-right">Ср. оценка</th>
                    <th className="py-2 pr-3 text-right">Ср. ставка</th>
                    <th className="py-2 text-right">Сумма</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {agencyList.map((a) => {
                    const marked = a.showed + a.noShows;
                    const showPct = marked > 0 ? Math.round((a.showed / marked) * 100) : 100;
                    const avgRating = a.ratingCount > 0 ? (a.ratingSum / a.ratingCount).toFixed(1) : "—";
                    const avgRate = a.total > 0 ? Math.round(a.rateSum / a.total) : 0;
                    return (
                      <tr key={a.name}>
                        <td className="py-2.5 pr-3 font-medium text-ink-900">{a.name}</td>
                        <td className="py-2.5 pr-3 text-right">{a.total}</td>
                        <td className="py-2.5 pr-3 text-right">
                          <span className={showPct >= 95 ? "badge-success" : "badge-warning"}>
                            {showPct}%
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right text-red-700">{a.noShows}</td>
                        <td className="py-2.5 pr-3 text-right text-amber-700">{a.lateCount}</td>
                        <td className="py-2.5 pr-3 text-right font-medium">★ {avgRating}</td>
                        <td className="py-2.5 pr-3 text-right">{formatRub(avgRate)} ₽/ч</td>
                        <td className="py-2.5 text-right font-semibold">{formatRub(Math.round(a.spend))} ₽</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 2. Бенчмарк ставок по позициям */}
        <section className="card space-y-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-[#4F46E5]" />
            <h2 className="section-title">Разброс ставок по позициям</h2>
          </div>
          {posList.length === 0 ? (
            <p className="text-sm text-black/50">
              После первых закрытых смен здесь появится средняя ставка и разброс цен по каждой должности.
            </p>
          ) : (
            <div className="grid sm:grid-cols-3 gap-3">
              {posList.map((p) => (
                <div key={p.name} className="p-3.5 rounded-2xl bg-white border border-black/[0.08] space-y-1">
                  <div className="font-semibold text-ink-900">{p.name}</div>
                  <div className="text-lg font-bold text-ink-900">
                    {formatRub(p.avg)} ₽/ч <span className="text-xs font-normal text-ink-500">средняя</span>
                  </div>
                  <div className="text-xs text-ink-500 flex items-center gap-1">
                    от {formatRub(p.min)} до {formatRub(p.max)} ₽/ч ({p.count} смен)
                    {p.max > p.min * 1.3 && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 inline ml-1" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3. Топ-лист и Чёрный список */}
        <div className="grid md:grid-cols-2 gap-6">
          <section className="card space-y-3">
            <div className="flex items-center gap-2">
              <Star className="w-5 h-5 text-amber-500" />
              <h2 className="section-title">Топ-лист отеля ({topWorkers.length})</h2>
            </div>
            {topWorkers.length === 0 ? (
              <p className="text-sm text-black/50">Отмечайте лучших работников на чекауте — они попадут сюда.</p>
            ) : (
              <ul className="divide-y divide-black/[0.06] text-sm">
                {topWorkers.map((c) => (
                  <li key={c.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-ink-900">{c.worker.name || "Исполнитель"}</div>
                      <div className="text-xs text-ink-500">
                        {canSeeContacts ? (c.worker.phone || "Телефон не указан") : "Контакты скрыты до подтверждения почты"}
                        {c.gradeNote ? ` · ${c.gradeNote}` : ""}
                      </div>
                    </div>
                    <span className="badge-success">Топ</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card space-y-3">
            <div className="flex items-center gap-2">
              <Ban className="w-5 h-5 text-red-600" />
              <h2 className="section-title">Чёрный список ({blackWorkers.length})</h2>
            </div>
            {blackWorkers.length === 0 ? (
              <p className="text-sm text-black/50">Заблокированных работников пока нет.</p>
            ) : (
              <ul className="divide-y divide-black/[0.06] text-sm">
                {blackWorkers.map((c) => (
                  <li key={c.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-ink-900">{c.worker.name || "Исполнитель"}</div>
                      <div className="text-xs text-ink-500">
                        {canSeeContacts ? (c.worker.phone || "Телефон не указан") : "Контакты скрыты до подтверждения почты"}
                        {c.gradeNote ? ` · ${c.gradeNote}` : ""}
                      </div>
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-ink-900 text-white">Заблокирован</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
