import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { agencyIdsOf } from "@/lib/domain/access";
import { loadAgencyWorkersRoster } from "@/lib/services/agency-workers";
import { AgencyWorkersBoard } from "./AgencyWorkersBoard";

export const dynamic = "force-dynamic";

export default async function AgencyWorkersPage({
  searchParams,
}: {
  searchParams: {
    ok?: string;
    error?: string;
    docError?: string;
    tab?: string;
    sent?: string;
    failed?: string;
    invalid?: string;
    skipped?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const data = await loadAgencyWorkersRoster(agencyId);

  const sentCount = Number(searchParams.sent ?? 0);
  const failedCount = Number(searchParams.failed ?? 0);
  const invalidCount = Number(searchParams.invalid ?? 0);
  const skippedCount = Number(searchParams.skipped ?? 0);
  const isInviteBatch =
    searchParams.sent !== undefined ||
    searchParams.failed !== undefined ||
    searchParams.invalid !== undefined;

  const bannerOk = isInviteBatch
    ? `Приглашения обработаны: отправлено ${sentCount}${failedCount > 0 ? `, ошибок отправки: ${failedCount}` : ""}${invalidCount > 0 ? `, некорректных email: ${invalidCount}` : ""}${skippedCount > 0 ? `, сверх лимита пачки: ${skippedCount}` : ""}.`
    : searchParams.ok === "added"
      ? "Сотрудник добавлен в базу агентства."
      : searchParams.ok === "updated"
        ? "Карточка сотрудника обновлена."
        : searchParams.ok === "removed"
          ? "Запись удалена из базы агентства."
          : searchParams.ok === "invited_worker"
            ? "Этот сотрудник уже зарегистрирован в Horeca.tech — ему отправлен запрос на согласие (152-ФЗ). Как только он подтвердит доступ в своём Профиле, карточка сразу перейдёт в «Базу агентства»."
            : searchParams.ok === "reminded"
              ? "Напоминание отправлено сотруднику (на почту, в мессенджер и в личный кабинет Horeca.tech)."
              : undefined;
  const bannerError =
    searchParams.docError
      ? searchParams.docError
      : searchParams.error === "cooldown"
        ? "Сотрудник недавно отозвал согласие на сотрудничество — повторный запрос можно отправить через 7 дней."
        : searchParams.error === "missing_fields" || searchParams.error === "validation"
          ? "Проверьте ФИО, корректный телефон и заполненные поля сотрудника."
          : undefined;

  return (
    <AgencyWorkersBoard
      agencyName={data.agencyName}
      workers={data.workers}
      pendingRequests={data.pendingRequests}
      invites={data.invites}
      positions={data.positions}
      initialTab={searchParams.tab === "invited" ? "invited" : undefined}
      renderedAt={Date.now()}
      bannerOk={bannerOk}
      bannerError={bannerError}
    />
  );
}
