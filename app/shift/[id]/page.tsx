import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft, MapPin, Users, Wallet, Building2, Phone, Mail,
  CheckCircle2, XCircle, Clock, Calendar,
} from "lucide-react";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { applyToShift, withdrawApplication } from "./actions";
import { acceptInvitation, declineInvitation } from "@/app/applications/actions";
import { seatsLabelForWorker } from "@/lib/domain/seats";
import { REVIEW_WINDOW_DAYS } from "@/lib/domain/reviews";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";
import { isShiftExpired } from "@/lib/domain/feed-days";
import { checkGradeEligibility, gradeMeta } from "@/lib/domain/grades";
import {
  calculateWorkerShiftBreakdown,
  netRateForProvider,
  type WorkerTaxStatus,
} from "@/lib/domain/finance";
import { findOverlappingHiredShift } from "@/lib/domain/availability";
import { formatRub, shiftLabel } from "@/lib/datetime";
import { ShiftPerksBadges } from "@/app/_components/ShiftPerksBadges";
import { ShiftFileList } from "@/app/_components/ShiftFileList";
import { ReviewForm } from "@/app/_components/ReviewForm";
import { buildJobPostingJsonLd, safeJsonLd } from "@/lib/seo";

export async function generateMetadata({
  params,
}: {
  params: { id: string };
}): Promise<Metadata> {
  const shift = await prisma.shift.findUnique({
    where: { id: params.id },
    include: {
      position: { select: { name: true } },
      org: { select: { name: true } },
    },
  });
  if (!shift || shift.visibility !== "PUBLIC") {
    return {
      title: "Смена в отеле",
      robots: { index: false, follow: false },
    };
  }
  const netPay = netRateForProvider(shift.payment);
  const employer = shift.org?.name || "Отель";
  const cityPart = shift.city ? ` (${shift.city})` : "";
  return {
    title: `${shift.title} — ${shift.position.name}${cityPart}, ${netPay.toLocaleString("ru-RU")} ₽`,
    description: `Свободная смена ${shift.position.name} в ${employer}${cityPart}. Чистая оплата на руки ${netPay.toLocaleString("ru-RU")} ₽, автовыплата по СБП через Jump.Finance с чеком НПД.`,
    alternates: { canonical: `https://horecago.tech/shift/${shift.id}` },
    ...(shift.status !== "OPEN" ? { robots: { index: false, follow: true } } : {}),
  };
}


/** Условия смены человеческой строкой — работник должен понимать, за что борется. */
function requirementsLine(shift: {
  city: string | null;
  metro: string | null;
  requireMedBook: boolean;
  requireWorkPermit: boolean;
  requiredGrade?: string | null;
}): string {
  const parts: string[] = [];
  const reqGrade = gradeMeta(shift.requiredGrade);
  if (reqGrade) parts.push(`грейд не ниже «${reqGrade.fullLabel}»`);
  if (shift.city?.trim()) parts.push(shift.city.trim());
  if (shift.metro?.trim()) parts.push(`метро ${shift.metro.trim()}`);
  if (shift.requireMedBook) parts.push("действующая медкнижка");
  if (shift.requireWorkPermit) parts.push("разрешение на работу");
  return parts.join(", ");
}

export const dynamic = "force-dynamic";

