import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { agencyIdsOf } from "@/lib/domain/access";
import { prisma } from "@/lib/db";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { generateTimesheetCsvFor1C } from "@/lib/domain/diadoc-upd";
import { safeDownloadFilename } from "@/lib/safe-redirect";
import { recordPiiAccess } from "@/lib/audit";
import { clientIpOf } from "@/lib/rate-limit";
import { appUrl } from "@/lib/app-url";
import { mskMonthBounds, mskYmd, parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const fromStr = searchParams.get("from");
  const toStr = searchParams.get("to");
  const clientOrgIdParam = searchParams.get("clientOrgId");

  let targetOrgId: string | null = null;
  let targetAgencyId: string | undefined = searchParams.get("agencyId") || undefined;

  if (user.role === "HR") {
    const ctx = await getHotelContext(user.id);
    if (!ctx || !ctx.can("TIMESHEET")) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    if (!(await canAccessSensitiveWorkerPii(user.id, ctx.org.id))) {
      const accept = req.headers.get("accept") ?? "";
      if (accept.includes("text/html")) {
        return NextResponse.redirect(appUrl("/hr/timesheet?verifyRequired=1"));
      }
      return NextResponse.json({ error: "EMAIL_OR_ORG_VERIFICATION_REQUIRED" }, { status: 403 });
    }
    targetOrgId = ctx.org.id;
  } else if (user.role === "AGENCY") {
    const [myAgencyId] = await agencyIdsOf(user.id);
    if (!myAgencyId || !clientOrgIdParam) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    // SEC-7: 152-ФЗ — выгрузка ФИО и телефонов в 1С для агентства требует подтверждённой почты или верифицированного агентства
    if (!(await canAccessSensitiveWorkerPii(user.id, myAgencyId))) {
      return NextResponse.json({ error: "EMAIL_OR_ORG_VERIFICATION_REQUIRED" }, { status: 403 });
    }
    const link = await prisma.hotelAgencyLink.findUnique({
      where: {
        clientOrgId_agencyOrgId: { clientOrgId: clientOrgIdParam, agencyOrgId: myAgencyId },
      },
    });
    if (!link || !link.active) {
      const hasConfirmedShift = await prisma.application.findFirst({
        where: {
          agencyId: myAgencyId,
          status: "HIRED",
          OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
          shift: { orgId: clientOrgIdParam },
        },
        select: { id: true },
      });
      if (!hasConfirmedShift) {
        return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
      }
    }
    targetOrgId = clientOrgIdParam;
    targetAgencyId = myAgencyId;
  }

  if (!targetOrgId) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const from = parseMskDateStart(fromStr) ?? monthBounds.start;
  const to = parseMskDateEnd(toStr) ?? monthBounds.end;

  const ts = await buildHotelTimesheet({ orgId: targetOrgId, from, to, agencyId: targetAgencyId });
  const csv = generateTimesheetCsvFor1C(ts.details);

  const fileFrom = mskYmd(from);
  const fileTo = mskYmd(to);
  const filename = safeDownloadFilename(`tabel-1c-${fileFrom}_${fileTo}.csv`, "tabel-1c.csv");

  await recordPiiAccess({
    actorUserId: user.id,
    orgId: targetOrgId,
    action: "EXPORT_1C",
    resource: `period:${fileFrom}_${fileTo}:rows=${ts.details.length}`,
    ip: clientIpOf(req),
  });

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
