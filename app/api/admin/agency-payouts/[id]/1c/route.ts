import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  generateAgencyPayout1CExchangeTxt,
  parseFrozenAgencyRequisites,
} from "@/lib/domain/agency-payouts";
import { safeDownloadFilename } from "@/lib/safe-redirect";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const reqRow = await prisma.agencyPayoutRequest.findUnique({
    where: { id: params.id },
  });
  if (!reqRow) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const requisites = parseFrozenAgencyRequisites(reqRow.requisitesJson);
  if (!requisites) {
    return NextResponse.json({ error: "INVALID_REQUISITES" }, { status: 422 });
  }

  const file = generateAgencyPayout1CExchangeTxt({
    requestNumber: reqRow.requestNumber,
    createdAt: reqRow.createdAt,
    amountRub: reqRow.netPayoutRub,
    purpose: reqRow.purpose,
    requisites,
  });

  const safeName = safeDownloadFilename(file.filename, "tbank_payout_1c.txt");
  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=windows-1251",
      "Content-Disposition": `attachment; filename="${safeName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
