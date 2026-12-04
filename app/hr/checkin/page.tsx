import { redirect } from "next/navigation";
import { ClipboardCheck, Clock, CheckCircle2, XCircle, Star, Ban, ShieldCheck, AlertTriangle } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { detectShiftAnomalies } from "@/lib/domain/bruno";
import { shiftLabel } from "@/lib/datetime";
import { checkInWorker, markWorkerNoShow, confirmCheckoutAndRate } from "./actions";

export const dynamic = "force-dynamic";

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default async function CheckinBoardPage({
  searchParams,
}: {
  searchParams: { date?: string; scope?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("CHECKIN")) redirect("/hr");

  const scope = searchParams.scope || "recent";
  const selectedDate = searchParams.date || toYmd(new Date());

  let startFilter: Date;
  let endFilter: Date;
  if (scope === "day") {
    startFilter = new Date(`${selectedDate}T00:00:00`);
    endFilter = new Date(`${selectedDate}T23:59:59`);
  } else {
    // По умолчанию показываем последние 14 дней + ближайшие 3 дня, чтобы удобно закрывать хвосты и сегодняшние смены
    const now = new Date();
    startFilter = new Date(now.getTime() - 14 * 86_400_000);
    endFilter = new Date(now.getTime() + 3 * 86_400_000);
  }

  const apps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      shift: {
        OR: [{ orgId: ctx.org.id }, { hrId: user.id }],
        shiftStart: { gte: startFilter, lte: endFilter },
      },
    },
    include: {
      worker: true,
      agency: true,
      shift: { include: { position: true, department: true, grade: true } },
    },
    orderBy: [{ supervisorConfirmedAt: "asc" }, { shift: { shiftStart: "desc" } }],
    take: 150,
  });

  const workerIds = Array.from(new Set(apps.map((a) => a.workerId)));
  const clearances = workerIds.length
    ? await prisma.workerOrgClearance.findMany({
        where: { orgId: ctx.org.id, workerId: { in: workerIds } },
      })
    : [];
  const clearanceByWorker = new Map(clearances.map((c) => [c.workerId, c]));

  const pendingConfirm = apps.filter((a) => !a.supervisorConfirmedAt).length;
  const confirmedCount = apps.filter((a) => Boolean(a.supervisorConfirmedAt)).length;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Замена «Бруно» и бумажных графиков</div>
          <h1 className="text-3xl font-bold text-ink-900">Чекин, часы и оценка смен</h1>
          <p className="text-sm text-ink-500 mt-1">
            Подтверждённые здесь часы сразу попадают в табель 1С и УПД Диадока — споры в конце месяца исчезают.
          </p>
        </div>

        <form method="get" className="flex items-center gap-2 flex-wrap">
          <input type="hidden" name="scope" value="day" />
          <input
            type="date"
            name="date"
            defaultValue={selectedDate}
            className="input !py-1.5 text-sm w-40"
          />
          <button className="btn-secondary !py-1.5 !px-3 text-sm">Показать день</button>
          <a href="/hr/checkin?scope=recent" className={scope === "recent" ? "chip-active" : "chip-default"}>
            Текущие и недавние
          </a>
        </form>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Всего выходов в выборке</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{apps.length}</div>
        </div>
        <div className="card !p-4 border-amber-200 bg-amber-50/30">
          <div className="text-xs uppercase text-amber-800">Ждут отметки / закрытия</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{pendingConfirm}</div>
        </div>
        <div className="card !p-4 border-emerald-200 bg-emerald-50/30">
          <div className="text-xs uppercase text-emerald-800">Подтверждено в табель</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{confirmedCount}</div>
        </div>
      </div>

      {apps.length === 0 ? (
        <div className="card text-center py-12 text-ink-500 text-sm">
          На выбранный период нет подтверждённых выходов персонала.
        </div>
      ) : (
        <ul className="space-y-4">
          {apps.map((a) => {
            const planned = plannedHoursOf(a.shift);
            const actualH =
              a.actualMinutes != null ? Math.round((a.actualMinutes / 60) * 100) / 100 : planned;
            const rate = effectiveHourlyRate(a, a.shift);
            const cl = clearanceByWorker.get(a.workerId);
            const isDone = Boolean(a.supervisorConfirmedAt);
            const nowMs = Date.now();
            const forgotCheckout =
              Boolean(a.checkedInAt) &&
              !isDone &&
              nowMs > a.shift.shiftEnd.getTime() + 2 * 3_600_000;
            const anomalies = detectShiftAnomalies({
              actualMinutes: a.actualMinutes,
              plannedMinutes: Math.round(planned * 60),
              remarks: forgotCheckout ? "Завершена принудительно" : null,
            });
            const hasAnomaly = anomalies.length > 0;

            return (
              <li
                key={a.id}
                className={`card space-y-3 ${
                  hasAnomaly
                    ? "border-red-300 bg-red-50/20"
                    : isDone
                      ? "border-emerald-200/80 bg-emerald-50/10"
                      : ""
                }`}
              >
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-ink-900 text-base">
                        {a.worker.name || a.worker.email}
                      </span>
                      <span className="badge-neutral">{a.shift.position.name}</span>
                      {a.shift.department && (
                        <span className="badge-muted">{a.shift.department.name}</span>
                      )}
                      {a.agency && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-ink-100 text-ink-700">
                          {a.agency.name} · {rate} ₽/ч
                        </span>
                      )}
                      {cl?.sbStatus === "APPROVED" && (
                        <span className="badge-success inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" /> СБ ок
                        </span>
                      )}
                      {cl?.listStatus === "TOP" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-900">
                          <Star className="w-3 h-3" /> Топ
                        </span>
                      )}
                      {cl?.listStatus === "BLACKLIST" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-ink-900 text-white">
                          <Ban className="w-3 h-3" /> ЧС
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-ink-500 mt-1 flex flex-wrap gap-3">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" /> {shiftLabel(a.shift.shiftStart, a.shift.shiftEnd)} (план {planned} ч)
                      </span>
                      {a.worker.phone && <span>{a.worker.phone}</span>}
                      {a.checkedInAt && (
                        <span className="text-emerald-700 font-medium">
                          Чекин: {a.checkedInAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                          {a.lateMinutes > 0 ? ` (опоздание ${a.lateMinutes} мин)` : ""}
                        </span>
                      )}
                    </div>
                  </div>

                  {!isDone && (
                    <div className="flex items-center gap-2">
                      {!a.checkedInAt && (
                        <form action={checkInWorker}>
                          <input type="hidden" name="appId" value={a.id} />
                          <button className="btn-accent !py-1.5 !px-3 text-xs">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Пришёл (чекин)
                          </button>
                        </form>
                      )}
                      <form action={markWorkerNoShow}>
                        <input type="hidden" name="appId" value={a.id} />
                        <button className="btn-secondary !py-1.5 !px-3 text-xs text-red-700">
                          <XCircle className="w-3.5 h-3.5" /> Не вышел
                        </button>
                      </form>
                    </div>
                  )}

                  {isDone && (
                    <span className={a.outcome === "NO_SHOW" ? "badge-warning" : "badge-success"}>
                      {a.outcome === "NO_SHOW"
                        ? "Невыход (0 ч)"
                        : `Подтверждено: ${actualH} ч${a.supervisorRating ? ` · ★ ${a.supervisorRating}` : ""}`}
                    </span>
                  )}
                </div>

                {hasAnomaly && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="font-semibold">Защита от аномалий чекина (как в Bruno):</div>
                      {anomalies.map((an, idx) => (
                        <div key={idx}>• {an.label}</div>
                      ))}
                      <div className="text-red-700">
                        Лишние часы не попадут в табель и УПД автоматически — проверьте и подтвердите фактическое время ниже.
                      </div>
                    </div>
                  </div>
                )}

                {/* Форма быстрого закрытия смены и 5-секундной оценки */}
                <form
                  action={confirmCheckoutAndRate}
                  className="pt-3 border-t border-ink-100 grid sm:grid-cols-6 gap-2 items-end"
                >
                  <input type="hidden" name="appId" value={a.id} />
                  <div>
                    <label className="text-[11px] text-ink-500 block mb-0.5">Факт часов</label>
                    <input
                      name="actualHours"
                      type="number"
                      step="0.5"
                      min="0"
                      max="24"
                      defaultValue={actualH}
                      className="input !py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 block mb-0.5">Опозд., мин</label>
                    <input
                      name="lateMinutes"
                      type="number"
                      min="0"
                      defaultValue={a.lateMinutes}
                      className="input !py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 block mb-0.5">Оценка (1–5)</label>
                    <select name="rating" defaultValue={a.supervisorRating ?? 5} className="input !py-1.5 text-sm">
                      <option value={5}>★★★★★ 5</option>
                      <option value={4}>★★★★ 4</option>
                      <option value={3}>★★★ 3</option>
                      <option value={2}>★★ 2</option>
                      <option value={1}>★ 1</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 block mb-0.5">Список отеля</label>
                    <select name="listStatus" defaultValue={cl?.listStatus ?? "NONE"} className="input !py-1.5 text-sm">
                      <option value="NONE">Обычный</option>
                      <option value="TOP">⭐ В Топ (звать ещё)</option>
                      <option value="BLACKLIST">⛔ В Чёрный список</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 block mb-0.5">Комментарий</label>
                    <input
                      name="note"
                      defaultValue={a.supervisorNote ?? ""}
                      placeholder="Грейд / заметка"
                      className="input !py-1.5 text-sm"
                    />
                  </div>
                  <button className="btn-primary !py-1.5 !px-3 text-xs h-[34px]">
                    <ClipboardCheck className="w-3.5 h-3.5" /> {isDone ? "Обновить" : "Закрыть смену"}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