export default async function ShiftPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { notice?: string };
}) {
  const shift = await prisma.shift.findUnique({
    where: { id: params.id },
    include: {
      position: true,
      org: { select: { name: true, contactName: true, contactPhone: true, contactEmail: true } },
      hr: { include: { hrProfile: true } },
      files: true,
    },
  });
  if (!shift) notFound();

  const user = await getCurrentUser();
  const [myApp, myReview, activeAgencyRep, myHotelMembership, mySkill, overlappingShift] = user
    ? await Promise.all([
        prisma.application.findUnique({
          where: { shiftId_workerId: { shiftId: shift.id, workerId: user.id } },
        }),
        prisma.review.findFirst({
          where: { shiftId: shift.id, authorId: user.id },
        }),
        user.role === "WORKER"
          ? prisma.representation.findFirst({
              where: { workerId: user.id, status: "ACTIVE" },
              select: { agencyId: true },
            })
          : Promise.resolve(null),
        shift.orgId
          ? prisma.membership.findUnique({
              where: { userId_orgId: { userId: user.id, orgId: shift.orgId } },
              select: { role: true },
            })
          : Promise.resolve(null),
        user.role === "WORKER"
          ? prisma.workerSkill.findUnique({
              where: { workerId_positionId: { workerId: user.id, positionId: shift.positionId } },
              select: { grade: true },
            })
          : Promise.resolve(null),
        user.role === "WORKER"
          ? findOverlappingHiredShift(user.id, shift.shiftStart, shift.shiftEnd, shift.id)
          : Promise.resolve(null),
      ])
    : [null, null, null, null, null, null];

  // Не показываем внутренние неподтверждённые заявки супервайзера (REQUESTED) посторонним
  if (shift.status === "REQUESTED" && !myHotelMembership) {
    notFound();
  }
  // Закрытые для открытого рынка смены (AGENCIES_ONLY) не показываем анонимным посетителям
  if (
    shift.visibility === "AGENCIES_ONLY" &&
    !myHotelMembership &&
    user?.role !== "AGENCY" &&
    !activeAgencyRep &&
    !myApp
  ) {
    notFound();
  }

  const nowMs = Date.now();
  const withinReviewWindow = nowMs - shift.shiftEnd.getTime() <= REVIEW_WINDOW_DAYS * 86_400_000;
  const canReview =
    myApp?.status === "HIRED" &&
    myApp.outcome === "SHOWED" &&
    shift.shiftEnd.getTime() <= nowMs &&
    withinReviewWindow &&
    !myReview;
  const isClosed = shift.status === "CLOSED" || shift.status === "CANCELLED";
  const isPast = isShiftExpired(shift, new Date(nowMs));
  const isAgencyOnlyBlocked = shift.visibility === "AGENCIES_ONLY";
  const reqGrade = gradeMeta(shift.requiredGrade);
  const gradeCheck =
    user?.role === "WORKER"
      ? checkGradeEligibility(shift.requiredGrade, mySkill?.grade)
      : { allowed: true as const, reason: "OK" as const, required: reqGrade, current: null };
  const workerTaxStatus: WorkerTaxStatus =
    user?.workerProfile?.taxStatus === "IP"
      ? "IP"
      : user?.workerProfile?.taxStatus === "IP_NPD"
        ? "IP_NPD"
        : "NPD";
  const showWorkerPayoutBreakdown = !myHotelMembership && user?.role !== "AGENCY";
  const workerBreakdown = showWorkerPayoutBreakdown
    ? calculateWorkerShiftBreakdown(shift.payment, undefined, workerTaxStatus)
    : null;
  const employerName = shift.org?.name || shift.hr.hrProfile?.hotelName || "Работодатель";
  const reqs = requirementsLine(shift);
  const showJobPostingJsonLd = shift.visibility === "PUBLIC" && shift.status === "OPEN";
  const jobPostingJsonLd = showJobPostingJsonLd
    ? buildJobPostingJsonLd({
        id: shift.id,
        title: shift.title,
        description: shift.description,
        positionName: shift.position.name,
        employerName,
        city: shift.city,
        address: shift.address,
        netPaymentRub: netRateForProvider(shift.payment),
        shiftStart: shift.shiftStart,
        shiftEnd: shift.shiftEnd,
        createdAt: shift.createdAt,
      })
    : null;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
      {jobPostingJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jobPostingJsonLd) }}
        />
      )}
      <Link href="/feed" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="w-4 h-4" /> К ленте
      </Link>

      {searchParams?.notice === "unavailable" && (
        <div className="rounded-2xl bg-[#FEF3C7] px-4 py-3 text-sm text-[#92400E]">
          Запись на эту смену сейчас недоступна. Посмотрите другие актуальные смены в ленте.
        </div>
      )}
      {searchParams?.notice === "agency_only" && (
        <div className="rounded-2xl bg-[#EEF2FF] px-4 py-3 text-sm text-[#3730A3]">
          Подача на эту смену выполняется через ваше HR-агентство.
        </div>
      )}
      {searchParams?.notice === "withdrawn" && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-black/70">
          Вы отозвали отклик на эту смену.
        </div>
      )}
      {searchParams?.notice === "grade_mismatch" && reqGrade && (
        <div className="rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 text-sm text-[#9F1239]">
          Отклик недоступен: для этой смены требуется уровень не ниже «{reqGrade.fullLabel}» по специальности «{shift.position.name}».
        </div>
      )}
      {searchParams?.notice === "time_conflict" && (
        <div className="rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 text-sm text-[#9F1239]">
          Отклик недоступен: на эти даты и время у вас уже есть подтверждённая смена. Проверьте свой календарь в разделе{" "}
          <Link href="/my-shifts" className="underline font-medium">«Мои смены»</Link>.
        </div>
      )}

      <article className="card">
        <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
          <div className="flex flex-wrap gap-2">
            <span className="badge-neutral">{shift.position.name}</span>
            {reqGrade && (
              <span className="inline-flex items-center rounded-full bg-[#EEF2FF] text-[#4338CA] px-3 py-1 text-xs font-medium">
                {reqGrade.shortLabel}
              </span>
            )}
            {isClosed ? (
              <span className="badge-muted">Смена закрыта</span>
            ) : (
              <span className="badge-warning">
                <Users className="w-3 h-3" />
                {seatsLabelForWorker(shift.headcount, shift.hiredCount)}
              </span>
            )}
          </div>
        </div>

        <h1 className="text-3xl font-bold text-ink-900 leading-tight mb-2">{shift.title}</h1>
        <div className="flex items-center gap-2 text-ink-600 mb-6">
          <Building2 className="w-4 h-4 text-ink-400" />
          {employerName}
        </div>

        <div className="grid sm:grid-cols-2 gap-3 mb-4">
          <InfoRow
            icon={<Calendar className="w-4 h-4 text-accent-500" />}
            label="Когда"
            value={whenSummary(shift)}
            bold
          />
          <InfoRow
            icon={<Wallet className="w-4 h-4 text-accent-500" />}
            label={myHotelMembership ? "Оплата" : "К получению на карту / СБП"}
            value={`${paymentSummary({
              ...shift,
              payment: myHotelMembership ? shift.payment : netRateForProvider(shift.payment),
            })}${shift.paymentNote ? " " + shift.paymentNote : ""}`}
            bold
          />
          <div className="flex items-start gap-3 p-3 rounded-lg bg-ink-50/70">
            <div className="mt-0.5"><MapPin className="w-4 h-4 text-ink-400" /></div>
            <div className="min-w-0">
              <div className="text-xs text-ink-500">Адрес</div>
              <a
                href={`https://yandex.ru/maps/?text=${encodeURIComponent([shift.city, shift.address].filter(Boolean).join(", "))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-ink-800 hover:text-[#4F46E5] underline underline-offset-2 decoration-black/20 hover:decoration-[#4F46E5] transition-colors"
              >
                {shift.address}
              </a>
            </div>
          </div>
        </div>

        {workerBreakdown && workerBreakdown.grossAmount > 0 && (
          <div className="rounded-xl bg-[#F4F4F5]/80 px-4 py-3 mb-6 text-xs text-black/65 space-y-1.5 tabular-nums">
            <div className="text-[11px] uppercase tracking-wide text-black/45 font-medium">
              Расчёт выплаты самозанятому
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="text-black/45">
                  Доход {workerTaxStatus !== "IP" ? "(чек НПД)" : ""}
                </div>
                <div className="text-sm font-semibold text-[#111111]">
                  {formatRub(Math.round(workerBreakdown.grossAmount))} ₽
                </div>
              </div>
              <div>
                <div className="text-black/45">
                  Комиссия платформы ({workerBreakdown.commissionPct}%)
                </div>
                <div className="text-sm font-semibold text-[#111111]">
                  −{formatRub(Math.round(workerBreakdown.platformCommission))} ₽
                </div>
              </div>
              <div>
                <div className="text-black/45">
                  {workerTaxStatus !== "IP"
                    ? `Налог НПД (${workerBreakdown.taxPct}%, «Мой налог»)`
                    : "Налог ИП"}
                </div>
                <div className="text-sm font-semibold text-[#111111]">
                  {workerTaxStatus !== "IP"
                    ? `−${formatRub(Math.round(workerBreakdown.npdTaxAmount))} ₽`
                    : "По режиму ИП"}
                </div>
              </div>
              <div>
                <div className="text-black/45">
                  К получению {workerTaxStatus !== "IP" ? "/ после налога" : ""}
                </div>
                <div className="text-sm font-semibold text-[#111111]">
                  {formatRub(Math.round(workerBreakdown.payoutToCard))} ₽
                  {workerTaxStatus !== "IP" && (
                    <span className="font-normal text-black/50">
                      {" "}
                      (≈ {formatRub(Math.round(workerBreakdown.netAfterTax))} ₽)
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <ShiftPerksBadges shift={shift} />

        {shift.autoHire ? (
          <div className="rounded-lg bg-ink-50 border border-ink-200/70 p-3 mb-6 text-sm text-ink-700">
            <span className="font-medium text-ink-900">Работодатель нанимает автоматически.</span>{" "}
            {shift.autoHireDoneAt
              ? "Отклики уже разобраны: подходящие занимают оставшиеся места сразу."
              : shift.autoHireDecideAt
                ? `Решение — ${shift.autoHireDecideAt.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. До этого момента отклики собираются.`
                : "Отклики собираются, решение примут до начала смены."}
            {reqs && <div className="text-ink-600 mt-1">Требования: {reqs}.</div>}
          </div>
        ) : reqs ? (
          <div className="rounded-lg bg-ink-50 border border-ink-200/70 p-3 mb-6 text-sm text-ink-700">
            <span className="font-medium text-ink-900">Требования:</span> {reqs}.
          </div>
        ) : null}

        <div className="border-t border-ink-200/70 pt-6">
          <h2 className="section-title mb-3">Описание</h2>
          <div className="prose prose-sm max-w-none whitespace-pre-wrap text-ink-700 leading-relaxed">
            {shift.description}
          </div>
        </div>

        {user && <ShiftFileList files={shift.files} />}
      </article>

      {canReview && (
        <ReviewForm
          shiftId={shift.id}
          subjectLabel={employerName}
        />
      )}

      {myApp ? (
        <ApplicationStatus app={myApp} shift={shift} isClosed={isClosed} isPast={isPast} />
      ) : !user ? (
        <Link
          href={`/login?role=WORKER&next=${encodeURIComponent(`/shift/${shift.id}`)}`}
          className="btn-primary w-full !py-3.5 text-base"
        >
          Войти и взять смену
        </Link>
      ) : user.role === "AGENCY" ? (
        isClosed || isPast ? (
          <div className="card text-sm text-ink-500 text-center">
            {isClosed ? "Смена закрыта" : "Смена уже началась — подача закрыта"}
          </div>
        ) : (
          <Link
            href={`/agency/shifts?shiftId=${shift.id}`}
            className="btn-primary w-full !py-3.5 text-base text-center"
          >
            Предложить сотрудников агентства
          </Link>
        )
      ) : user.role !== "WORKER" ? (
        <div className="card text-sm text-ink-500 text-center">
          Брать смены могут только соискатели
        </div>
      ) : isClosed ? (
        <div className="card text-sm text-ink-500 text-center">Смена закрыта</div>
      ) : isPast ? (
        <div className="card text-sm text-ink-500 text-center">
          {shift.kind === "DAILY" ? "Смена уже завершилась — отклик закрыт" : "Смена уже началась — отклик закрыт"}
        </div>
      ) : isAgencyOnlyBlocked ? (
        <div className="card text-sm text-ink-500 text-center">
          Эта смена закрывается только через аккредитованные HR-агентства
        </div>
      ) : !gradeCheck.allowed && gradeCheck.required ? (
        <div className="card border-[#FECDD3] bg-[#FFF1F2]/60 text-center space-y-3">
          <div className="text-sm font-medium text-[#9F1239]">
            {gradeCheck.reason === "MISSING_SKILL"
              ? `Чтобы откликнуться, укажите специальность «${shift.position.name}» и ваш грейд в профиле`
              : `Ваш грейд по специальности «${shift.position.name}» — «${gradeCheck.current?.fullLabel}», а для смены нужен «${gradeCheck.required.fullLabel}»`}
          </div>
          <p className="text-xs text-black/60">
            Смена видна для ознакомления, но отклик доступен исполнителям с уровнем «{gradeCheck.required.label}» ({gradeCheck.required.experience}) или выше.
          </p>
          <div>
            <Link
              href="/profile#skills-section"
              className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              {gradeCheck.reason === "MISSING_SKILL" ? "Указать грейд в профиле" : "Открыть профиль"}
            </Link>
          </div>
        </div>
      ) : overlappingShift ? (
        <div className="card border-[#FECDD3] bg-[#FFF1F2]/60 text-center space-y-3">
          <div className="text-sm font-medium text-[#9F1239]">
            На это время у вас уже подтверждена смена «{overlappingShift.title}»
          </div>
          <p className="text-xs text-black/60">
            {shiftLabel(overlappingShift.shiftStart, overlappingShift.shiftEnd)} — чтобы смены не накладывались друг на друга, отклик на эту смену закрыт.
          </p>
          <div>
            <Link
              href="/applications"
              className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              Открыть мой календарь
            </Link>
          </div>
        </div>
      ) : (
        <form action={applyToShift}>
          <input type="hidden" name="shiftId" value={shift.id} />
          <button className="btn-accent w-full !py-3.5 text-base">Взять смену</button>
        </form>
      )}
    </div>
  );
}

function InfoRow({ icon, label, value, bold }: { icon: React.ReactNode; label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-start gap-3 p-3 rounded-lg bg-ink-50/70">
      <div className="mt-0.5">{icon}</div>
      <div>
        <div className="text-xs text-ink-500">{label}</div>
        <div className={`text-sm ${bold ? "font-semibold text-ink-900" : "text-ink-800"}`}>{value}</div>
      </div>
    </div>
  );
}

function ApplicationStatus({
  app,
  shift,
  isClosed,
  isPast,
}: {
  app: { id: string; status: string; initiator: string; message: string | null };
  shift: any;
  isClosed: boolean;
  isPast: boolean;
}) {
  if (app.status === "HIRED") {
    return (
      <div className="card border-emerald-200 bg-emerald-50/50">
        <div className="flex items-start gap-3">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-500 text-white shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold text-emerald-900">Смена подтверждена!</div>
            <p className="text-sm text-emerald-800 mt-1">Свяжитесь с работодателем для деталей.</p>
            <ContactBlock hr={shift.hr} org={shift.org} />
          </div>
        </div>
      </div>
    );
  }
  if (shift.status === "CANCELLED") {
    return (
      <div className="card text-center">
        <p className="text-sm text-ink-600">
          Смена отменена заказчиком.{" "}
          <Link href="/feed" className="text-ink-900 font-medium underline">Открыть ленту</Link>
        </p>
      </div>
    );
  }
  if (app.status === "REJECTED") {
    return (
      <div className="card text-center">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-ink-100 text-ink-500 mb-2">
          <XCircle className="w-5 h-5" />
        </div>
        <p className="text-sm text-ink-600">
          {app.initiator === "HR"
            ? "Вы отклонили приглашение на эту смену"
            : "Работодатель не подтвердил вашу заявку"}
        </p>
      </div>
    );
  }
  if (isClosed) {
    return (
      <div className="card text-center">
        <p className="text-sm text-ink-600">
          {shift.status === "CANCELLED"
            ? "Смена отменена заказчиком."
            : "Смена закрыта — все места набраны."}{" "}
          <Link href="/feed" className="text-ink-900 font-medium underline">Открыть ленту</Link>
        </p>
      </div>
    );
  }
  if (isPast && app.status === "PENDING") {
    return (
      <div className="card text-center">
        <p className="text-sm text-ink-600">
          Смена уже началась — принять приглашение или подтвердить участие больше нельзя.{" "}
          <Link href="/feed" className="text-ink-900 font-medium underline">Открыть ленту</Link>
        </p>
      </div>
    );
  }
  if (app.initiator === "HR" && app.status === "PENDING") {
    return (
      <div className="card border-[#C7D2FE] bg-[#EEF2FF]/60 space-y-4">
        <div className="flex items-start gap-3">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#4F46E5] text-white shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-[#111111]">Вас пригласили на эту смену!</div>
            <p className="text-sm text-ink-600 mt-1">
              Работодатель выбрал вас и ждёт подтверждения выхода.
            </p>
            {app.message && (
              <p className="text-sm text-ink-700 bg-white/80 rounded-xl px-3 py-2 mt-2 border border-black/[0.06]">
                {app.message}
              </p>
            )}
            <ContactBlock hr={shift.hr} org={shift.org} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5 pt-1">
          <form action={acceptInvitation} className="flex-1 min-w-[160px]">
            <input type="hidden" name="appId" value={app.id} />
            <button className="btn-primary w-full !py-2.5">Принять приглашение</button>
          </form>
          <form action={declineInvitation}>
            <input type="hidden" name="appId" value={app.id} />
            <button className="btn-secondary !py-2.5">Отклонить</button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-accent-100 text-accent-700 shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold">Заявка отправлена</div>
            <p className="text-sm text-ink-600 mt-1">
              {app.initiator === "AGENCY"
                ? "Заявку подало ваше HR-агентство. Ожидайте подтверждения от отеля — для отмены свяжитесь с менеджером агентства."
                : "Ожидайте подтверждения от отеля — прямые контакты менеджера откроются сразу после утверждения выхода."}
            </p>
          </div>
        </div>
        {app.initiator === "WORKER" && (
          <form action={withdrawApplication}>
            <input type="hidden" name="appId" value={app.id} />
            <button className="btn-secondary !py-1.5 !px-3.5 text-xs">Отозвать заявку</button>
          </form>
        )}
      </div>
    </div>
  );
}

function ContactBlock({
  hr,
  org,
}: {
  hr: { phone: string | null; email: string };
  org?: {
    contactName?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
  } | null;
}) {
  const phone = org?.contactPhone?.trim() || hr.phone;
  const email = org?.contactEmail?.trim() || hr.email;
  const contactName = org?.contactName?.trim() || null;
  return (
    <div className="mt-3 space-y-1.5">
      {contactName && (
        <div className="text-xs font-medium text-ink-700">Контакт: {contactName}</div>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        {phone && (
          <a href={`tel:${phone}`} className="inline-flex items-center gap-1.5 text-ink-900 hover:text-ink-700">
            <Phone className="w-4 h-4 text-ink-400" /> {phone}
          </a>
        )}
        {email && (
          <a href={`mailto:${email}`} className="inline-flex items-center gap-1.5 text-ink-900 hover:text-ink-700">
            <Mail className="w-4 h-4 text-ink-400" /> {email}
          </a>
        )}
      </div>
    </div>
  );
}
