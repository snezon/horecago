import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { loadHotelSecurityQueue } from "@/lib/services/hr-security";
import { csvQuotedCell } from "@/lib/csv";
import { safeDownloadFilename } from "@/lib/safe-redirect";
import { recordPiiAccess } from "@/lib/audit";
import { clientIpOf } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const SB_STATUS_RU: Record<string, string> = {
  PENDING: "На проверке СБ",
  APPROVED: "Допущен СБ",
  REVISION: "Отклонён (доработка)",
  REJECTED: "Не допущен (финальный блок)",
};

/**
 * Выгрузка списка кандидатов для ручной передачи в Службу безопасности отеля (CSV UTF-8 с BOM для Excel).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "HR") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!(await canAccessSensitiveWorkerPii(user.id, ctx.org.id))) {
    return NextResponse.json(
      { error: "Подтвердите корпоративную почту или организацию для выгрузки ПДн СБ" },
      { status: 403 },
    );
  }

  const tab = (req.nextUrl.searchParams.get("tab") || "PENDING").toUpperCase();
  const { allRows } = await loadHotelSecurityQueue(ctx.org.id);

  const rows = allRows.filter((r) => {
    if (tab === "ALL") return true;
    if (tab === "PENDING") return r.sbStatus === "PENDING";
    if (tab === "APPROVED") return r.sbStatus === "APPROVED";
    if (tab === "REVISION") return r.sbStatus === "REVISION";
    if (tab === "REJECTED") return r.sbStatus === "REJECTED" || r.listStatus === "BLACKLIST";
    if (tab === "TOP") return r.listStatus === "TOP";
    if (tab === "BLACKLIST") return r.listStatus === "BLACKLIST";
    return true;
  });

  const header = [
    "ФИО",
    "Дата рождения",
    "Паспорт (серия и номер)",
    "ИНН",
    "Медкнижка (№ ЛМК)",
    "ЛМК действует до",
    "Телефон",
    "Должности",
    "Агентство",
    "Ближайшая смена",
    "Статус СБ",
    "Причина / комментарий СБ",
  ];

  const lines = [
    header.map(csvQuotedCell).join(";"),
    ...rows.map((r) => {
      const wp = r.worker.workerProfile;
      const passport =
        wp?.passportSeries || wp?.passportNumber
          ? `${wp?.passportSeries ?? ""} ${wp?.passportNumber ?? ""}`.trim()
          : "";
      const medExp = wp?.medBookExpiresAt
        ? wp.medBookExpiresAt.toLocaleDateString("ru-RU")
        : "";
      const skills = wp?.skills.map((s) => s.position.name).join(", ") ?? "";
      return [
        r.worker.name || r.worker.email,
        wp?.birthDate ?? "",
        passport,
        wp?.inn ?? "",
        wp?.medBookNumber ?? (wp?.hasMedBook ? "Есть (номер не указан)" : ""),
        medExp,
        r.worker.phone ?? "",
        skills,
        r.agencyNames.join(", ") || "Самостоятельно",
        r.latestShift,
        SB_STATUS_RU[r.sbStatus] ?? r.sbStatus,
        r.sbReason ?? "",
      ]
        .map(csvQuotedCell)
        .join(";");
    }),
  ];

  const body = `\uFEFF${lines.join("\r\n")}\r\n`;
  const today = new Date().toISOString().slice(0, 10);
  const fileName = safeDownloadFilename(`sb-check-${tab.toLowerCase()}-${today}.csv`, "sb-check.csv");

  await recordPiiAccess({
    actorUserId: user.id,
    orgId: ctx.org.id,
    action: "EXPORT_SB",
    resource: `${fileName} (rows=${rows.length})`,
    ip: clientIpOf(req),
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
