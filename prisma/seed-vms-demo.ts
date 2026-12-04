import { PrismaClient } from "@prisma/client";
import { ROLE_PRESETS, serializePermissions } from "../lib/domain/permissions";

const prisma = new PrismaClient();
const DEMO_DOMAIN = "demo.horecago.test";

async function main() {
  // 1. Позиции (если ещё не засеяны)
  const positionNames = [
    "Горничная",
    "Официант",
    "Повар",
    "Мойщик посуды",
    "Грузчик",
    "Бармен",
    "Хостес",
  ];
  const positions = new Map<string, number>();
  for (const name of positionNames) {
    const p = await prisma.position.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    positions.set(name, p.id);
  }

  // 2. Отель Cosmos (Пилот VMS)
  let hotel = await prisma.org.findFirst({
    where: { inn: "5020087545", type: "CLIENT" },
  });
  if (!hotel) {
    hotel = await prisma.org.create({
      data: {
        type: "CLIENT",
        name: "Cosmos Hotel (Пилот VMS)",
        legalName: 'Общество с ограниченной ответственностью "Космос Отель Менеджмент"',
        inn: "5020087545",
        kpp: "502045001",
        address: "129366, г. Москва, пр-кт Мира, д. 150",
        edoId: "2BM-5020087545-502001001-202007290851577739861",
        city: "Москва",
        cityKey: "москва",
        plan: "FREE",
        verified: true,
      },
    });
  }

  // 3. Команда отеля с разными галочками прав (единый интерфейс!)
  const teamSpecs = [
    {
      email: `gm.cosmos@${DEMO_DOMAIN}`,
      name: "Алексей Соколов (Управляющий)",
      preset: "OWNER",
      department: "Управление отелем",
    },
    {
      email: `hr.cosmos@${DEMO_DOMAIN}`,
      name: "Елена Морозова (HR отеля)",
      preset: "HR",
      department: "Отдел персонала",
    },
    {
      email: `supervisor.cosmos@${DEMO_DOMAIN}`,
      name: "Дмитрий Волков (Супервайзер F&B)",
      preset: "SUPERVISOR",
      department: "ИЗЛС.Ресторан Форрест",
    },
    {
      email: `sb.cosmos@${DEMO_DOMAIN}`,
      name: "Сергей Громов (Служба безопасности)",
      preset: "SECURITY",
      department: "СБ",
    },
    {
      email: `buh.cosmos@${DEMO_DOMAIN}`,
      name: "Ольга Кузнецова (Бухгалтерия / ЭДО)",
      preset: "ACCOUNTANT",
      department: "Бухгалтерия 1С",
    },
  ];

  const teamUsers = new Map<string, string>();
  for (const t of teamSpecs) {
    const preset = ROLE_PRESETS[t.preset]!;
    const u = await prisma.user.upsert({
      where: { email: t.email },
      update: { name: t.name, role: "HR", emailVerifiedAt: new Date() },
      create: {
        email: t.email,
        name: t.name,
        role: "HR",
        emailVerifiedAt: new Date(),
        hrProfile: {
          create: {
            hotelName: hotel.name,
            address: hotel.address ?? "Москва, пр-кт Мира, д. 150",
            city: "Москва",
            cityKey: "москва",
          },
        },
      },
    });
    await prisma.membership.upsert({
      where: { userId_orgId: { userId: u.id, orgId: hotel.id } },
      update: {
        role: preset.role,
        permissions: serializePermissions(preset.permissions),
        department: t.department,
      },
      create: {
        userId: u.id,
        orgId: hotel.id,
        role: preset.role,
        permissions: serializePermissions(preset.permissions),
        department: t.department,
      },
    });
    teamUsers.set(t.preset, u.id);
  }

  // 4. Подразделения (ЦФО) из реального УПД Диадока
  const deptSpecs = [
    { name: "ИЗЛС.Ресторан КСК Fedelta", code: "CFO-01" },
    { name: "ИЗЛС.Ресторан Форрест", code: "CFO-02" },
    { name: "ИЗЛС.Ресторан Эмеральд", code: "CFO-03" },
    { name: "ИЗЛС.Служба банкетов", code: "CFO-04" },
    { name: "Хаускипинг (Этажи)", code: "CFO-05" },
  ];
  const deptIds = new Map<string, string>();
  for (const d of deptSpecs) {
    const row = await prisma.department.upsert({
      where: { orgId_name: { orgId: hotel.id, name: d.name } },
      update: { code: d.code },
      create: { orgId: hotel.id, name: d.name, code: d.code },
    });
    deptIds.set(d.name, row.id);
  }

  // 5. Тарифная сетка и грейды
  const gradeSpecs = [
    {
      pos: "Повар",
      name: "G2 Повар-универсал",
      serviceName: "Услуги по приготовлению пищи",
      baseHourlyRate: 680,
      urgentMultiplier: 2.0,
    },
    {
      pos: "Официант",
      name: "G1 Стажёр (до 1 года)",
      serviceName: "Услуги по обслуживанию гостей",
      baseHourlyRate: 500,
      urgentMultiplier: 2.5,
    },
    {
      pos: "Официант",
      name: "G3 Банкетный профи (5+ лет)",
      serviceName: "Услуги по банкетному обслуживанию",
      baseHourlyRate: 1500,
      urgentMultiplier: 1.5,
    },
    {
      pos: "Мойщик посуды",
      name: "G1 Стандарт",
      serviceName: "Услуги по мойке кухонного инвентаря",
      baseHourlyRate: 520,
      urgentMultiplier: 2.2,
    },
    {
      pos: "Грузчик",
      name: "G1 Стандарт",
      serviceName: "Погрузочно-разгрузочные услуги",
      baseHourlyRate: 490,
      urgentMultiplier: 2.2,
    },
    {
      pos: "Горничная",
      name: "G2 Номерной фонд",
      serviceName: "Услуги по уборке номерного фонда",
      baseHourlyRate: 560,
      urgentMultiplier: 2.2,
    },
  ];
  const gradeIds = new Map<string, string>();
  for (const g of gradeSpecs) {
    const positionId = positions.get(g.pos)!;
    const row = await prisma.positionGrade.upsert({
      where: { orgId_positionId_name: { orgId: hotel.id, positionId, name: g.name } },
      update: {
        serviceName: g.serviceName,
        baseHourlyRate: g.baseHourlyRate,
        urgentMultiplier: g.urgentMultiplier,
      },
      create: {
        orgId: hotel.id,
        positionId,
        name: g.name,
        serviceName: g.serviceName,
        baseHourlyRate: g.baseHourlyRate,
        urgentMultiplier: g.urgentMultiplier,
      },
    });
    gradeIds.set(`${g.pos}:${g.name}`, row.id);
  }

  // 6. Два HR-агентства (включая реквизиты реального УПД для тестирования сверки!)
  const agencySpecs = [
    {
      email: `ancor@${DEMO_DOMAIN}`,
      userName: "Татьяна Пахомова (АНКОР)",
      orgName: "АНКОР Кадровые решения",
      legalName: 'Общество с ограниченной ответственностью "АНКОР Кадровые решения"',
      inn: "7725683815",
      kpp: "775050001",
      edoId: "2BM-7725683815-2013022203394478500900000000000",
      contractNumber: "ProjTeams-483-26/MSK",
      contractDate: "01.06.2026",
      vatRate: 22,
      commissionPct: 3.0,
    },
    {
      email: `staffpro@${DEMO_DOMAIN}`,
      userName: "Игорь Петров (HoReCa StaffPro)",
      orgName: "HoReCa StaffPro",
      legalName: 'ООО "Хорека СтаффПро"',
      inn: "7714900112",
      kpp: "771401001",
      edoId: "2BM-7714900112-771401001",
      contractNumber: "SP-109/26",
      contractDate: "15.03.2026",
      vatRate: 22,
      commissionPct: 3.0,
    },
  ];

  const agencyIds = new Map<string, string>();
  for (const ag of agencySpecs) {
    const u = await prisma.user.upsert({
      where: { email: ag.email },
      update: { name: ag.userName, role: "AGENCY", emailVerifiedAt: new Date() },
      create: {
        email: ag.email,
        name: ag.userName,
        role: "AGENCY",
        emailVerifiedAt: new Date(),
      },
    });
    let org = await prisma.org.findFirst({ where: { inn: ag.inn, type: "AGENCY" } });
    if (!org) {
      org = await prisma.org.create({
        data: {
          type: "AGENCY",
          name: ag.orgName,
          legalName: ag.legalName,
          inn: ag.inn,
          kpp: ag.kpp,
          edoId: ag.edoId,
          city: "Москва",
          cityKey: "москва",
          verified: true,
        },
      });
    }
    await prisma.membership.upsert({
      where: { userId_orgId: { userId: u.id, orgId: org.id } },
      update: { role: "OWNER" },
      create: { userId: u.id, orgId: org.id, role: "OWNER" },
    });
    await prisma.hotelAgencyLink.upsert({
      where: { clientOrgId_agencyOrgId: { clientOrgId: hotel.id, agencyOrgId: org.id } },
      update: {
        contractNumber: ag.contractNumber,
        contractDate: ag.contractDate,
        vatRate: ag.vatRate,
        commissionPct: ag.commissionPct,
        paymentDays: 14,
        active: true,
      },
      create: {
        clientOrgId: hotel.id,
        agencyOrgId: org.id,
        contractNumber: ag.contractNumber,
        contractDate: ag.contractDate,
        vatRate: ag.vatRate,
        commissionPct: ag.commissionPct,
        paymentDays: 14,
        active: true,
      },
    });
    agencyIds.set(ag.orgName, org.id);
  }

  // 7. Тестовые работники + допуски СБ + Топ/Блек-лист
  const ancorId = agencyIds.get("АНКОР Кадровые решения")!;
  const staffProId = agencyIds.get("HoReCa StaffPro")!;

  const workerSpecs = [
    { email: `w.ivanov@${DEMO_DOMAIN}`, name: "Иван Смирнов", phone: "+79991112233", agencyId: ancorId, sb: "APPROVED", list: "TOP", pos: "Повар" },
    { email: `w.petrova@${DEMO_DOMAIN}`, name: "Мария Козлова", phone: "+79991112244", agencyId: ancorId, sb: "APPROVED", list: "NONE", pos: "Официант" },
    { email: `w.sidorov@${DEMO_DOMAIN}`, name: "Артём Новиков", phone: "+79991112255", agencyId: staffProId, sb: "PENDING", list: "NONE", pos: "Мойщик посуды" },
    { email: `w.banned@${DEMO_DOMAIN}`, name: "Виктор Прогулов", phone: "+79991112266", agencyId: staffProId, sb: "REJECTED", list: "BLACKLIST", pos: "Грузчик" },
  ];

  const workerIds = new Map<string, string>();
  for (const w of workerSpecs) {
    const posId = positions.get(w.pos)!;
    const u = await prisma.user.upsert({
      where: { email: w.email },
      update: { name: w.name, phone: w.phone, role: "WORKER", emailVerifiedAt: new Date() },
      create: {
        email: w.email,
        name: w.name,
        phone: w.phone,
        role: "WORKER",
        emailVerifiedAt: new Date(),
        workerProfile: {
          create: {
            city: "Москва",
            cityKey: "москва",
            hasMedBook: true,
            isLookingForWork: true,
          },
        },
      },
    });
    await prisma.workerSkill.upsert({
      where: { workerId_positionId: { workerId: u.id, positionId: posId } },
      update: {},
      create: { workerId: u.id, positionId: posId },
    });
    await prisma.representation.upsert({
      where: { workerId_agencyId: { workerId: u.id, agencyId: w.agencyId } },
      update: { status: "ACTIVE", activatedAt: new Date() },
      create: { workerId: u.id, agencyId: w.agencyId, status: "ACTIVE", activatedAt: new Date() },
    });
    await prisma.workerOrgClearance.upsert({
      where: { orgId_workerId: { orgId: hotel.id, workerId: u.id } },
      update: { sbStatus: w.sb, listStatus: w.list },
      create: { orgId: hotel.id, workerId: u.id, sbStatus: w.sb, listStatus: w.list },
    });
    workerIds.set(w.name, u.id);
  }

  // 8. Пару смен: одна прошедшая (подтверждённая для табеля и УПД) + одна открытая Экстрастафф на завтра
  const hrUserId = teamUsers.get("HR")!;
  const now = new Date();
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 9, 0, 0);
  const yesterdayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 20, 0, 0);
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0, 0);
  const tomorrowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 19, 0, 0);

  const existingDemoShift = await prisma.shift.findFirst({
    where: { orgId: hotel.id, title: "Повар-универсал · Ресторан Форрест (демо)" },
  });
  if (!existingDemoShift) {
    const pastShift = await prisma.shift.create({
      data: {
        hrId: hrUserId,
        orgId: hotel.id,
        departmentId: deptIds.get("ИЗЛС.Ресторан Форрест")!,
        gradeId: gradeIds.get("Повар:G2 Повар-универсал")!,
        positionId: positions.get("Повар")!,
        title: "Повар-универсал · Ресторан Форрест (демо)",
        description: "Горячий цех, шведская линия и банкетные заготовки.",
        payment: 7480,
        hourlyRate: 680,
        isUrgent: false,
        visibility: "AGENCIES_ONLY",
        address: hotel.address ?? "Москва, пр-кт Мира, 150",
        city: "Москва",
        cityKey: "москва",
        headcount: 2,
        hiredCount: 1,
        status: "CLOSED",
        shiftStart: yesterdayStart,
        shiftEnd: yesterdayEnd,
      },
    });

    await prisma.application.create({
      data: {
        shiftId: pastShift.id,
        workerId: workerIds.get("Иван Смирнов")!,
        agencyId: ancorId,
        quotedHourlyRate: 680,
        initiator: "AGENCY",
        status: "HIRED",
        outcome: "SHOWED",
        outcomeAt: yesterdayEnd,
        checkedInAt: yesterdayStart,
        checkedOutAt: yesterdayEnd,
        actualMinutes: 660, // 11 часов
        supervisorConfirmedAt: yesterdayEnd,
        supervisorRating: 5,
        supervisorNote: "Отличный повар, зовём на банкеты",
        payoutChannel: "AGENCY",
      },
    });

    const urgentShift = await prisma.shift.create({
      data: {
        hrId: hrUserId,
        orgId: hotel.id,
        departmentId: deptIds.get("ИЗЛС.Служба банкетов")!,
        gradeId: gradeIds.get("Официант:G1 Стажёр (до 1 года)")!,
        positionId: positions.get("Официант")!,
        title: "Срочно: официанты на конференцию (Экстрастафф)",
        description: "Кофе-брейки и гала-ужин на 250 гостей. Чёрный низ, белая рубашка.",
        payment: 11000,
        hourlyRate: 1000,
        isUrgent: true,
        visibility: "AGENCIES_ONLY",
        address: hotel.address ?? "Москва, пр-кт Мира, 150",
        city: "Москва",
        cityKey: "москва",
        headcount: 4,
        hiredCount: 0,
        status: "OPEN",
        shiftStart: tomorrowStart,
        shiftEnd: tomorrowEnd,
      },
    });

    await prisma.application.create({
      data: {
        shiftId: urgentShift.id,
        workerId: workerIds.get("Мария Козлова")!,
        agencyId: ancorId,
        quotedHourlyRate: 950,
        initiator: "AGENCY",
        status: "PENDING",
        message: "Готова выйти к 07:45, медкнижка свежая",
        payoutChannel: "AGENCY",
      },
    });
  }

  console.log("VMS demo seed completed for:", hotel.name);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
