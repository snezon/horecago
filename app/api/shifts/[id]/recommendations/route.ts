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
    select: { id: true, orgId: true, hrId: true, address: true, city: true },
  });
  if (!shift) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (user.role === "AGENCY") {
    const [agencyId] = await agencyIdsOf(user.id);
    if (!agencyId || !shift.orgId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const link = await prisma.hotelAgencyLink.findUnique({
      where: {
        clientOrgId_agencyOrgId: {
          clientOrgId: shift.orgId,
          agencyOrgId: agencyId,
        },
      },
    });
    if (!link || !link.active) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const recs = await recommendWorkersForShift({
      shiftId: shift.id,
      agencyId,
      orgId: shift.orgId,
      limitPerGroup: 20,
    });
    return NextResponse.json({
      shiftAddress: shift.address,
      shiftCity: shift.city,
      ...recs,
    });
  }

  // HR отеля
  const ctx = await getHotelContext(user.id);
  const canView = shift.hrId === user.id || (ctx && shift.orgId === ctx.org.id);
  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const recs = await recommendWorkersForShift({
    shiftId: shift.id,
    orgId: ctx?.org.id ?? shift.orgId ?? undefined,
    limitPerGroup: 15,
  });

  return NextResponse.json({
    shiftAddress: shift.address,
    shiftCity: shift.city,
    ...recs,
  });
}
