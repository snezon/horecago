import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { agencyIdsOf } from "@/lib/domain/access";
import { lookupWorkerFromDatabases } from "@/lib/domain/worker-lookup";
import { recordPiiAccess } from "@/lib/audit";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";

/**
 * POST /api/integrations/worker-lookup
 * Подтягивает данные сотрудника по ИНН или телефону из:
 * - Jump.Finance OpenAPI (Т-Банк)
 * - ФНС НПД (statusnpd.nalog.ru)
 * - Внутренней базы Horeca.tech (ранее зарегистрированные сотрудники)
 * - Предпроверки реестров СБ
 */
export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Необходима авторизация" }, { status: 401 });
  }
  if (user.role !== "AGENCY" && user.role !== "HR") {
    return NextResponse.json({ error: "Недостаточно прав" }, { status: 403 });
  }

  const rl = checkRateLimit({
    key: `worker-lookup:${user.id}`,
    windowMs: 10 * 60_000,
    max: 25,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много запросов к Jump/ФНС. Подождите пару минут." },
      { status: 429 },
    );
  }

  let body: { inn?: string; phone?: string };
  try {
    body = (await req.json()) as { inn?: string; phone?: string };
  } catch {
    return NextResponse.json({ error: "Неверный формат запроса" }, { status: 400 });
  }

  const inn = String(body.inn ?? "").trim();
  const phone = String(body.phone ?? "").trim();
  if (!inn && !phone) {
    return NextResponse.json(
      { error: "Укажите ИНН или телефон для поиска в Jump и базах" },
      { status: 400 },
    );
  }

  // 152-ФЗ: паспортные поля отдаём только если работник уже в базе этого агентства
  // или проходит проверку СБ в этом отеле (право SECURITY), при подтверждённой почте/организации.
  let includeSensitive = false;
  let allowJumpHydration = false;
  let requestingAgencyId: string | null = null;
  let requestingOrgId: string | null = null;

  if (user.role === "AGENCY") {
    const [myAgencyId] = await agencyIdsOf(user.id);
    requestingAgencyId = myAgencyId ?? null;
    if (requestingAgencyId) {
      const [canPii, agencyOrg] = await Promise.all([
        canAccessSensitiveWorkerPii(user.id, requestingAgencyId),
        prisma.org.findUnique({ where: { id: requestingAgencyId }, select: { verified: true } }),
      ]);
      includeSensitive = canPii;
      allowJumpHydration = Boolean(agencyOrg?.verified);
    }
  } else if (user.role === "HR") {
    const ctx = await getHotelContext(user.id);
    requestingOrgId = ctx?.org.id ?? null;
    if (ctx) {
      const [canPii, hotelOrg] = await Promise.all([
        canAccessSensitiveWorkerPii(user.id, ctx.org.id),
        prisma.org.findUnique({ where: { id: ctx.org.id }, select: { verified: true } }),
      ]);
      includeSensitive = Boolean(ctx.can("SECURITY") && canPii);
      allowJumpHydration = Boolean(hotelOrg?.verified && ctx.can("SECURITY"));
    }
  }

  const result = await lookupWorkerFromDatabases({
    inn,
    phone,
    includeSensitive,
    allowJumpHydration,
    requestingAgencyId,
    requestingOrgId,
  });

  await recordPiiAccess({
    actorUserId: user.id,
    targetWorkerId: result.existingWorker?.id ?? null,
    orgId: requestingOrgId ?? requestingAgencyId,
    action: "WORKER_LOOKUP",
    resource: `found=${result.found}:sensitive=${Boolean(result.existingWorker)}`,
    ip: clientIpOf(req),
  });

  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
