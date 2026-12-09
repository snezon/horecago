import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, switchActiveWorkspace } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { createOrg } from "@/lib/domain/orgs";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { geocodeAddress } from "@/lib/domain/geo";
import { cityKeyOf } from "@/lib/domain/city";
import { PERMISSIONS, serializePermissions } from "@/lib/domain/permissions";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Необходима авторизация." }, { status: 401 });
  }

  const rl = checkRateLimit({
    key: `create-org:${session.userId}`,
    windowMs: 60 * 60_000,
    max: 10,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много новых организаций за час. Попробуйте чуть позже." },
      { status: 429 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const type = body.type === "AGENCY" ? "AGENCY" : body.type === "CLIENT" ? "CLIENT" : null;
  const name = String(body.name ?? "").trim().slice(0, 120);
  const inn = String(body.inn ?? "").trim().slice(0, 20) || undefined;
  const address = String(body.address ?? "").trim().slice(0, 220) || null;
  let city = String(body.city ?? "").trim().slice(0, 80) || null;

  if (!type) {
    return NextResponse.json({ error: "Выберите тип организации." }, { status: 400 });
  }
  if (name.length < 2) {
    return NextResponse.json(
      { error: "Введите название организации (минимум 2 символа)." },
      { status: 400 },
    );
  }

  let lat: number | null = null;
  let lng: number | null = null;
  if (address) {
    const geo = await geocodeAddress(address, city).catch(() => null);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
      if (!city && geo.city) city = geo.city;
    }
  }

  const org = await createOrg({
    type,
    name,
    inn,
    address,
    city,
    lat,
    lng,
    ownerUserId: session.userId,
    verified: false,
  });

  // Выдаём полный набор прав владельцу и сразу создаём уникальный код приглашения
  await Promise.all([
    prisma.membership.update({
      where: { userId_orgId: { userId: session.userId, orgId: org.id } },
      data: { permissions: serializePermissions(PERMISSIONS) },
    }),
    ensureOrgJoinCode(org.id),
    type === "CLIENT" && !session.user.hrProfile
      ? prisma.hRProfile.create({
          data: {
            userId: session.userId,
            hotelName: name,
            address: address ?? "",
            city,
            cityKey: cityKeyOf(city),
          },
        })
      : Promise.resolve(),
  ]);

  const sw = await switchActiveWorkspace(org.id);
  const redirectTo = sw.redirectTo || (type === "AGENCY" ? "/agency/shifts" : "/hr");

  return NextResponse.json({
    ok: true,
    orgId: org.id,
    redirectTo,
  });
}
