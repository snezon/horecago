import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ShieldCheck,
  ShieldAlert,
  FileText,
  Star,
  Ban,
  Clock,
  ScanSearch,
  Download,
  UserPlus,
  RotateCcw,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import type { VerificationReportDetails } from "@/lib/domain/verification";
import { saveAndVerifyCandidate } from "./actions";
import { SecurityDecisionControls } from "./SecurityDecisionControls";

export const dynamic = "force-dynamic";

const DOC_LABELS: Record<string, string> = {
  PASSPORT: "Паспорт",
  MED_BOOK: "Медкнижка",
  OTHER: "Другое",
};

export default async function SecurityQueuePage({
  searchParams,
}: {
  searchParams: { tab?: string; saved?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) redirect("/hr");

  const tab = searchParams.tab || "PENDING";

  // Собираем всех работников, которые когда-либо подавались в этот отель или уже есть в WorkerOrgClearance
  const [clearances, orgApplications] = await Promise.all([
    prisma.workerOrgClearance.findMany({
      where: { orgId: ctx.org.id },
      include: {
        worker: {
          include: {
            workerProfile: { include: { documents: true, skills: { include: { position: true } } } },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.application.findMany({
      where: {
        shift: {
          orgId: ctx.org.id,
        },
      },
      include: {
        agency: true,
        worker: {
          include: {
            workerProfile: { include: { documents: true, skills: { include: { position: true } } } },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
  ]);

  const byWorker = new Map<
    string,
    {
      worker: (typeof clearances)[number]["worker"];
      sbStatus: string;
      sbReason: string | null;
      sbExpiresAt: Date | null;
      listStatus: string;
      gradeNote: string | null;
      agencyNames: string[];
    }
  >();

  for (const c of clearances) {
    byWorker.set(c.workerId, {
      worker: c.worker,
      sbStatus: c.sbStatus,
      sbReason: c.sbReason,
      sbExpiresAt: c.sbExpiresAt,
      listStatus: c.listStatus,
      gradeNote: c.gradeNote,
      agencyNames: c.worker.representations.map((r) => r.agency.name),
    });
  }

  for (const app of orgApplications) {
    const existing = byWorker.get(app.workerId);
    if (!existing) {
      byWorker.set(app.workerId, {
        worker: app.worker,
        sbStatus: "PENDING",
        sbReason: null,
        sbExpiresAt: null,
        listStatus: "NONE",
        gradeNote: null,
        agencyNames: app.agency
          ? [app.agency.name]
          : app.worker.representations.map((r) => r.agency.name),
      });
    } else if (app.agency && !existing.agencyNames.includes(app.agency.name)) {
      existing.agencyNames.push(app.agency.name);
    }
  }

  const allRows = Array.from(byWorker.values());
  const allWorkerIds = allRows.map((r) => r.worker.id);
  const latestChecks = allWorkerIds.length
    ? await prisma.candidateCheck.findMany({
        where: { orgId: ctx.org.id, workerId: { in: allWorkerIds } },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const checkByWorker = new Map<string, (typeof latestChecks)[number]>();
  for (const ch of latestChecks) {
    if (!checkByWorker.has(ch.workerId)) checkByWorker.set(ch.workerId, ch);
  }
  const counts = {
    PENDING: allRows.filter((r) => r.sbStatus === "PENDING").length,
    APPROVED: allRows.filter((r) => r.sbStatus === "APPROVED").length,
    REVISION: allRows.filter((r) => r.sbStatus === "REVISION").length,
    REJECTED: allRows.filter((r) => r.sbStatus === "REJECTED" || r.listStatus === "BLACKLIST").length,
    TOP: allRows.filter((r) => r.listStatus === "TOP").length,
  };

  const filtered = allRows.filter((r) => {
    if (tab === "PENDING") return r.sbStatus === "PENDING";
    if (tab === "APPROVED") return r.sbStatus === "APPROVED";
    if (tab === "REVISION") return r.sbStatus === "REVISION";
    if (tab === "REJECTED") return r.sbStatus === "REJECTED" || r.listStatus === "BLACKLIST";
    if (tab === "TOP") return r.listStatus === "TOP";
    return true;
  });

  const tabs = [
    { key: "PENDING", label: `На проверке (${counts.PENDING})` },
    { key: "APPROVED", label: `Допущены СБ (${counts.APPROVED})` },
    { key: "REVISION", label: `На доработке (${counts.REVISION})` },
    { key: "REJECTED", label: `Не допущены (${counts.REJECTED})` },
    { key: "TOP", label: `Топ-лист (${counts.TOP})` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-light text-black/45 mb-1">Допуски СБ и документы</div>
          <h1 className="text-3xl font-medium tracking-[-0.02em] text-[#111111]">
            Проверка СБ и допуски на объект
          </h1>
          <p className="text-sm font-light text-black/55 mt-1 max-w-2xl">
            Ручной путь: выгрузите список на проверку в Excel, отправьте в СБ и отметьте статусы.
            Или выдайте отдельный аккаунт СБ — все новые отклики будут падать им автоматически.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={`/api/hr/export-sb?tab=${encodeURIComponent(tab)}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Выгрузить для СБ (Excel)
          </a>
          {ctx.can("TEAM") && (
            <Link
              href="/hr/settings?tab=team"
              className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.12] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Выдать аккаунт СБ
            </Link>
          )}
        </div>
      </div>

      {searchParams.saved === "1" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
          Решение СБ сохранено.
        </div>
      )}

      <div className="flex items-center gap-6 overflow-x-auto border-b border-black/[0.08]">
        {tabs.map((t) => (
          <a
            key={t.key}
            href={`/hr/security?tab=${t.key}`}
            className={`pb-3 text-sm whitespace-nowrap -mb-px border-b-2 transition-colors ${
              tab === t.key
                ? "border-[#111111] text-[#111111] font-medium"
                : "border-transparent text-black/45 hover:text-[#111111]"
            }`}
          >
            {t.label}
          </a>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="card text-center py-12 text-ink-500 text-sm">
          В этом списке пока никого нет.
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((row) => {
            const wp = row.worker.workerProfile;
            const docs = wp?.documents ?? [];
            const skills = wp?.skills.map((s) => s.position.name) ?? [];
            const check = checkByWorker.get(row.worker.id);
            let details: VerificationReportDetails | null = null;
            if (check?.detailsJson) {
              try {
                details = JSON.parse(check.detailsJson) as VerificationReportDetails;
              } catch {
                details = null;
              }
            }
            const medExpStr = wp?.medBookExpiresAt
              ? wp.medBookExpiresAt.toISOString().slice(0, 10)
              : "";
            return (
              <li key={row.worker.id} className="card space-y-3">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-ink-900 text-base">
                        {row.worker.name || row.worker.email}
                      </span>
                      {row.sbStatus === "APPROVED" && (
                        <span className="badge-success inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" /> Допущен СБ
                        </span>
                      )}
                      {row.sbStatus === "PENDING" && (
                        <span className="badge-warning inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> На проверке СБ
                        </span>
                      )}
                      {row.sbStatus === "REVISION" && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FEF3C7] text-[#92400E]">
                          <RotateCcw className="w-3 h-3" /> Отклонён (доработка)
                        </span>
                      )}
                      {row.sbStatus === "REJECTED" && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FFF1F2] text-[#BE123C]">
                          <ShieldAlert className="w-3 h-3" /> Не допущен (блок)
                        </span>
                      )}
                      {row.listStatus === "TOP" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-900">
                          <Star className="w-3 h-3" /> Топ-лист
                        </span>
                      )}
                      {row.listStatus === "BLACKLIST" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-ink-900 text-white">
                          <Ban className="w-3 h-3" /> Чёрный список
                        </span>
                      )}
                      {check && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                            check.trafficLight === "GREEN"
                              ? "bg-emerald-100 text-emerald-900"
                              : check.trafficLight === "YELLOW"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-red-100 text-red-900"
                          }`}
                        >
                          {check.trafficLight === "GREEN"
                            ? "🟢 Светофор: ОК"
                            : check.trafficLight === "YELLOW"
                              ? "🟡 Светофор: Внимание СБ"
                              : "🔴 Светофор: Риск / Ошибка"}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-ink-500 mt-1 space-x-2">
                      <span>{row.worker.phone || row.worker.email}</span>
                      {row.agencyNames.length > 0 && (
                        <span>· Агентство: <b>{row.agencyNames.join(", ")}</b></span>
                      )}
                      {skills.length > 0 && <span>· {skills.join(", ")}</span>}
                    </div>
                  </div>
                </div>

                {row.sbReason && (row.sbStatus === "REVISION" || row.sbStatus === "REJECTED") && (
                  <div
                    className={`rounded-xl px-3.5 py-2 text-xs ${
                      row.sbStatus === "REVISION"
                        ? "bg-[#FEF3C7]/60 text-[#78350F]"
                        : "bg-[#FFF1F2] text-[#9F1239]"
                    }`}
                  >
                    <span className="font-medium">Причина СБ:</span> {row.sbReason}
                  </div>
                )}

                <SecurityDecisionControls
                  workerId={row.worker.id}
                  sbStatus={row.sbStatus}
                  listStatus={row.listStatus}
                  currentTab={tab}
                />

                {/* Данные для автопроверки (Паспорт · ИНН / Jump Т-Банк · Медкнижка) */}
                <form
                  action={saveAndVerifyCandidate}
                  className="pt-3 border-t border-ink-100 space-y-2.5"
                >
                  <input type="hidden" name="workerId" value={row.worker.id} />
                  <div className="grid sm:grid-cols-6 gap-2">
                    <input
                      name="inn"
                      defaultValue={wp?.inn ?? ""}
                      placeholder="ИНН (12 цифр)"
                      className="input !py-1.5 text-xs"
                    />
                    <input
                      name="birthDate"
                      type="date"
                      defaultValue={wp?.birthDate ?? ""}
                      title="Дата рождения"
                      className="input !py-1.5 text-xs"
                    />
                    <input
                      name="passportSeries"
                      defaultValue={wp?.passportSeries ?? ""}
                      placeholder="Паспорт серия (4)"
                      className="input !py-1.5 text-xs"
                    />
                    <input
                      name="passportNumber"
                      defaultValue={wp?.passportNumber ?? ""}
                      placeholder="Паспорт номер (6)"
                      className="input !py-1.5 text-xs"
                    />
                    <input
                      name="medBookNumber"
                      defaultValue={wp?.medBookNumber ?? ""}
                      placeholder="№ медкнижки ЛМК"
                      className="input !py-1.5 text-xs"
                    />
                    <input
                      name="medBookExpiresAt"
                      type="date"
                      defaultValue={medExpStr}
                      title="Медкнижка действует до"
                      className="input !py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <span className="text-[11px] text-ink-500">
                      152-ФЗ: подробный отчёт видит только СБ; HR и супервайзерам показывается только цвет светофора.
                    </span>
                    <button className="btn-primary !py-1.5 !px-3 text-xs">
                      <ScanSearch className="w-3.5 h-3.5" />
                      Проверить (Паспорт · ИНН / Jump · ЛМК)
                    </button>
                  </div>
                </form>

                {/* Детальный отчёт СБ (виден строго с галочкой SECURITY) */}
                {details && (
                  <div className="p-3 rounded-xl bg-ink-50 border border-ink-200/70 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-ink-700 font-semibold">
                      <span>Отчёт автопроверки СБ ({check?.provider})</span>
                      <span className="text-[11px] font-normal text-ink-400">
                        {check?.createdAt.toLocaleString("ru-RU")}
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-1.5 text-ink-700">
                      <div>• <b>Паспорт:</b> {details.passport.message}</div>
                      <div>• <b>ИНН / Jump Т-Банк:</b> {details.innAndJump.message}</div>
                      <div>• <b>Медкнижка (ЛМК):</b> {details.medBook.message}</div>
                      <div>• <b>Открытые реестры (ФССП/МВД/Суды):</b> {details.openRegistries.message}</div>
                    </div>
                  </div>
                )}

                {docs.length > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-ink-100">
                    {docs.map((d) => (
                      <a
                        key={d.id}
                        href={d.url}
                        target="_blank"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ink-50 border border-ink-200 text-xs text-ink-700 hover:border-ink-400"
                      >
                        <FileText className="w-3.5 h-3.5 text-ink-400" />
                        {DOC_LABELS[d.kind] ?? d.kind}
                        {d.expiresAt && (
                          <span className="text-ink-400">до {d.expiresAt.toLocaleDateString("ru-RU")}</span>
                        )}
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-amber-700 pt-2 border-t border-ink-100">
                    Сканы паспорта и медкнижки ещё не загружены агентством.
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
