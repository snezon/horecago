import Link from "next/link";
import { redirect } from "next/navigation";
import { Lock, Star, Ban, TrendingUp, Award, AlertTriangle } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { effectiveHourlyRate, billableHoursOf } from "@/lib/domain/vms";
import { formatRub } from "@/lib/datetime";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("ANALYTICS")) redirect("/hr");

  const [apps, clearances] = await Promise.all([
    prisma.application.findMany({
      where: {
        status: "HIRED",
        shift: {
          orgId: ctx.org.id,
        },
      },
      include: {
        agency: true,
        worker: true,
        shift: { include: { position: true, grade: true, department: true } },
      },
    }),
    prisma.workerOrgClearance.findMany({
      where: { orgId: ctx.org.id },
      include: { worker: true },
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
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs uppercase tracking-wide text-ink-500">Аналитика и контроль расходов</span>
            <span className={ctx.isPremium ? "badge-success" : "badge-warning"}>
              {ctx.isPremium ? "Premium активен" : "Premium-модуль"}
            </span>
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Рейтинги агентств, ставки и списки персонала</h1>
        </div>
        {!ctx.isPremium && ctx.can("TEAM") && (
          <Link href="/hr/settings" className="btn-accent !py-2 !px-4 text-sm">
            Подключить Premium (39 000 ₽/мес)
          </Link>
        )}
      </div>

      {/* Счётчики-тизеры видны даже на Freemium — показывают, что данные уже копятся */}
      <div className="grid sm:grid-cols-4 gap-4">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Накоплено оценок смен</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{totalRatedShifts}</div>
        </div>
        <div className="card !p-4 border-amber-200 bg-amber-50/40">
          <div className="text-xs uppercase text-amber-800">Переплата за экстрастафф</div>
          <div className="text-2xl font-bold text-amber-900 mt-1">
            {formatRub(Math.round(totalUrgentOverpay))} ₽
          </div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">В Топ-листе отеля</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{topWorkers.length}</div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">В Чёрном списке</div>
          <div className="text-2xl font-bold text-red-700 mt-1">{blackWorkers.length}</div>
        </div>
      </div>

      {!ctx.isPremium ? (
        <div className="relative">
          <div className="card p-8 text-center space-y-4 border-accent-200 bg-gradient-to-b from-white to-accent-50/40">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-accent-100 text-accent-700 mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-2xl font-bold text-ink-900">
              Данные уже собраны — откройте полную аналитику в Premium
            </h2>
            <p className="text-sm text-ink-600 max-w-xl mx-auto">
              На тарифе Freemium вы бесплатно ведёте заявки, СБ, чекины и выгрузки в 1С/Диадок.
              В Premium открываются: SLA-рейтинг каждого агентства (% no-show и опозданий),
              выявление завышенных ставок по позициям, а также Топ-лист и Чёрный список работников с вызовом в 1 клик.
            </p>
            {ctx.can("TEAM") ? (
              <div className="flex justify-center gap-3 pt-2">
                <Link href="/hr/settings" className="btn-primary !px-6 !py-2.5">
                  Переключить отель на Premium (39 000 ₽/мес)
                </Link>
              </div>
            ) : (
              <p className="text-xs text-ink-500 pt-1">
                Для подключения тарифа Premium обратитесь к владельцу кабинета отеля.
              </p>
            )}
            <p className="text-xs text-ink-400">
              Укладывается в лимит отеля до 100 000 ₽ без тендера УК · окупается с первых 2–3 смен экстрастаффа.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* 1. SLA-рейтинг агентств */}
          <section className="card space-y-4">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-accent-600" />
              <h2 className="section-title">SLA-рейтинг HR-агентств</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                    <th className="py-2 pr-3">Агентство</th>
                    <th className="py-2 pr-3 text-right">Смен</th>
                    <th className="py-2 pr-3 text-right">Явка %</th>
                    <th className="py-2 pr-3 text-right">No-show</th>
                    <th className="py-2 pr-3 text-right">Опоздания</th>
                    <th className="py-2 pr-3 text-right">Ср. оценка</th>
                    <th className="py-2 pr-3 text-right">Ср. ставка</th>
                    <th className="py-2 text-right">Оборот</th>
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
          </section>

          {/* 2. Бенчмарк ставок по позициям */}
          <section className="card space-y-4">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-accent-600" />
              <h2 className="section-title">Разброс ставок по позициям (контроль перекосов)</h2>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              {posList.map((p) => (
                <div key={p.name} className="p-3.5 rounded-xl border border-ink-200/80 space-y-1">
                  <div className="font-semibold text-ink-900">{p.name}</div>
                  <div className="text-lg font-bold text-ink-900">{formatRub(p.avg)} ₽/ч <span className="text-xs font-normal text-ink-500">средняя</span></div>
                  <div className="text-xs text-ink-500 flex items-center gap-1">
                    от {formatRub(p.min)} до {formatRub(p.max)} ₽/ч ({p.count} смен)
                    {p.max > p.min * 1.3 && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 inline ml-1" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 3. Топ-лист и Чёрный список */}
          <div className="grid md:grid-cols-2 gap-6">
            <section className="card space-y-3">
              <div className="flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500" />
                <h2 className="section-title">Топ-лист отеля ({topWorkers.length})</h2>
              </div>
              {topWorkers.length === 0 ? (
                <p className="text-sm text-ink-500">Отмечайте лучших работников на чекауте — они попадут сюда.</p>
              ) : (
                <ul className="divide-y divide-ink-100 text-sm">
                  {topWorkers.map((c) => (
                    <li key={c.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-ink-900">{c.worker.name || c.worker.email}</div>
                        <div className="text-xs text-ink-500">{c.worker.phone || c.worker.email}{c.gradeNote ? ` · ${c.gradeNote}` : ""}</div>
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
                <p className="text-sm text-ink-500">Заблокированных работников пока нет.</p>
              ) : (
                <ul className="divide-y divide-ink-100 text-sm">
                  {blackWorkers.map((c) => (
                    <li key={c.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-ink-900">{c.worker.name || c.worker.email}</div>
                        <div className="text-xs text-ink-500">{c.worker.phone || c.worker.email}{c.gradeNote ? ` · ${c.gradeNote}` : ""}</div>
                      </div>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-ink-900 text-white">Заблокирован</span>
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
