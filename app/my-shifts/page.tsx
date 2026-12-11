import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Building2,
  Calendar,
  Wallet,
  MapPin,
  Phone,
  CheckCircle2,
  Clock,
  ArrowRight,
  CalendarCheck2,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { plural } from "@/lib/domain/seats";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { netAfterCommission, netRateForProvider, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import { billableHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { overlaps } from "@/lib/domain/availability";
import { WorkerCalendar, type WorkerCalendarItem } from "../applications/WorkerCalendar";

export const dynamic = "force-dynamic";

const PAYOUT_BADGE: Record<string, { label: string; cls: string }> = {
  PAID: { label: "Выплачено", cls: "bg-[#ECFCCB] text-[#3F6212]" },
  SENT: { label: "Выплата в пути", cls: "bg-[#EEF2FF] text-[#4338CA]" },
  READY: { label: "Готово к выплате", cls: "bg-[#F4F4F5] text-black/70" },
  PENDING: { label: "Ожидает расчёта", cls: "bg-[#F4F4F5] text-black/55" },
};

export default async function MyShiftsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=WORKER");
  if (user.role !== "WORKER") redirect("/");

  const apps = await prisma.application.findMany({
    where: {
      workerId: user.id,
      status: { in: ["HIRED", "PENDING"] },
    },
    orderBy: { shift: { shiftStart: "asc" } },
    include: {
      agency: { select: { name: true } },
      shift: {
        include: {
          position: true,
          org: {
            select: {
              name: true,
              contactName: true,
              contactPhone: true,
              contactEmail: true,
            },
          },
          hr: { include: { hrProfile: true } },
        },
      },
    },
    take: 150,
  });

  const now = new Date();
  const hiredApps = apps.filter((a) => a.status === "HIRED");
  const pendingCount = apps.filter(
    (a) => a.status === "PENDING" && a.shift.status !== "CANCELLED",
  ).length;

  const isCompletedShift = (a: (typeof hiredApps)[number]) =>
    a.shift.status === "CANCELLED" ||
    Boolean(a.supervisorConfirmedAt) ||
    a.outcome === "SHOWED" ||
    a.outcome === "NO_SHOW" ||
    (new Date(a.shift.shiftEnd).getTime() <= now.getTime() && !(a.checkedInAt && !a.checkedOutAt));

  const activeShifts = hiredApps
    .filter((a) => !isCompletedShift(a))
    .sort((a, b) => a.shift.shiftStart.getTime() - b.shift.shiftStart.getTime());

  const completedShifts = hiredApps
    .filter((a) => isCompletedShift(a))
    .sort((a, b) => b.shift.shiftStart.getTime() - a.shift.shiftStart.getTime());

  const activeHiredForCalendar = hiredApps.filter((a) => a.shift.status !== "CANCELLED");
  const calendarItems: WorkerCalendarItem[] = apps
    .filter((a) => a.shift.status !== "CANCELLED")
    .map((a) => {
      const conflict =
        a.status === "PENDING"
          ? activeHiredForCalendar.find(
              (h) =>
                h.shiftId !== a.shiftId &&
                overlaps(
                  a.shift.shiftStart,
                  a.shift.shiftEnd,
                  h.shift.shiftStart,
                  h.shift.shiftEnd,
                ),
            )
          : undefined;
      return {
        appId: a.id,
        shiftId: a.shift.id,
        title: a.shift.title,
        positionName: a.shift.position.name,
        employerName:
          a.shift.org?.name || a.shift.hr.hrProfile?.hotelName || "Работодатель",
        address: a.shift.address,
        payment: a.shift.payment,
        status: a.status === "HIRED" ? "HIRED" : "PENDING",
        initiator: a.initiator,
        shiftStartIso: a.shift.shiftStart.toISOString(),
        shiftEndIso: a.shift.shiftEnd.toISOString(),
        whenLabel: shiftLabel(a.shift.shiftStart, a.shift.shiftEnd),
        hasConflictWithHired: Boolean(conflict),
        conflictTitle: conflict?.shift.title ?? null,
      };
    });

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10 pb-10 space-y-8">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold mb-1">Мои смены</h1>
          <p className="text-ink-500 text-sm">
            Подтверждённые смены, на которые вы записаны: {activeShifts.length}{" "}
            {plural(activeShifts.length, "предстоящая", "предстоящие", "предстоящих")}
            {completedShifts.length > 0 ? ` · ${completedShifts.length} завершённых` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {pendingCount > 0 && (
            <Link href="/applications" className="btn-secondary !py-2 !px-3.5 text-xs">
              Отклики на рассмотрении ({pendingCount})
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
          <Link href="/feed" className="btn-primary !py-2 !px-4 text-xs">
            Поиск смен
          </Link>
        </div>
      </div>

      <WorkerCalendar items={calendarItems} todayIso={now.toISOString()} />

      {/* Предстоящие и идущие сейчас смены */}
      <section className="space-y-4">
        <h2 className="section-title">
          Предстоящие и текущие смены
          {activeShifts.length > 0 && (
            <span className="ml-2 inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
              {activeShifts.length}
            </span>
          )}
        </h2>

        {activeShifts.length === 0 ? (
          <div className="card text-center py-8">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-ink-100 text-ink-500 mb-3">
              <CalendarCheck2 className="w-6 h-6" />
            </div>
            <p className="text-ink-700 font-medium mb-1">Пока нет подтверждённых смен</p>
            <p className="text-ink-500 mb-4 text-sm">
              Как только работодатель подтвердит ваш отклик или вы примете приглашение, смена появится здесь.
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <Link href="/feed" className="btn-primary">Найти смену</Link>
              {pendingCount > 0 && (
                <Link href="/applications" className="btn-secondary">
                  Мои отклики ({pendingCount})
                </Link>
              )}
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {activeShifts.map((a) => {
              const employerName =
                a.shift.org?.name || a.shift.hr.hrProfile?.hotelName || "Работодатель";
              const isInProgress =
                Boolean(a.checkedInAt && !a.checkedOutAt) ||
                (a.shift.shiftStart.getTime() <= now.getTime() &&
                  a.shift.shiftEnd.getTime() > now.getTime());
              const netPay = netRateForProvider(a.shift.payment);
              const contactPhone = a.shift.org?.contactPhone;
              const contactName = a.shift.org?.contactName;

              return (
                <li key={a.id}>
                  <Link href={`/shift/${a.shift.id}`} className="card-interactive block cursor-pointer">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="badge-neutral">{a.shift.position.name}</span>
                          {isInProgress ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                              <Clock className="w-3 h-3" />
                              Идёт сейчас
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              Вы записаны
                            </span>
                          )}
                          {a.initiator === "AGENCY" && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F4F4F5] text-black/65">
                              Через агентство{a.agency?.name ? `: ${a.agency.name}` : ""}
                            </span>
                          )}
                        </div>

                        <h3 className="font-semibold text-ink-900">{a.shift.title}</h3>

                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                          <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
                            <Calendar className="w-3.5 h-3.5 text-accent-500" />
                            {shiftLabel(a.shift.shiftStart, a.shift.shiftEnd)}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
                            <Wallet className="w-3.5 h-3.5 text-accent-500" />
                            {formatRub(netPay)} ₽
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-ink-700">
                            <Building2 className="w-3.5 h-3.5 text-ink-400" />
                            {employerName}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
                          {a.shift.address && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-ink-400 shrink-0" />
                              {a.shift.address}
                            </span>
                          )}
                          {(contactPhone || contactName) && (
                            <span className="inline-flex items-center gap-1 text-ink-700">
                              <Phone className="w-3 h-3 text-ink-400 shrink-0" />
                              {[contactName, contactPhone].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Завершённые смены */}
      {completedShifts.length > 0 && (
        <section className="space-y-4">
          <h2 className="section-title">Завершённые смены</h2>
          <ul className="space-y-3">
            {completedShifts.map((a) => {
              const employerName =
                a.shift.org?.name || a.shift.hr.hrProfile?.hotelName || "Работодатель";
              const isCancelled = a.shift.status === "CANCELLED";
              const isNoShow = a.outcome === "NO_SHOW";
              const hours = isCancelled || isNoShow ? 0 : billableHoursOf(a, a.shift);
              const rate = effectiveHourlyRate(a, a.shift);
              const factPay =
                hours > 0
                  ? Math.round(netAfterCommission(hours * rate, PLATFORM_COMMISSION_PCT))
                  : netRateForProvider(a.shift.payment);
              const payoutBadge = PAYOUT_BADGE[a.payoutStatus] ?? PAYOUT_BADGE.PENDING;

              return (
                <li key={a.id}>
                  <Link href={`/shift/${a.shift.id}`} className="card-interactive block cursor-pointer">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="badge-neutral">{a.shift.position.name}</span>
                          {isCancelled ? (
                            <span className="badge-muted">Смена отменена</span>
                          ) : isNoShow ? (
                            <span className="badge-muted">Невыход</span>
                          ) : (
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${payoutBadge.cls}`}>
                              {payoutBadge.label}
                            </span>
                          )}
                        </div>

                        <h3 className="font-semibold text-ink-900">{a.shift.title}</h3>

                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                          <span className="inline-flex items-center gap-1.5 text-ink-700">
                            <Calendar className="w-3.5 h-3.5 text-ink-400" />
                            {shiftLabel(a.shift.shiftStart, a.shift.shiftEnd)}
                          </span>
                          {!isCancelled && !isNoShow && (
                            <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
                              <Wallet className="w-3.5 h-3.5 text-accent-500" />
                              {formatRub(factPay)} ₽{hours > 0 ? ` · ${hours} ч` : ""}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 text-ink-600">
                            <Building2 className="w-3.5 h-3.5 text-ink-400" />
                            {employerName}
                          </span>
                        </div>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
