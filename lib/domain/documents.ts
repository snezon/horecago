import { prisma } from "@/lib/db";
import { parsePermissions } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { isSyntheticEmail } from "@/lib/format";

/**
 * Кто вправе видеть документы работника — правило общее для всего, что
 * связано с документами (сам файл, список на карточке работника и т.п.):
 * — сам работник;
 * — сотрудник агентства, которое его представляет (статус ACTIVE);
 * — заказчик, к смене которого работник имеет отношение (отклик или приглашение).
 * Всем остальным — нет, включая прочих заказчиков площадки.
 *
 * Вынесено отдельно от canViewDocumentUrl и canViewWorkerDocuments, чтобы
 * правило не могло разъехаться между ними — обе функции обязаны совпадать
 * по смыслу всегда.
 */
export async function canViewWorkerDocuments(
  viewerUserId: string,
  workerUserId: string,
) {
  if (workerUserId === viewerUserId) return true;

  const agencyLink = await prisma.representation.findFirst({
    where: {
      workerId: workerUserId,
      status: "ACTIVE",
      agency: { memberships: { some: { userId: viewerUserId } } },
    },
    select: { agencyId: true },
  });
  // SEC-7: 152-ФЗ — агентство видит сканы только после подтверждения почты сотрудника или верификации агентства
  if (agencyLink && (await canAccessSensitiveWorkerPii(viewerUserId, agencyLink.agencyId))) {
    return true;
  }

  // 152-ФЗ: в отеле сканы паспортов и медкнижек доступны только сотрудникам с правом SECURITY (или OWNER/ADMIN)
  // подтверждённого отеля (или с подтверждённой реальной почтой), на смену которого откликался работник.
  const viewerUser = await prisma.user.findUnique({
    where: { id: viewerUserId },
    select: {
      email: true,
      emailVerifiedAt: true,
      memberships: {
        where: { org: { type: "CLIENT" } },
        select: {
          orgId: true,
          role: true,
          permissions: true,
          org: { select: { verified: true } },
        },
      },
    },
  });
  if (!viewerUser) return false;

  const hasVerifiedRealEmail = Boolean(
    viewerUser.emailVerifiedAt && !isSyntheticEmail(viewerUser.email),
  );
  const securityOrgIds = viewerUser.memberships
    .filter(
      (m) =>
        (hasVerifiedRealEmail || m.org.verified) &&
        (m.role === "OWNER" ||
          m.role === "ADMIN" ||
          parsePermissions(m.permissions).includes("SECURITY")),
    )
    .map((m) => m.orgId);

  if (securityOrgIds.length === 0) return false;

  // 152-ФЗ: одного WorkerOrgClearance недостаточно — требуется реальный отклик/найм
  // (одностороннее приглашение HR без ответа работника не открывает доступ к паспорту).
  const application = await prisma.application.findFirst({
    where: {
      workerId: workerUserId,
      shift: { orgId: { in: securityOrgIds } },
      OR: [{ status: "HIRED" }, { initiator: { not: "HR" } }],
    },
    select: { id: true },
  });
  return Boolean(application);
}

