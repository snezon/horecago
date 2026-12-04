import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { generateTimesheetCsvFor1C } from "@/lib/domain/diadoc-upd";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const fromStr = searchParams.get("from");
  const toStr = searchParams.get("to");
  const agencyId = searchParams.get("agencyId") || undefined;

  const now = new Date();
  const from = fromStr ? new Date(`${fromStr}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
  const to = toStr ? new Date(`${toStr}T23:59:59`) : new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

  const ts = await buildHotelTimesheet({ orgId: ctx.org.id, from, to, agencyId });
  const csv = generateTimesheetCsvFor1C(ts.details);

  const fileFrom = fromStr || from.toISOString().slice(0, 10);
  const fileTo = toStr || to.toISOString().slice(0, 10);

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tabel-1c-${fileFrom}_${fileTo}.csv"`,
    },
  });
}
