import { redirect } from "next/navigation";
import { ShieldCheck, ShieldAlert, FileText, Star, Ban, Clock, ScanSearch } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import type { VerificationReportDetails } from "@/lib/domain/verification";
import { setSecurityStatus, setWorkerListStatus, saveAndVerifyCandidate } from "./actions";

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
    REJECTED: allRows.filter((r) => r.sbStatus === "REJECTED").length,
    BLACKLIST: allRows.filter((r) => r.listStatus === "BLACKLIST").length,
    TOP: allRows.filter((r) => r.listStatus === "TOP").length,
  };

  const filtered = allRows.filter((r) => {
    if (tab === "PENDING") return r.sbStatus === "PENDING";
    if (tab === "APPROVED") return r.sbStatus === "APPROVED";
    if (tab === "REJECTED") return r.sbStatus === "REJECTED";
    if (tab === "BLACKLIST") return r.listStatus === "BLACKLIST";
    if (tab === "TOP") return r.listStatus === "TOP";
    return true;
  });

  const tabs = [
    { key: "PENDING", label: `На проверке (${counts.PENDING})` },
    { key: "APPROVED", label: `Допущены (${counts.APPROVED})` },
    { key: "REJECTED", label: `Отклонены (${counts.REJECTED})` },
    { key: "TOP", label: `Топ-лист (${counts.TOP})` },
    { key: "BLACKLIST", label: `Чёрный список (${counts.BLACKLIST})` },
  ];

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Допуски и документы</div>
        <h1 className="text-3xl font-bold text-ink-900">Допуски сотрудников, Топ и Чёрный списки</h1>
        <p className="text-sm text-ink-500 mt-1">
          Проверка паспортов и медкнижек, допуск на объект, Топ-лист и Чёрный список сотрудников.
        </p>
      </div>

      {searchParams.saved === "1" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212]">
          Изменения сохранены.
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <a
            key={t.key}
            href={`/hr/security?tab=${t.key}`}
            className={tab === t.key ? "chip-active" : "chip-default"}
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
                          <Clock className="w-3 h-3" /> Ждёт проверку СБ
                        </span>
                      )}
                      {row.sbStatus === "REJECTED" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">
                          <ShieldAlert className="w-3 h-3" /> Отклонён СБ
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

                  <div className="flex flex-wrap gap-2">
                    <form action={setSecurityStatus}>
                      <input type="hidden" name="workerId" value={row.worker.id} />
                      <input type="hidden" name="sbStatus" value="APPROVED" />
                      <button className="btn-accent !py-1.5 !px-3 text-xs">Допустить</button>
                    </form>
                    <form action={setSecurityStatus}>
                      <input type="hidden" name="workerId" value={row.worker.id} />
                      <input type="hidden" name="sbStatus" value="REJECTED" />
                      <button className="btn-secondary !py-1.5 !px-3 text-xs text-red-700">Отклонить СБ</button>
                    </form>
                    <form action={setWorkerListStatus}>
                      <input type="hidden" name="workerId" value={row.worker.id} />
                      <input type="hidden" name="listStatus" value={row.listStatus === "TOP" ? "NONE" : "TOP"} />
                      <button className="btn-ghost !py-1.5 !px-2.5 text-xs">
                        {row.listStatus === "TOP" ? "Убрать из Топа" : "В Топ"}
                      </button>
                    </form>
                    <form action={setWorkerListStatus}>
                      <input type="hidden" name="workerId" value={row.worker.id} />
                      <input type="hidden" name="listStatus" value={row.listStatus === "BLACKLIST" ? "NONE" : "BLACKLIST"} />
                      <button className="btn-ghost !py-1.5 !px-2.5 text-xs text-red-700">
                        {row.listStatus === "BLACKLIST" ? "Разблокировать" : "В Чёрный список"}
                      </button>
                    </form>
                  </div>
                </div>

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