export async function canViewDocumentUrl(viewerUserId: string, url: string) {
  const doc = await prisma.document.findFirst({ where: { url } });
  if (doc) {
    return canViewWorkerDocuments(viewerUserId, doc.workerId);
  }

  const [photoOwner, shiftFile] = await Promise.all([
    prisma.workerProfile.findFirst({
      where: { photoUrl: url },
      select: { userId: true, isLookingForWork: true },
    }),
    prisma.shiftFile.findFirst({
      where: { url },
      include: {
        shift: { select: { id: true, orgId: true, hrId: true, status: true, visibility: true } },
      },
    }),
  ]);
  if (photoOwner) {
    if (photoOwner.userId === viewerUserId) return true;
    if (photoOwner.isLookingForWork) return true;
    // Для скрытого профиля — фото доступно только своему агентству или отелю с откликом
    const [agencyRep, hotelApp] = await Promise.all([
      prisma.representation.findFirst({
        where: {
          workerId: photoOwner.userId,
          status: "ACTIVE",
          agency: { memberships: { some: { userId: viewerUserId } } },
        },
        select: { id: true },
      }),
      prisma.application.findFirst({
        where: {
          workerId: photoOwner.userId,
          OR: [{ status: "HIRED" }, { initiator: { not: "HR" } }],
          shift: { org: { memberships: { some: { userId: viewerUserId } } } },
        },
        select: { id: true },
      }),
    ]);
    return Boolean(agencyRep || hotelApp);
  }
  if (!shiftFile) return false;

  const shift = shiftFile.shift;
  // Для legacy-смен без orgId проверяем hrId; при наличии orgId — только активное членство в отеле.
  if (!shift.orgId && shift.hrId === viewerUserId) return true;

  const viewer = await prisma.user.findUnique({
    where: { id: viewerUserId },
    select: {
      role: true,
      memberships: { select: { orgId: true, org: { select: { type: true } } } },
    },
  });
  if (!viewer) return false;

  // Сотрудник отеля-владельца смены
  if (shift.orgId && viewer.memberships.some((m) => m.orgId === shift.orgId)) {
    return true;
  }
  // Агентство для открытой смены (если отель не отключил аккредитацию этому агентству)
  if (viewer.role === "AGENCY" && shift.status === "OPEN") {
    const agencyOrgIds = viewer.memberships
      .filter((m) => m.org.type === "AGENCY")
      .map((m) => m.orgId);
    if (shift.orgId && agencyOrgIds.length > 0) {
      const blocked = await prisma.hotelAgencyLink.findFirst({
        where: {
          clientOrgId: shift.orgId,
          agencyOrgId: { in: agencyOrgIds },
          active: false,
        },
        select: { id: true },
      });
      if (!blocked) return true;
    } else if (!shift.orgId) {
      return true;
    }
  }
  // Исполнитель: открытая публичная смена или уже есть заявка на смену
  if (shift.status === "OPEN" && shift.visibility === "PUBLIC") {
    return true;
  }
  const hasApp = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId: shift.id, workerId: viewerUserId } },
    select: { id: true },
  });
  return Boolean(hasApp);
}

/**
 * Кто вправе загружать документ за работника:
 * — сам работник;
 * — сотрудник агентства, которое его представляет (статус ACTIVE).
 * Заказчики (HR) и посторонние агентства — нет. Согласие работника
 * (hasConsent) сюда не входит — это отдельная проверка, общая для обоих
 * случаев, и делается вызывающим кодом (см. app/api/documents/route.ts).
 */
export async function canUploadFor(actorUserId: string, workerUserId: string) {
  if (actorUserId === workerUserId) return true;

  const agencyLink = await prisma.representation.findFirst({
    where: {
      workerId: workerUserId,
      status: "ACTIVE",
      agency: { memberships: { some: { userId: actorUserId } } },
    },
  });
  return Boolean(agencyLink);
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/**
 * Истёк ли срок документа к дате смены — сравниваем именно с датой смены,
 * а не с сегодняшним днём: человек с медкнижкой до 20 сентября может выйти
 * на смену раньше этой даты, но не позже, и заказчику нужно видеть это
 * заранее, а не утром в день выхода. Сравнение по календарным дням: если
 * срок истекает в день самой смены, документ ещё действует (человек допущен).
 */
export function isExpiredForShift(
  expiresAt: Date | null | undefined,
  shiftStart: Date,
): boolean {
  if (!expiresAt) return false;
  return startOfDay(expiresAt).getTime() < startOfDay(shiftStart).getTime();
}

/**
 * Текст баннера над просроченными документами подтверждённого кандидата —
 * называет, какие именно документы истекли, а не просто "документ": если
 * у человека загружены и паспорт, и медкнижка, а просрочена только одна,
 * работодателю не придётся раскрывать список и сверять вручную в момент,
 * когда он решает, успеет ли найти замену. Принимает уже готовые русские
 * названия (те же, что в списке документов, — см. kindLabel в
 * app/hr/shifts/[id]/page.tsx), чтобы формулировки не разъехались.
 */
export function expiredDocumentsBannerText(expiredKindLabels: string[]): string {
  const unique = Array.from(new Set(expiredKindLabels.map((l) => l.trim())));
  if (unique.length === 0) return "";

  const lowered = unique.map((l) => l.charAt(0).toLowerCase() + l.slice(1));
  const list = lowered.join(", ");
  const capitalized = list.charAt(0).toUpperCase() + list.slice(1);
  const verb = unique.length === 1 ? "истекает" : "истекают";
  return `${capitalized} ${verb} до даты смены`;
}
