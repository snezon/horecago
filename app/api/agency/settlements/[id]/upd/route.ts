import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getAdminSession } from "@/lib/admin-auth";
import { agencyIdsOf } from "@/lib/domain/access";
import { prisma } from "@/lib/db";
import { buildAgencyCommissionUpdResponse } from "@/lib/domain/agency-documents-response";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  const admin = await getAdminSession();
  const isAdmin = Boolean(admin);
  const user = isAdmin ? null : await getCurrentUser();
  if (!isAdmin && !user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const settlement = await prisma.agencyMonthlySettlement.findUnique({
    where: { id: params.id },
    include: {
      agencyOrg: {
        select: {
          id: true,
          name: true,
          legalName: true,
          inn: true,
          kpp: true,
          address: true,
          edoId: true,
        },
      },
    },
  });
  if (!settlement) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  if (!isAdmin) {
    if (user?.role !== "AGENCY") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    const myAgencyIds = await agencyIdsOf(user.id);
    if (!myAgencyIds.includes(settlement.agencyOrgId)) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
  }

  const { searchParams } = new URL(req.url);
  const format = searchParams.get("format") || "pdf";

  return buildAgencyCommissionUpdResponse({
    settlement,
    agencyOrg: settlement.agencyOrg,
    format,
  });
}
