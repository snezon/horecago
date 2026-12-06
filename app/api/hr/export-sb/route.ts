import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";

export const dynamic = "force-dynamic";

function csvCell(v: string | null | undefined): string {
  const raw = String(v ?? "").replace(/\r?\n/g, " ").trim();
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

const SB_STATUS_RU: Record<string, string> = {
  PENDING: "На проверке СБ",
  APPROVED: "Допущен СБ",
  REVISION: "Отклонён (доработка)",
  REJECTED: "Не допущен (финальный блок)",
};

/**
 * Выгрузка списка кандидатов для ручной передачи в Службу безопасности отеля (CSV UTF-8 с BOM для Excel).
 * По умолчанию выгружает кандидатов со статусом PENDING (ещё не прошли проверку СБ).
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

  const tab = (req.nextUrl.searchParams.get("tab") || "PENDING").toUpperCase();

  const [clearances, orgApplications] = await Promise.all([
    prisma.workerOrgClearance.findMany({
      where: { orgId: ctx.org.id },
      include: {
        worker: {
          include: {
            workerProfile: { include: { skills: { include: { position: true } } } },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.application.findMany({
      where: { shift: { orgId: ctx.org.id } },
      include: {
        agency: true,
        shift: { select: { title: true, shiftStart: true } },
        worker: {
          include: {
            workerProfile: { include: { skills: { include: { position: true } } } },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 400,
    }),
  ]);

  const byWorker = new Map<
    string,
    {
      worker: (typeof clearances)[number]["worker"];
      sbStatus: string;
      sbReason: string | null;
      listStatus: string;
      agencyNames: string[];
      latestShift: string;
    }
  >();

  for (const c of clearances) {
    byWorker.set(c.workerId, {
      worker: c.worker,
      sbStatus: c.sbStatus,
      sbReason: c.sbReason,
      listStatus: c.listStatus,
      agencyNames: c.worker.representations.map((r) => r.agency.name),
      latestShift: "",
    });
  }

  for (const app of orgApplications) {
    const shiftLabel = `${app.shift.title} (${app.shift.shiftStart.toLocaleDateString("ru-RU")})`;
    const existing = byWorker.get(app.workerId);
    if (!existing) {
      byWorker.set(app.workerId, {
        worker: app.worker,
        sbStatus: "PENDING",
        sbReason: null,
        listStatus: "NONE",
        agencyNames: app.agency
          ? [app.agency.name]
          : app.worker.representations.map((r) => r.agency.name),
        latestShift: shiftLabel,
      });
    } else {
      if (!existing.latestShift) existing.latestShift = shiftLabel;
      if (app.agency && !existing.agencyNames.includes(app.agency.name)) {
        existing.agencyNames.push(app.agency.name);
      }
    }
  }

  const rows = Array.from(byWorker.values()).filter((r) => {
    if (tab === "ALL") return true;
    if (tab === "PENDING") return r.sbStatus === "PENDING";
    if (tab === "APPROVED") return r.sbStatus === "APPROVED";
    if (tab === "REVISION") return r.sbStatus === "REVISION";
    if (tab === "REJECTED") return r.sbStatus === "REJECTED";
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
    header.map(csvCell).join(";"),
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
        .map(csvCell)
        .join(";");
    }),
  ];

  // UTF-8 BOM + semicolon separator so Excel on macOS/Windows opens Cyrillic in clean columns immediately
  const body = `\uFEFF${lines.join("\r\n")}\r\n`;
  const today = new Date().toISOString().slice(0, 10);
  const fileName = `sb-check-${tab.toLowerCase()}-${today}.csv`;

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
