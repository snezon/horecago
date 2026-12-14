import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { agencyIdsOf } from "@/lib/domain/access";
import { prisma } from "@/lib/db";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { generateUpdXml503 } from "@/lib/domain/diadoc-upd";
import { buildHotelAgencyUpdPdfResponse } from "@/lib/domain/agency-documents-response";
import { safeDownloadFilename } from "@/lib/safe-redirect";
import { mskMonthBounds, parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const fromStr = searchParams.get("from");
  const toStr = searchParams.get("to");
  const agencyIdParam = searchParams.get("agencyId");
  const clientOrgIdParam = searchParams.get("clientOrgId");
  const docNumber = searchParams.get("docNumber") || String(Math.floor(1000 + Math.random() * 9000));
  const format = (searchParams.get("format") || "xml").toLowerCase();

  let targetOrgId: string | null = null;
  let buyer: { legalName: string; inn: string; kpp?: string | null; edoId?: string | null } | null = null;
  let targetAgencyId: string | null = agencyIdParam;

  if (user.role === "HR") {
    const ctx = await getHotelContext(user.id);
    if (!ctx || !ctx.can("TIMESHEET")) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    targetOrgId = ctx.org.id;
    buyer = {
      legalName: ctx.org.legalName || ctx.org.name,
      inn: ctx.org.inn || "0000000000",
      kpp: ctx.org.kpp,
      edoId: ctx.org.edoId,
    };
  } else if (user.role === "AGENCY") {
    const [myAgencyId] = await agencyIdsOf(user.id);
    if (!myAgencyId || !clientOrgIdParam) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    const link = await prisma.hotelAgencyLink.findUnique({
      where: {
        clientOrgId_agencyOrgId: { clientOrgId: clientOrgIdParam, agencyOrgId: myAgencyId },
      },
      include: { clientOrg: true },
    });
    let clientOrg = link?.active ? link.clientOrg : null;
    if (!clientOrg) {
      // Открытый рынок или деактивированный договор: разрешаем экспорт УПД, если есть подтверждённые смены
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
      clientOrg = link?.clientOrg ?? (await prisma.org.findUnique({ where: { id: clientOrgIdParam } }));
      if (!clientOrg) {
        return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
      }
    }
    targetOrgId = clientOrg.id;
    targetAgencyId = myAgencyId;
    buyer = {
      legalName: clientOrg.legalName || clientOrg.name,
      inn: clientOrg.inn || "0000000000",
      kpp: clientOrg.kpp,
      edoId: clientOrg.edoId,
    };
  }

  if (!targetOrgId || !buyer) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const from = parseMskDateStart(fromStr) ?? monthBounds.start;
  const to = parseMskDateEnd(toStr) ?? monthBounds.end;

  const ts = await buildHotelTimesheet({
    orgId: targetOrgId,
    from,
    to,
    agencyId: targetAgencyId,
  });

  // FIN-11: УПД формируется только для реальных агентств (никогда не выгружаем JUMP_DIRECT с фиктивным ИНН 0000000000)
  const summary = targetAgencyId
    ? ts.byAgency.find((a) => a.agencyId === targetAgencyId)
    : ts.byAgency.find((a) => Boolean(a.agencyId));

  if (!summary || !summary.agencyId || summary.groupedLines.length === 0) {
    return NextResponse.json(
      { error: "Нет подтверждённых часов агентств за выбранный период для формирования УПД." },
      { status: 400 },
    );
  }

  if (format === "pdf" || format === "html") {
    return buildHotelAgencyUpdPdfResponse({
      docNumber,
      docDate: to,
      periodFrom: from,
      periodTo: to,
      buyer,
      summary,
    });
  }

  const upd = generateUpdXml503({
    docNumber,
    docDate: to,
    periodFrom: from,
    periodTo: to,
    buyer,
    summary,
  });

  const safeUpdFilename = safeDownloadFilename(upd.filename, "upd.xml");
  return new NextResponse(new Uint8Array(upd.buffer), {
    headers: {
      "Content-Type": "application/xml; charset=windows-1251",
      "Content-Disposition": `attachment; filename="${safeUpdFilename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
