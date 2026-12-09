import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { appUrl } from "@/lib/app-url";

export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;
  await destroySession();
  return NextResponse.redirect(appUrl("/?logged_out=1"), 303);
}
