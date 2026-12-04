import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Plus,
  Users,
  Bell,
  Briefcase,
  MapPin,
  Calendar,
  Wallet,
  Zap,
  ClipboardCheck,
  ShieldCheck,
  FileSpreadsheet,
  BarChart3,
  Settings,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { isBurned } from "@/lib/domain/feed-days";
import { getHotelContext } from "@/lib/domain/permissions";

const SHIFTS_LIMIT = 100;

export default async function HRDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");

  const ctx = await getHotelContext(user.id);
  if (!ctx) redirect("/onboarding/hr");

  // Если у сотрудника нет галочки "Смены/Агентства", сразу отправляем в его главный раздел
  if (!ctx.can("SHIFTS") && !ctx.can("AGENCIES")) {
    if (ctx.can("CHECKIN")) redirect("/hr/checkin");
    if (ctx.can("SECURITY")) redirect("/hr/security");
    if (ctx.can("TIMESHEET")) redirect("/hr/timesheet");
    if (ctx.can("ANALYTICS")) redirect("/hr/analytics");
    if (ctx.can("TEAM")) redirect("/hr/settings");
  }

  const shifts = await prisma.shift.findMany({
    where: {
      OR: [{ orgId: ctx.org.id }, { hrId: user.id }],
    },
    orderBy: { shiftStart: "asc" },
    include: {
      position: true,
      department: true,
      grade: true,
      _count: { select: { applications: { where: { status: "PENDING" } } } },
    },
    take: SHIFTS_LIMIT,
  });

  const now = new Date();
  const active = shifts.filter((s) => s.shiftEnd.getTime() > now.getTime());
  const archived = shifts
    .filter((s) => s.shiftEnd.getTime() <= now.getTime())
    .reverse();

  const open = active.filter((s) => s.status === "OPEN").length;
  const urgentOpen = active.filter((s) => s.status === "OPEN" && s.isUrgent).length;
  const totalHired = shifts.reduce((acc, s) => acc + s.hiredCount, 0);
  const totalPending = shifts.reduce((acc, s) => acc + s._count.applications, 0);

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs uppercase tracking-wide text-ink-500">
              Кабинет отеля{ctx.membership.department ? ` · ${ctx.membership.department}` : ""}
            </span>
            <span className={ctx.isPremium ? "badge-success" : "badge-muted"}>
              {ctx.isPremium ? "Premium" : "Freemium"}
            </span>
          </div>
          <h1 className="text-3xl font-bold text-ink-900">{ctx.org.name}</h1>
          {(ctx.org.address || user.hrProfile?.address) && (
            <div className="flex items-center gap-1.5 text-sm text-ink-500 mt-1">
              <MapPin className="w-3.5 h-3.5" />
              {ctx.org.address || user.hrProfile?.address}
            </div>
          )}
        </div>
        {ctx.can("SHIFTS") && (
          <Link href="/hr/shifts/new" className="btn-accent !px-5 !py-2.5">
            <Plus className="w-4 h-4" />
            Новая заявка на смену
          </Link>
        )}
      </div>

      {/* Быстрый доступ к разделам по галочкам прав */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {ctx.can("CHECKIN") && (
          <QuickTile href="/hr/checkin" icon={<ClipboardCheck className="w-4 h-4" />} title="Чекин и оценки" sub="Сегодня на объекте" />
        )}
        {ctx.can("SECURITY") && (
          <QuickTile href="/hr/security" icon={<ShieldCheck className="w-4 h-4" />} title="Очередь СБ" sub="Паспорта и допуски" />
        )}
        {ctx.can("TIMESHEET") && (
          <QuickTile href="/hr/timesheet" icon={<FileSpreadsheet className="w-4 h-4" />} title="Табель 1С / УПД" sub="Сверка и Диадок" />
        )}
        {ctx.can("ANALYTICS") && (
          <QuickTile href="/hr/analytics" icon={<BarChart3 className="w-4 h-4" />} title="Аналитика" sub={ctx.isPremium ? "SLA и рейтинги" : "Premium превью"} />
        )}
        {ctx.can("TEAM") && (
          <QuickTile href="/hr/settings" icon={<Settings className="w-4 h-4" />} title="Настройки" sub="Права, ЦФО, агентства" />
        )}
      </div>

      <div className="grid sm:grid-cols-4 gap-4">
        <Stat icon={<Briefcase className="w-4 h-4" />} label="Открытых заявок" value={open} />
        <Stat icon={<Zap className="w-4 h-4" />} label="Экстрастафф (<72ч)" value={urgentOpen} highlight={urgentOpen > 0} />
        <Stat icon={<Bell className="w-4 h-4" />} label="Новых кандидатов" value={totalPending} highlight={totalPending > 0} />
        <Stat icon={<Users className="w-4 h-4" />} label="Подтверждено всего" value={totalHired} />
      </div>

      <section>
        <h2 className="section-title mb-4">Актуальные смены отеля</h2>
        {active.length === 0 ? (
          <div className="card text-center py-12">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-ink-100 text-ink-500 mb-3">
              <Briefcase className="w-6 h-6" />
            </div>
            <p className="text-ink-600 mb-4">
              {archived.length > 0 ? "Предстоящих смен нет" : "Пока нет ни одной заявки на смену"}
            </p>
            {ctx.can("SHIFTS") && (
              <Link href="/hr/shifts/new" className="btn-primary">Создать первую заявку</Link>
            )}
          </div>
        ) : (
          <ul className="space-y-3">
            {active.map((s) => (
              <li key={s.id}>
                <Link href={`/hr/shifts/${s.id}`} className="card-interactive block cursor-pointer">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="badge-neutral">{s.position.name}</span>
                        {s.grade && <span className="badge-muted">{s.grade.name}</span>}
                        {s.department && <span className="badge-muted">{s.department.name}</span>}
                        {s.isUrgent && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800">
                            <Zap className="w-3 h-3" /> Экстрастафф
                          </span>
                        )}
                        {s.visibility === "AGENCIES_ONLY" ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-ink-100 text-ink-600">
                            Только агентства
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                            Агентства + биржа
                          </span>
                        )}
                        {s.status === "CLOSED" && <span className="badge-muted">Закрыта</span>}
                        {s._count.applications > 0 && (
                          <span className="badge-warning">
                            <Bell className="w-3 h-3" />
                            {s._count.applications} {s._count.applications === 1 ? "кандидат" : "кандидатов"}
                          </span>
                        )}
                      </div>
                      <h3 className="font-semibold text-ink-900 mb-1">{s.title}</h3>
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                        <span className="inline-flex items-center gap-1.5 text-ink-700">
                          <Calendar className="w-3.5 h-3.5 text-ink-400" />
                          {shiftLabel(s.shiftStart, s.shiftEnd)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-ink-700">
                          <Wallet className="w-3.5 h-3.5 text-ink-400" />
                          {s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч · ` : ""}
                          {formatRub(s.payment)} ₽/смена
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl font-bold text-ink-900">
                        {s.hiredCount}<span className="text-ink-400 text-base font-normal"> / {s.headcount}</span>
                      </div>
                      <div className="text-xs text-ink-500">подтверждено</div>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {archived.length > 0 && (
        <section>
          <details className="card">
            <summary className="cursor-pointer text-sm text-ink-600 select-none">
              Прошедшие смены ({archived.length})
            </summary>
            <ul className="mt-3 space-y-2">
              {archived.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 flex-wrap text-sm">
                  <Link href={`/hr/shifts/${s.id}`} className="text-ink-700 hover:text-ink-900 underline">
                    {s.title}{s.department ? ` · ${s.department.name}` : ""}
                  </Link>
                  <span className="text-ink-500">
                    {shiftLabel(s.shiftStart, s.shiftEnd)} ·{" "}
                    {isBurned(s, now) ? (
                      <span className="text-red-600">
                        недобор ({s.hiredCount} из {s.headcount})
                      </span>
                    ) : (
                      <>закрыта: {s.hiredCount} из {s.headcount}</>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
    </div>
  );
}

function QuickTile({
  href,
  icon,
  title,
  sub,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  sub: string;
}) {
  return (
    <Link href={href} className="card-interactive !p-4 flex flex-col gap-1">
      <div className="inline-flex items-center gap-1.5 font-semibold text-sm text-ink-900">
        <span className="text-accent-600">{icon}</span>
        {title}
      </div>
      <div className="text-xs text-ink-500">{sub}</div>
    </Link>
  );
}

function Stat({ icon, label, value, highlight }: { icon: React.ReactNode; label: string; value: number; highlight?: boolean }) {
  return (
    <div className={`card !p-5 ${highlight ? "border-accent-200 bg-accent-50/30" : ""}`}>
      <div className="flex items-center gap-2 text-ink-500 mb-2">
        {icon}
        <span className="text-xs uppercase tracking-wide">{label}</span>
      </div>
      <div className="text-3xl font-bold text-ink-900">{value}</div>
    </div>
  );
}
