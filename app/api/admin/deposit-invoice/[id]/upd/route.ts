import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { buildDepositUpdResponse } from "@/lib/domain/commission-upd-response";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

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
