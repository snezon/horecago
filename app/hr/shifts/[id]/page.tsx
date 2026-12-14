import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowLeft, Phone, Mail, MapPin, FileText, CheckCircle2, X, Calendar, Wallet, AlertTriangle,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AccessBadges } from "@/app/_components/AccessBadges";
import { WorkerCommitments } from "@/app/_components/WorkerCommitments";
import { WorkerPhoto } from "@/app/_components/WorkerPhoto";
import { commitmentsFor } from "@/lib/domain/commitments";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { ContactsLocked } from "@/app/_components/ContactsLocked";
import { locationLine } from "@/lib/domain/location";
import {
  updateShift,
  hireApplicant,
  rejectApplicant,
  releaseApplicant,
  publishShiftToAgencies,
  cancelShift,
} from "../actions";
import { ShiftRequirementsFields } from "@/app/_components/ShiftRequirementsFields";
import { ShiftScheduleAndPay } from "@/app/_components/ShiftScheduleAndPay";
import { ShiftPerksFields } from "@/app/_components/ShiftPerksFields";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { ShiftFileList } from "@/app/_components/ShiftFileList";
import { ReviewForm } from "@/app/_components/ReviewForm";
import { submitOutcome } from "@/app/reviews/actions";
import { REVIEW_WINDOW_DAYS } from "@/lib/domain/reviews";
import { MatchBadge } from "@/app/_components/MatchBadge";
import { shiftLabel, toDateInput, toTimeInput, formatRub } from "@/lib/datetime";
import { representingAgencies } from "@/lib/domain/representation";
import { agencyLabel } from "@/lib/agency-label";
import { WORKER_GRADES } from "@/lib/domain/grades";
import { isExpiredForShift, expiredDocumentsBannerText } from "@/lib/domain/documents";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { recommendWorkersForShift } from "@/lib/domain/geo-matching";
import { ShiftRecommendations } from "./ShiftRecommendations";
import { ShieldCheck, ShieldAlert, Star, Ban, Zap } from "lucide-react";

const APPLICATIONS_LIMIT = 200;

const kindLabel: Record<string, string> = {
  PASSPORT: "Паспорт",
  MED_BOOK: "Медкнижка",
  OTHER: "Другое",
};

type CandidateDocument = {
  id: string;
  kind: string;
  url: string;
  expiresAt: Date | null;
};

/**
 * Документы кандидата с предупреждением о сроке — общий кусок для «Новых
 * заявок» и «Подтверждённых», чтобы формулировки (и логика сравнения со
 * сменой) не разъехались между секциями. У подтверждённого кандидата
 * (`urgent`) предупреждение заметнее: этот человек уже нанят и должен
 * выйти на объект, риск штрафа Роспотребнадзора именно здесь.
 */
