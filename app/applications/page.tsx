import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Building2, Calendar, Wallet, Newspaper, CheckCircle2, X, MessageSquare,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { plural } from "@/lib/domain/seats";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { isShiftExpired } from "@/lib/domain/feed-days";
import { netRateForProvider } from "@/lib/domain/finance";
import { overlaps } from "@/lib/domain/availability";
import { acceptInvitation, declineInvitation } from "./actions";
import { WorkerCalendar, type WorkerCalendarItem } from "./WorkerCalendar";

const STATUS_CLASS: Record<string, string> = {
  PENDING: "badge-warning",
  HIRED: "badge-success",
  REJECTED: "badge-muted",
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: "На рассмотрении",
  HIRED: "Подтверждено",
  REJECTED: "Отклонено",
};

const APPS_LIMIT = 100;

export const dynamic = "force-dynamic";

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams?: { error?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=WORKER");
  if (user.role !== "WORKER") redirect("/");

  const apps = await prisma.application.findMany({
    where: { workerId: user.id },
    orderBy: { createdAt: "desc" },
    include: {
      agency: { select: { name: true } },
      shift: {
        include: {
          position: true,
          org: { select: { name: true } },
          hr: { include: { hrProfile: true } },
        },
      },
    },
    take: APPS_LIMIT,
  });

  const invitations = apps.filter((a) => a.initiator === "HR");
  const myApps = apps.filter((a) => a.initiator === "WORKER" || a.initiator === "AGENCY");

  const hiredApps = apps.filter(
    (a) => a.status === "HIRED" && a.shift.status !== "CANCELLED",
  );
  const calendarItems: WorkerCalendarItem[] = apps
    .filter(
      (a) =>
        (a.status === "HIRED" || a.status === "PENDING") &&
        a.shift.status !== "CANCELLED",
    )
    .map((a) => {
      const conflict =
        a.status === "PENDING"
          ? hiredApps.find(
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
  const now = new Date();

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10 pb-10 space-y-8">
      <div>
        <h1 className="text-3xl font-bold mb-1">Заявки и приглашения</h1>
        <p className="text-ink-500 text-sm">{apps.length} {plural(apps.length, "запись", "записи", "записей")}</p>
      </div>

      {searchParams?.error && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          {searchParams.error === "conflict"
            ? "У вас уже есть подтверждённая смена на пересекающееся время."
            : searchParams.error === "no_seats"
              ? "Все места на эту смену уже заняты."
              : searchParams.error === "expired"
                ? "Смена уже началась — принять приглашение больше нельзя."
                : "Не удалось принять приглашение на эту смену."}
        </div>
      )}

      <WorkerCalendar items={calendarItems} todayIso={now.toISOString()} />

      {/* Invitations from HR */}
      <section>
        <h2 className="section-title mb-4">
          Приглашения от работодателей{" "}
          {invitations.filter((i) => i.status === "PENDING").length > 0 && (
            <span className="ml-2 badge-warning">
              {invitations.filter((i) => i.status === "PENDING").length} новых
            </span>
          )}
        </h2>
        {invitations.length === 0 ? (
          <div className="card text-center text-sm text-ink-500 py-6">
            Приглашений пока нет
          </div>
        ) : (
          <ul className="space-y-3">
            {invitations.map((a) => <InvitationCard key={a.id} a={a} />)}
          </ul>
        )}
      </section>

      {/* My applications */}
      <section>
        <h2 className="section-title mb-4">Мои заявки</h2>
        {myApps.length === 0 ? (
          <div className="card text-center py-8">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-ink-100 text-ink-500 mb-3">
              <Newspaper className="w-6 h-6" />
            </div>
            <p className="text-ink-600 mb-3 text-sm">Заявок нет</p>
            <Link href="/feed" className="btn-primary">Открыть ленту</Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {myApps.map((a) => <MyAppCard key={a.id} a={a} />)}
          </ul>
        )}
      </section>

      {apps.length === APPS_LIMIT && (
        <p className="text-sm text-ink-500">Показаны первые {APPS_LIMIT} — уточните фильтр</p>
      )}
    </div>
  );
}

function InvitationCard({ a }: { a: any }) {
  const isCancelled = a.shift.status === "CANCELLED";
  const isClosed = a.shift.status === "CLOSED" || isCancelled;
  const isPast = isShiftExpired({
    kind: a.shift.kind,
    shiftStart: new Date(a.shift.shiftStart),
    shiftEnd: new Date(a.shift.shiftEnd),
  });
  const showLabel =
    a.status === "PENDING" && isCancelled
      ? "Смена отменена"
      : a.status === "PENDING" && isClosed
        ? "Смена закрыта"
        : a.status === "PENDING" && isPast
          ? "Смена уже началась"
          : STATUS_LABEL[a.status];
  const showClass =
    a.status === "PENDING" && (isClosed || isPast) ? "badge-muted" : STATUS_CLASS[a.status];
  const canAct = a.status === "PENDING" && !isClosed && !isPast;

  return (
    <li className="card">
      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <span className="badge-neutral">{a.shift.position.name}</span>
            <span className={showClass}>{showLabel}</span>
          </div>
          <Link href={`/shift/${a.shift.id}`} className="font-semibold text-ink-900 hover:underline">
            {a.shift.title}
          </Link>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm mt-1.5">
            <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
              <Calendar className="w-3.5 h-3.5 text-accent-500" />
              {shiftLabel(a.shift.shiftStart, a.shift.shiftEnd)}
            </span>
            <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
              <Wallet className="w-3.5 h-3.5 text-accent-500" />
              {formatRub(netRateForProvider(a.shift.payment))} ₽
            </span>
            <span className="inline-flex items-center gap-1.5 text-ink-700">
              <Building2 className="w-3.5 h-3.5 text-ink-400" />
              {a.shift.org?.name || a.shift.hr.hrProfile?.hotelName || "Работодатель"}
            </span>
          </div>
        </div>
      </div>

      {a.message && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-ink-50 text-sm text-ink-700 mb-3">
          <MessageSquare className="w-4 h-4 text-ink-400 mt-0.5 shrink-0" />
          {a.message}
        </div>
      )}

      {canAct && (
        <div className="flex gap-2 pt-2">
          <form action={acceptInvitation} className="flex-1">
            <input type="hidden" name="appId" value={a.id} />
            <button className="btn-accent w-full">
              <CheckCircle2 className="w-4 h-4" />
              Принять
            </button>
          </form>
          <form action={declineInvitation}>
            <input type="hidden" name="appId" value={a.id} />
            <button className="btn-secondary" title="Отклонить">
              <X className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </li>
  );
}

function MyAppCard({ a }: { a: any }) {
  const isCancelled = a.shift.status === "CANCELLED";
  const isClosed = a.shift.status === "CLOSED";
  const showLabel =
    isCancelled && a.status !== "HIRED"
      ? "Смена отменена"
      : a.status === "PENDING" && isClosed
        ? "Смена закрыта"
        : STATUS_LABEL[a.status];
  const showClass =
    (isCancelled && a.status !== "HIRED") || (a.status === "PENDING" && isClosed)
      ? "badge-muted"
      : STATUS_CLASS[a.status];

  return (
    <li>
      <Link href={`/shift/${a.shift.id}`} className="card-interactive block cursor-pointer">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="badge-neutral">{a.shift.position.name}</span>
              {a.initiator === "AGENCY" && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                  Через агентство{a.agency?.name ? `: ${a.agency.name}` : ""}
                </span>
              )}
            </div>
            <h3 className="font-semibold text-ink-900 mb-2">{a.shift.title}</h3>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
                <Calendar className="w-3.5 h-3.5 text-accent-500" />
                {shiftLabel(a.shift.shiftStart, a.shift.shiftEnd)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-ink-900 font-medium">
                <Wallet className="w-3.5 h-3.5 text-accent-500" />
                {formatRub(netRateForProvider(a.shift.payment))} ₽
              </span>
              <span className="inline-flex items-center gap-1.5 text-ink-700">
                <Building2 className="w-3.5 h-3.5 text-ink-400" />
                {a.shift.org?.name || a.shift.hr.hrProfile?.hotelName || "Работодатель"}
              </span>
            </div>
          </div>
          <span className={showClass}>{showLabel}</span>
        </div>
      </Link>
    </li>
  );
}

