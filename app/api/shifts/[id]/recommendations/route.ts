import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { agencyIdsOf } from "@/lib/domain/access";
import { getHotelContext } from "@/lib/domain/permissions";
import { recommendWorkersForShift } from "@/lib/domain/geo-matching";
import { prisma } from "@/lib/db";

/**
 * GET /api/shifts/[id]/recommendations
 * Возвращает подходящих кандидатов под конкретную смену, разделённых на 2 списка:
 * 1) agencyCandidates — сотрудники из агентства
 * 2) selfRegisteredCandidates — сотрудники, зарегистрировавшиеся самостоятельно рядом
 */
function maskSelfRegistered<T extends { phone: string | null; homeAddress: string | null; city: string | null; metro: string | null }>(
  list: T[],
): T[] {
  return list.map((c) => {
    const digits = (c.phone ?? "").replace(/\D/g, "");
    const maskedPhone = digits.length >= 4 ? `+7 *** ***-**-${digits.slice(-2)}` : null;
    const publicArea = [c.city, c.metro ? `м. ${c.metro}` : null].filter(Boolean).join(", ");
    return {
      ...c,
      phone: maskedPhone,
      homeAddress: publicArea || null,
    };
  });
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (user.role !== "AGENCY" && user.role !== "HR") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const shift = await prisma.shift.findUnique({
    where: { id: params.id },
    select: { id: true, orgId: true, hrId: true, status: true, address: true, city: true },
  });
  if (!shift) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (user.role === "AGENCY") {
    const [agencyId] = await agencyIdsOf(user.id);
    if (!agencyId || shift.status !== "OPEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    let isAccredited = false;
    if (shift.orgId) {
      const link = await prisma.hotelAgencyLink.findUnique({
        where: { clientOrgId_agencyOrgId: { clientOrgId: shift.orgId, agencyOrgId: agencyId } },
        select: { active: true },
      });
      if (link && !link.active) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      isAccredited = Boolean(link?.active);
    }

    // Неаккредитованному агентству не раскрываем внутренние статусы СБ / TOP чужого отеля (явный null!)
    const recs = await recommendWorkersForShift({
      shiftId: shift.id,
      agencyId,
      orgId: isAccredited ? (shift.orgId ?? null) : null,
      limitPerGroup: 20,
    });
    return NextResponse.json(
      {
        shiftAddress: shift.address,
        shiftCity: shift.city,
        ...recs,
        selfRegisteredCandidates: maskSelfRegistered(recs.selfRegisteredCandidates),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  // HR отеля: требуется право AGENCIES и принадлежность смены активному отелю
  const ctx = await getHotelContext(user.id);
  const canView = Boolean(ctx && ctx.can("AGENCIES") && shift.orgId === ctx.org.id);
  if (!canView || !ctx) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const recs = await recommendWorkersForShift({
    shiftId: shift.id,
    orgId: ctx.org.id,
    limitPerGroup: 15,
  });

  return NextResponse.json(
    {
      shiftAddress: shift.address,
      shiftCity: shift.city,
      ...recs,
      selfRegisteredCandidates: maskSelfRegistered(recs.selfRegisteredCandidates),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