function CandidateDocuments({
  docs,
  shiftStart,
  urgent = false,
}: {
  docs: CandidateDocument[];
  shiftStart: Date;
  urgent?: boolean;
}) {
  if (docs.length === 0) return null;

  const expiredLabels = docs
    .filter((d) => isExpiredForShift(d.expiresAt, shiftStart))
    .map((d) => kindLabel[d.kind] ?? d.kind);
  const hasExpired = expiredLabels.length > 0;
  const bannerText = expiredDocumentsBannerText(expiredLabels);

  return (
    <div className="pt-3 border-t border-ink-200/70">
      {urgent && hasExpired && (
        <div className="mb-3 flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-100 border-2 border-red-400 text-red-900">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <p className="text-sm font-semibold leading-snug">
            {bannerText} — человек уже подтверждён, нужно среагировать заранее.
          </p>
        </div>
      )}
      <div className="text-xs uppercase tracking-wide text-ink-500 mb-2">Документы</div>
      <ul className="flex flex-wrap gap-2">
        {docs.map((d) => {
          const expired = isExpiredForShift(d.expiresAt, shiftStart);
          return (
            <li key={d.id} className="flex flex-col gap-1">
              <a
                href={d.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-sm hover:bg-white ${expired ? "bg-red-50 border-red-300 text-red-800 hover:border-red-400" : "bg-ink-50 border-ink-200 text-ink-700 hover:border-ink-400"}`}
              >
                <FileText className={`w-3.5 h-3.5 ${expired ? "text-red-500" : "text-ink-400"}`} />
                {kindLabel[d.kind] ?? d.kind}
                {d.expiresAt && <span className="text-xs opacity-80">до {d.expiresAt.toLocaleDateString("ru-RU")}</span>}
              </a>
              {expired && !urgent && (
                <span className="inline-flex items-center gap-1 text-xs text-red-700 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Срок истекает до даты смены
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-ink-400 mt-2">
        Срок указан работником или агентством, площадка его не проверяла.
      </p>
    </div>
  );
}


/** «Авто-найм сегодня в 14:20» — заказчик должен видеть, когда решат за него. */
function autoHireWhen(decideAt: Date | null): string {
  if (!decideAt) return "включён";
  return `решение ${decideAt.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`;
}

export const dynamic = "force-dynamic";

export default async function HRShiftPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: {
    error?: string;
    file?: string;
    fileError?: string;
    saved?: string;
    locked?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  const canViewSection =
    Boolean(ctx) &&
    (ctx!.can("SHIFTS") || ctx!.can("AGENCIES") || ctx!.can("CHECKIN") || ctx!.can("SECURITY"));
  if (!ctx || !canViewSection) redirect("/hr");

  const showContacts = await canAccessSensitiveWorkerPii(user.id, ctx.org.id);
  const canManageAgencies = ctx.can("AGENCIES");
  const canViewSecurityDocs = ctx.can("SECURITY") && showContacts;
  const canMarkOutcome =
    ctx.membership.role === "OWNER" ||
    ctx.membership.role === "ADMIN" ||
    ctx.membership.role === "SUPERVISOR" ||
    ctx.can("CHECKIN") ||
    ctx.can("AGENCIES");

  const shift = await prisma.shift.findUnique({
    where: { id: params.id },
    include: {
      position: true,
      department: true,
      grade: true,
      files: true,
      reviews: true,
      applications: {
        orderBy: [{ quotedHourlyRate: "asc" }, { createdAt: "desc" }],
        include: {
          agency: {
            select: { id: true, name: true },
          },
          worker: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              role: true,
              workerProfile: {
                select: {
                  userId: true,
                  about: true,
                  city: true,
                  metro: true,
                  photoUrl: true,
                  hasMedBook: true,
                  medBookExpiresAt: true,
                  isRussianCitizen: true,
                  hasWorkPermit: true,
                  minPayment: true,
                  npdStatus: true,
                  ...(canViewSecurityDocs
                    ? {
                        inn: true,
                        birthDate: true,
                        passportSeries: true,
                        passportNumber: true,
                        medBookNumber: true,
                        homeAddress: true,
                      }
                    : {}),
                  skills: { include: { position: true } },
                },
              },
            },
          },
        },
        take: APPLICATIONS_LIMIT,
      },
    },
  });
  const canView =
    shift &&
    shift.orgId === ctx.org.id &&
    canAccessDepartment(ctx, shift.department?.name ?? null);
  if (!canView || !shift) notFound();

  const canCancelShift =
    canManageAgencies ||
    (ctx.can("SHIFTS") && shift.status === "REQUESTED" && shift.hrId === user.id);

  const workerIds = shift.applications.map((a) => a.workerId);
  const [docs, clearances, checks, orgDepartments, orgGrades] = await Promise.all([
    workerIds.length && canViewSecurityDocs
      ? prisma.document.findMany({ where: { workerId: { in: workerIds } } })
      : Promise.resolve([]),
    workerIds.length
      ? prisma.workerOrgClearance.findMany({
          where: { orgId: ctx.org.id, workerId: { in: workerIds } },
        })
      : Promise.resolve([]),
    workerIds.length
      ? prisma.candidateCheck.findMany({
          where: { orgId: ctx.org.id, workerId: { in: workerIds } },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
    prisma.department.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" } }),
    prisma.positionGrade.findMany({
      where: { orgId: ctx.org.id },
      include: { position: true },
      orderBy: [{ positionId: "asc" }, { baseHourlyRate: "asc" }],
    }),
  ]);
  const clearanceByWorker = new Map(clearances.map((c) => [c.workerId, c]));
  const checkByWorker = new Map<string, (typeof checks)[number]>();
  for (const ch of checks) {
    if (!checkByWorker.has(ch.workerId)) checkByWorker.set(ch.workerId, ch);
  }
  const docsByWorker = new Map<string, typeof docs>();
  for (const d of docs) {
    const list = docsByWorker.get(d.workerId) ?? [];
    list.push(d);
    docsByWorker.set(d.workerId, list);
  }

  const agencyMap = await representingAgencies(workerIds);

  // Занятость на других сменах — то, чего заказчик не видит нигде, а именно
  // она чаще всего оборачивается невыходом.
  const commitments = await commitmentsFor(
    shift.applications.map((a) => a.workerId),
    new Date(),
    shift.id,
  );

  // Гео-рекомендации подходящих кандидатов рядом — только для HR с правом AGENCIES
  const recommendations =
    canManageAgencies && shift.status === "OPEN" && shift.hiredCount < shift.headcount
      ? await recommendWorkersForShift({
          shiftId: shift.id,
          orgId: ctx.org.id,
          limitPerGroup: 10,
        })
      : { agencyCandidates: [], selfRegisteredCandidates: [] };

  const pending = shift.applications.filter((a) => a.status === "PENDING" && a.initiator !== "HR");
  const invitedPending = shift.applications.filter((a) => a.status === "PENDING" && a.initiator === "HR");
  const hired = shift.applications.filter((a) => a.status === "HIRED");
  const rejected = shift.applications.filter((a) => a.status === "REJECTED");
  const isScheduleLocked =
    hired.length > 0 ||
    hired.some(
      (a) =>
        a.checkedInAt !== null ||
        a.outcome !== null ||
        a.supervisorConfirmedAt !== null ||
        a.payoutStatus === "PAID" ||
        a.payoutStatus === "PROCESSING",
    );

  const progress = (shift.hiredCount / shift.headcount) * 100;

  // Исход отмечают только после смены; отзыв заказчик пишет, когда хоть кто-то
  // вышел и он ещё не высказался по этой смене.
  const shiftIsOver = shift.shiftEnd.getTime() <= Date.now();
  const reviewWindowOpen =
    shiftIsOver && Date.now() - shift.shiftEnd.getTime() <= REVIEW_WINDOW_DAYS * 86_400_000;
  const showedUp = hired.filter((a) => a.outcome === "SHOWED");
  const reviewedWorkerIds = new Set(
    shift.reviews.filter((r) => r.authorRole === "HR").map((r) => r.subjectId),
  );
  const unreviewedShowedUp = reviewWindowOpen
    ? showedUp.filter((a) => !reviewedWorkerIds.has(a.workerId))
    : [];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
      <Link href="/hr" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="w-4 h-4" /> К дашборду
      </Link>

      {searchParams.saved === "1" && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm flex items-center gap-2 ${
            searchParams.locked === "schedule"
              ? "bg-[#FEF3C7] text-[#92400E]"
              : "bg-[#ECFCCB] text-[#3F6212]"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            {searchParams.locked === "schedule"
              ? "Описание и параметры смены сохранены, но расписание и ставка не изменены — на смену уже есть подтверждённые исполнители."
              : "Изменения смены сохранены."}
          </span>
        </div>
      )}
      {searchParams.error === "cancel_locked" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          Нельзя отменить смену: по ней уже зафиксирован чекин, подтверждены часы или запущена оплата.
        </div>
      )}
      {searchParams.error === "no_seats" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          Мест не осталось: кого-то уже наняли на последнее место раньше вас.
        </div>
      )}
      {searchParams.error === "blocked" && (
        <div className="card !bg-red-50 !border-red-200 text-sm text-red-800">
          Нельзя подтвердить кандидата: он не допущен СБ или находится в Чёрном списке отеля.
        </div>
      )}
      {searchParams.error === "conflict" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          У этого кандидата уже есть подтверждённая смена на пересекающееся время.
        </div>
      )}
      {searchParams.error === "shift_closed" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          Смена уже закрыта, отменена или отклик был обработан ранее.
        </div>
      )}
      {searchParams.error === "invalid_time" && (
        <div className="card !bg-red-50 !border-red-200 text-sm text-red-800">
          Время окончания смены должно быть позже времени начала.
        </div>
      )}
      {searchParams.error === "past_time" && (
        <div className="card !bg-red-50 !border-red-200 text-sm text-red-800">
          Нельзя перенести начало смены в прошедшее время — выберите дату и время позже текущего момента.
        </div>
      )}
      {searchParams.error === "shift_started" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          Нельзя опубликовать заявку: время начала смены уже прошло. Перенесите дату/время и повторите публикацию.
        </div>
      )}
      {searchParams.error === "rate_changed" && (
        <div className="card !bg-amber-50 !border-amber-200 text-sm text-amber-800">
          Агентство изменило ставку кандидата, пока вы подтверждали заявку. Проверьте актуальную ставку ниже и подтвердите повторно.
        </div>
      )}
      {searchParams.error === "self_hire" && (
        <div className="card !bg-red-50 !border-red-200 text-sm text-red-800">
          Нельзя нанять на смену участника команды этого же отеля.
        </div>
      )}
      {searchParams.file === "ok" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
          Файл прикреплён к смене.
        </div>
      )}
      {searchParams.fileError && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          {searchParams.fileError}
        </div>
      )}

      <article className="card">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
          <div>
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="badge-neutral">{shift.position.name}</span>
              {shift.grade && <span className="badge-muted">{shift.grade.name}</span>}
              {shift.department && <span className="badge-muted">{shift.department.name}</span>}
              {shift.isUrgent && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800">
                  <Zap className="w-3 h-3" /> Экстрастафф
                </span>
              )}
              {shift.status === "REQUESTED" && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#EEF2FF] text-[#4338CA]">
                  Ждёт отправки HR
                </span>
              )}
              {shift.status === "CLOSED" && <span className="badge-muted">Закрыта</span>}
              {shift.status === "CANCELLED" && <span className="badge-muted">Отменена</span>}
              {shift.autoHire && (
                <span className="badge-warning">
                  {shift.autoHireDoneAt
                    ? "Авто-найм: добор подходящих"
                    : `Авто-найм ${autoHireWhen(shift.autoHireDecideAt)}`}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold">{shift.title}</h1>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-600 mt-2">
              <span className="inline-flex items-center gap-1.5"><Calendar className="w-4 h-4 text-ink-400" /> {shiftLabel(shift.shiftStart, shift.shiftEnd)}</span>
              <span className="inline-flex items-center gap-1.5"><Wallet className="w-4 h-4 text-ink-400" /> {formatRub(shift.payment)} ₽{shift.paymentNote ? " " + shift.paymentNote : ""}</span>
              <span className="inline-flex items-center gap-1.5"><MapPin className="w-4 h-4 text-ink-400" /> {shift.address}</span>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-3xl font-bold text-ink-900">
              {shift.hiredCount}<span className="text-ink-400 text-lg font-normal"> / {shift.headcount}</span>
            </div>
            <div className="text-xs text-ink-500 uppercase tracking-wide">подтверждено</div>
          </div>
        </div>

        {shift.status === "REQUESTED" && (
          <div className="mb-5 rounded-[18px] bg-[#EEF2FF] p-4 flex items-center justify-between gap-4 flex-wrap">
            <div>
              <div className="text-sm font-medium text-[#312E81]">
                {ctx?.can("AGENCIES")
                  ? "Запрос от супервайзера ждёт отправки агентствам"
                  : "Запрос передан HR отеля"}
              </div>
              <p className="text-xs font-light text-[#312E81]/80 mt-0.5">
                {ctx?.can("AGENCIES")
                  ? "Проверьте подразделение, грейд и ставку — после нажатия все аккредитованные агентства отеля увидят эту смену."
                  : "Агентства увидят смену сразу после того, как HR отеля подтвердит ставку и отправит её в работу."}
              </p>
            </div>
            {ctx?.can("AGENCIES") && (
              <form action={publishShiftToAgencies}>
                <input type="hidden" name="id" value={shift.id} />
                <button className="btn-primary !px-5 !py-2.5 text-xs">
                  Отправить агентствам
                </button>
              </form>
            )}
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          {shift.status === "OPEN" && canManageAgencies && (
            <Link href={`/workers?shift=${shift.id}`} className="btn-secondary">
              Подобрать людей под эту смену
            </Link>
          )}
          {ctx.can("SHIFTS") && (
            <Link href={`/hr/shifts/new?from=${shift.id}`} className="btn-secondary">
              Повторить
            </Link>
          )}
          {canCancelShift && shift.status !== "CLOSED" && shift.status !== "CANCELLED" && (
            <ConfirmForm
              action={cancelShift}
              hiddenFields={{ id: shift.id }}
              confirmMessage={
                shift.status === "REQUESTED"
                  ? "Удалить черновик запроса? Восстановить его не получится."
                  : "Отменить смену? Неподтверждённые заявки будут отклонены, а нанятые без чекина — сняты."
              }
              buttonLabel={shift.status === "REQUESTED" ? "Отменить запрос" : "Отменить смену"}
              pendingLabel="Отменяем…"
              buttonClassName="rounded-full border border-[#FBCFE8] bg-[#FFF1F2] text-[#9F1239] px-4 py-2 text-xs font-medium hover:bg-[#FFE4E6] transition-colors"
            />
          )}
        </div>

        <div className="h-1.5 rounded-full bg-ink-100 overflow-hidden mb-6">
          <div className="h-full bg-accent-500 transition-all" style={{ width: `${progress}%` }} />
        </div>

        <div className="mb-6">
          <ShiftFileList files={shift.files} />
          {ctx.can("SHIFTS") && (
            <>
              <form
                action="/api/shift-files"
                method="post"
                encType="multipart/form-data"
                className="flex flex-wrap items-center gap-3 mt-4"
              >
                <input type="hidden" name="shiftId" value={shift.id} />
                <input type="file" name="file" required className="text-sm" />
                <button className="btn-secondary">Приложить файл</button>
              </form>
              <p className="text-xs text-ink-500 mt-2">
                Схема прохода, инструкция, фото входа. Видны соискателям — они нужны
                до смены, а не после найма. PDF, документы и изображения.
              </p>
            </>
          )}
        </div>

        {shift.status !== "CANCELLED" &&
          (canManageAgencies || (ctx.can("SHIFTS") && shift.status === "REQUESTED" && shift.hrId === user.id)) && (
          <details
            key={`edit-${shift.title}-${shift.payment}-${shift.hourlyRate ?? ""}-${shift.shiftStart.getTime()}-${shift.shiftEnd.getTime()}-${shift.headcount}-${searchParams.saved ?? ""}`}
            className="text-sm"
          >
          <summary className="cursor-pointer font-medium text-[#111111] hover:text-[#4F46E5] select-none">
            Редактировать смену
          </summary>
          <datalist id="edit-shift-departments">
            {orgDepartments.map((d) => (
              <option key={d.id} value={d.name} />
            ))}
          </datalist>
          <datalist id="edit-shift-grades">
            {orgGrades.map((g) => (
              <option key={g.id} value={g.name}>
                {g.position.name} · {g.baseHourlyRate} ₽/ч
              </option>
            ))}
          </datalist>
          <form action={updateShift} className="space-y-4 mt-4 pt-4 border-t border-ink-200/70">
            <input type="hidden" name="id" value={shift.id} />
            {isScheduleLocked && (
              <div className="rounded-2xl bg-[#FEF3C7] border border-[#FDE68A] px-3.5 py-2.5 text-xs text-[#92400E]">
                По смене уже есть чекин, подтверждённые часы или оплата — расписание и ставка зафиксированы. Остальные поля (название, описание, число мест) можно редактировать.
              </div>
            )}
            <div className="grid sm:grid-cols-[1fr,140px] gap-3">
              <div>
                <label className="label">Заголовок *</label>
                <input name="title" required defaultValue={shift.title} className="input" />
              </div>
              <div>
                <label className="label">Сколько нужно</label>
                <input
                  name="headcount"
                  type="number"
                  min={Math.max(1, shift.hiredCount)}
                  defaultValue={shift.headcount}
                  className="input"
                  required
                />
              </div>
            </div>
            <div>
              <label className="label">Описание *</label>
              <textarea name="description" required defaultValue={shift.description} className="input min-h-[100px]" />
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Подразделение / ЦФО</label>
                <input
                  name="departmentName"
                  list="edit-shift-departments"
                  defaultValue={shift.department?.name ?? ""}
                  placeholder="Выберите или введите подразделение"
                  className="input"
                />
              </div>
              <div>
                <label className="label">Тарифный грейд (УПД / 1С)</label>
                <input
                  name="gradeName"
                  list="edit-shift-grades"
                  defaultValue={shift.grade?.name ?? ""}
                  placeholder="Выберите или введите новый грейд"
                  className="input"
                />
              </div>
              <div>
                <label className="label">Требуемый уровень опыта</label>
                <select
                  name="requiredGrade"
                  defaultValue={shift.requiredGrade ?? ""}
                  className="input"
                >
                  {!shift.requiredGrade && <option value="">Без ограничения по грейду</option>}
                  {WORKER_GRADES.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.fullLabel}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <ShiftScheduleAndPay
              whenValues={{
                kind: shift.kind,
                date: toDateInput(shift.shiftStart),
                startTime: toTimeInput(shift.shiftStart),
                endTime: toTimeInput(shift.shiftEnd),
                startDate: toDateInput(shift.shiftStart),
                endDate: toDateInput(shift.shiftEnd),
                checkInTime: toTimeInput(shift.shiftStart),
                workHoursPerDay: shift.workHoursPerDay,
              }}
              defaultHourlyRate={shift.hourlyRate}
              defaultPayment={shift.payment}
              defaultPaymentNote={shift.paymentNote}
            />
            {canManageAgencies && (
              <div>
                <label className="label">Видимость смены</label>
                <select name="visibility" defaultValue={shift.visibility} className="input">
                  <option value="PUBLIC">Агентствам + свободным исполнителям рядом</option>
                  <option value="AGENCIES_ONLY">Только HR-агентствам</option>
                </select>
              </div>
            )}
            <div>
              <label className="label">Адрес *</label>
              <AddressAutocomplete
                name="address"
                latName=""
                lngName=""
                city={shift.city ?? ctx.org.city ?? undefined}
                defaultValue={shift.address}
                placeholder="г. Москва, ул. Тверская, д. 1"
                inputClassName="input"
                required
              />
            </div>
            <ShiftPerksFields
              values={{
                paysTravel: shift.paysTravel,
                providesMeal: shift.providesMeal,
                providesLodging: shift.providesLodging,
              }}
              kind={shift.kind}
            />
            <ShiftRequirementsFields
              values={{
                city: shift.city,
                metro: shift.metro,
                requireMedBook: shift.requireMedBook,
                requireWorkPermit: shift.requireWorkPermit,
                autoHire: shift.autoHire,
                autoHireWindowMin: shift.autoHireWindowMin,
              }}
              employerCity={ctx.org.city ?? user.hrProfile?.city ?? ""}
            />
            <SubmitButton className="btn-primary !py-2.5 !px-6">Сохранить изменения</SubmitButton>
          </form>
        </details>
        )}
      </article>

      {shift.applications.length === APPLICATIONS_LIMIT && (
        <p className="text-sm text-ink-500">Показаны первые {APPLICATIONS_LIMIT} откликов — уточните фильтр</p>
      )}

      {canManageAgencies && shift.status === "OPEN" && shift.hiredCount < shift.headcount && (
        <ShiftRecommendations
          shiftId={shift.id}
          shiftAddress={shift.address}
          agencyCandidates={recommendations.agencyCandidates}
          selfRegisteredCandidates={recommendations.selfRegisteredCandidates}
        />
      )}

      {invitedPending.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium text-[#111111]">Приглашённые (ждут ответа сотрудника)</h2>
            <span className="text-sm text-black/45">{invitedPending.length}</span>
          </div>
          <div className="rounded-[20px] bg-white border border-black/[0.08] divide-y divide-black/[0.05]">
            {invitedPending.map((a) => (
              <div key={a.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                <div>
                  <Link
                    href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                    className="font-medium text-[#111111] hover:text-[#4F46E5] hover:underline"
                  >
                    {a.worker.name || "Исполнитель"}
                  </Link>
                  <span className="ml-2 text-xs text-black/45">
                    {a.agency ? `Агентство: ${a.agency.name}` : "Прямой исполнитель"}
                  </span>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-xs bg-[#FEF3C7] text-[#92400E]">
                  Ждёт ответа
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title">Новые заявки</h2>
          <span className="text-sm text-ink-500">{pending.length}</span>
        </div>
        {pending.length === 0 ? (
          <div className="card text-center text-sm text-ink-500 py-8">Заявок нет</div>
        ) : (
          <ul className="space-y-3">
            {pending.map((a) => {
              const wDocs = docsByWorker.get(a.workerId) ?? [];
              const skills = a.worker.workerProfile?.skills.map((s) => s.position.name) ?? [];
              const agencies = agencyMap.get(a.workerId) ?? [];
              const clearance = clearanceByWorker.get(a.workerId);
              const check = checkByWorker.get(a.workerId);
              const overpriced =
                a.quotedHourlyRate && shift.hourlyRate && a.quotedHourlyRate > shift.hourlyRate;
              return (
                <li key={a.id} className="card">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-4">
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex items-start gap-3">
                        <Link
                          href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                          className="shrink-0 hover:opacity-85 transition-opacity"
                          title="Открыть анкету кандидата"
                        >
                          <WorkerPhoto
                            url={a.worker.workerProfile?.photoUrl}
                            name={a.worker.name}
                            size="md"
                          />
                        </Link>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <Link
                              href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                              className="font-semibold text-ink-900 leading-snug break-words hover:text-[#4F46E5] hover:underline underline-offset-2 transition-colors"
                            >
                              {a.worker.name ?? "Без имени"}
                            </Link>
                            <Link
                              href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                              className="text-xs text-[#4F46E5] hover:underline whitespace-nowrap"
                            >
                              Анкета →
                            </Link>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {a.quotedHourlyRate && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${
                                  overpriced
                                    ? "bg-red-100 text-red-800"
                                    : "bg-emerald-50 text-emerald-800"
                                }`}
                              >
                                {formatRub(a.quotedHourlyRate)} ₽/ч
                                {overpriced && shift.hourlyRate
                                  ? ` (+${a.quotedHourlyRate - shift.hourlyRate} ₽ к сетке)`
                                  : ""}
                              </span>
                            )}
                            {clearance?.sbStatus === "APPROVED" && (
                              <span className="badge-success inline-flex items-center gap-1 whitespace-nowrap">
                                <ShieldCheck className="w-3 h-3 shrink-0" /> Допущен СБ
                              </span>
                            )}
                            {(!clearance || clearance.sbStatus === "PENDING") && (
                              <span className="badge-warning inline-flex items-center gap-1 whitespace-nowrap">
                                На проверке СБ
                              </span>
                            )}
                            {clearance?.sbStatus === "REVISION" && (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-900 whitespace-nowrap"
                                title={
                                  canViewSecurityDocs
                                    ? clearance.sbReason || "Отклонён на доработку"
                                    : "Отклонён на доработку"
                                }
                              >
                                <ShieldAlert className="w-3 h-3 shrink-0" /> Доработка СБ
                              </span>
                            )}
                            {clearance?.sbStatus === "REJECTED" && (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-800 whitespace-nowrap"
                                title={
                                  canViewSecurityDocs
                                    ? clearance.sbReason || "Не допущен СБ (финальный блок)"
                                    : "Не допущен СБ"
                                }
                              >
                                <ShieldAlert className="w-3 h-3 shrink-0" /> Не допущен СБ
                              </span>
                            )}
                            {clearance?.listStatus === "TOP" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-900 whitespace-nowrap">
                                <Star className="w-3 h-3 shrink-0" /> Топ
                              </span>
                            )}
                            {clearance?.listStatus === "BLACKLIST" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-ink-900 text-white whitespace-nowrap">
                                <Ban className="w-3 h-3 shrink-0" /> Чёрный список
                              </span>
                            )}
                            {check && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
                                  check.trafficLight === "GREEN"
                                    ? "bg-emerald-100 text-emerald-900"
                                    : check.trafficLight === "YELLOW"
                                      ? "bg-amber-100 text-amber-900"
                                      : "bg-red-100 text-red-900"
                                }`}
                                title="Светофор проверки документов (подробности доступны только СБ)"
                              >
                                {check.trafficLight === "GREEN"
                                  ? "🟢 Документы ок"
                                  : check.trafficLight === "YELLOW"
                                    ? "🟡 На проверке СБ"
                                    : "🔴 Риск СБ"}
                              </span>
                            )}
                          </div>
                          {locationLine(a.worker.workerProfile) && (
                            <div className="flex items-center gap-1 text-xs text-ink-500">
                              <MapPin className="w-3 h-3 shrink-0" /> {locationLine(a.worker.workerProfile)}
                            </div>
                          )}
                          {(a.agency || agencies.length > 0) && (
                            <span className="badge-muted mt-1 inline-block">
                              {a.agency ? `Агентство: ${a.agency.name}` : agencyLabel(agencies)}
                            </span>
                          )}
                          <AccessBadges profile={a.worker.workerProfile} className="mt-1" />
                        </div>
                      </div>
                      {showContacts ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                          {a.worker.phone && (
                            <a href={`tel:${a.worker.phone}`} className="inline-flex items-center gap-1.5 text-ink-700 hover:text-ink-900">
                              <Phone className="w-4 h-4 text-ink-400 shrink-0" /> {a.worker.phone}
                            </a>
                          )}
                          <a href={`mailto:${a.worker.email}`} className="inline-flex items-center gap-1.5 text-ink-700 hover:text-ink-900 break-all">
                            <Mail className="w-4 h-4 text-ink-400 shrink-0" /> {a.worker.email}
                          </a>
                        </div>
                      ) : (
                        <ContactsLocked />
                      )}
                    </div>
                    {canManageAgencies && (
                      <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0 pt-3 sm:pt-0 border-t border-black/[0.06] sm:border-t-0">
                        <div className="flex items-center gap-2">
                          <form action={hireApplicant} className="flex-1 sm:flex-none">
                            <input type="hidden" name="appId" value={a.id} />
                            <input
                              type="hidden"
                              name="expectedQuotedHourlyRate"
                              value={a.quotedHourlyRate ?? ""}
                            />
                            <button
                              disabled={
                                clearance?.sbStatus === "REJECTED" ||
                                clearance?.sbStatus === "REVISION" ||
                                clearance?.listStatus === "BLACKLIST"
                              }
                              className="btn-accent w-full sm:w-auto justify-center disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              Подтвердить
                            </button>
                          </form>
                          <form action={rejectApplicant}>
                            <input type="hidden" name="appId" value={a.id} />
                            <button className="btn-secondary" title="Отклонить" aria-label="Отклонить">
                              <X className="w-4 h-4" />
                            </button>
                          </form>
                        </div>
                        {(!clearance || clearance.sbStatus === "PENDING") && ctx.can("SECURITY") && (
                          <Link
                            href="/hr/security"
                            className="text-xs sm:text-[11px] text-black/55 hover:text-[#111111] underline underline-offset-2 sm:text-right"
                          >
                            Проверить в СБ перед наймом →
                          </Link>
                        )}
                      </div>
                    )}
                  </div>

                  {a.worker.workerProfile?.about && (
                    <p className="text-sm text-ink-700 mb-3 leading-relaxed">{a.worker.workerProfile.about}</p>
                  )}

                  <MatchBadge shift={shift} profile={a.worker.workerProfile} />

                  <WorkerCommitments
                    commitments={commitments.get(a.workerId) ?? []}
                    shiftStart={shift.shiftStart}
                    shiftEnd={shift.shiftEnd}
                    className="mb-3"
                  />

                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {skills.map((s) => (
                        <span key={s} className="text-xs bg-ink-100 text-ink-700 px-2 py-0.5 rounded-full">{s}</span>
                      ))}
                    </div>
                  )}

                  <CandidateDocuments docs={wDocs} shiftStart={shift.shiftStart} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {hired.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="section-title">Подтверждённые</h2>
            <span className="text-sm text-ink-500">{hired.length}</span>
          </div>
          <ul className="grid sm:grid-cols-2 gap-3">
            {hired.map((a) => {
              const wDocs = docsByWorker.get(a.workerId) ?? [];
              return (
                <li key={a.id} className="card !p-4">
                  <div className="flex items-center gap-3 flex-wrap">
                    <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-emerald-50 text-emerald-700 shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                        className="font-medium text-sm truncate block text-ink-900 hover:text-[#4F46E5] hover:underline"
                      >
                        {a.worker.name}
                      </Link>
                      <div className="text-xs text-ink-500">
                        {showContacts ? a.worker.phone : "контакты скрыты"}
                      </div>
                    </div>
                    {shiftIsOver ? (
                      a.outcome === null ? (
                        canMarkOutcome ? (
                          <div className="flex gap-1.5 shrink-0">
                            <form action={submitOutcome}>
                              <input type="hidden" name="appId" value={a.id} />
                              <input type="hidden" name="shiftId" value={shift.id} />
                              <input type="hidden" name="outcome" value="SHOWED" />
                              <button className="btn-secondary !py-1 !px-2 text-xs">Вышел</button>
                            </form>
                            <form action={submitOutcome}>
                              <input type="hidden" name="appId" value={a.id} />
                              <input type="hidden" name="shiftId" value={shift.id} />
                              <input type="hidden" name="outcome" value="NO_SHOW" />
                              <button className="btn-ghost !py-1 !px-2 text-xs">Не вышел</button>
                            </form>
                          </div>
                        ) : (
                          <span className="badge-neutral shrink-0">Ожидает отметки</span>
                        )
                      ) : (
                        <span
                          className={a.outcome === "SHOWED" ? "badge-success shrink-0" : "badge-warning shrink-0"}
                        >
                          {a.outcome === "SHOWED" ? "Вышел" : "Не вышел"}
                        </span>
                      )
                    ) : canManageAgencies ? (
                      <ConfirmForm
                        action={releaseApplicant}
                        hiddenFields={{ appId: a.id }}
                        confirmMessage={`Снять ${a.worker.name || "сотрудника"} со смены? Место вернётся в набор.`}
                        buttonLabel="Снять"
                        pendingLabel="Снимаем…"
                        buttonClassName="btn-secondary !py-1 !px-2 text-xs"
                      />
                    ) : null}
                  </div>
                  <WorkerCommitments
                    commitments={commitments.get(a.workerId) ?? []}
                    shiftStart={shift.shiftStart}
                    shiftEnd={shift.shiftEnd}
                    className="mt-2"
                  />
                  <CandidateDocuments docs={wDocs} shiftStart={shift.shiftStart} urgent />
                </li>
              );
            })}
          </ul>

          {canMarkOutcome && unreviewedShowedUp.length > 0 && (
            <div className="mt-4 space-y-3">
              {unreviewedShowedUp.map((a) => (
                <ReviewForm
                  key={a.workerId}
                  shiftId={shift.id}
                  targetWorkerId={a.workerId}
                  subjectLabel={a.worker.name || "работника"}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {rejected.length > 0 && (
        <section>
          <details className="card">
            <summary className="cursor-pointer text-sm text-ink-500">Отклонённые ({rejected.length})</summary>
            <ul className="mt-3 space-y-1 text-sm text-ink-500">
              {rejected.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/worker/${a.workerId}?fromShift=${shift.id}`}
                    className="hover:text-[#4F46E5] hover:underline"
                  >
                    {a.worker.name}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
    </div>
  );
}
