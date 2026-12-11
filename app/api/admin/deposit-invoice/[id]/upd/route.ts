import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/domain/access";
import { buildDepositUpdResponse } from "@/lib/domain/commission-upd-response";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!user.emailVerifiedAt || !isAdmin(user.email)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const invoice = await prisma.hotelDepositInvoice.findUnique({
    where: { id: params.id },
    include: { org: true },
  });
  if (!invoice) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  return buildDepositUpdResponse({
    invoice,
    buyerOrg: invoice.org,
    format: searchParams.get("format") ?? "html",
    xmlDownloadBasePath: `/api/admin/deposit-invoice/${invoice.id}/upd`,
  });
}
