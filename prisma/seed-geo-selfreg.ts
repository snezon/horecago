import { PrismaClient } from "@prisma/client";
import { cityKeyOf } from "../lib/domain/city";

const prisma = new PrismaClient();

/** Генерирует валидный 12-значный ИНН физлица РФ с корректными контрольными цифрами. */
function makeValidInn12(prefix10: string): string {
  const digits = prefix10.replace(/\D/g, "").slice(0, 10).padEnd(10, "1");
  const w11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const w12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const c11 = (w11.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;
  const d11 = digits + String(c11);
  const c12 = (w12.reduce((acc, w, i) => acc + w * Number(d11[i]), 0) % 11) % 10;
  return d11 + String(c12);
}

const AGENCY_ADDRESSES = [
  { homeAddress: "г Москва, ул Ярославская, д 10, корп 2", metro: "ВДНХ", homeLat: 55.8172, homeLng: 37.6494 },
  { homeAddress: "г Москва, пр-кт Мира, д 112", metro: "Алексеевская", homeLat: 55.8078, homeLng: 37.6386 },
  { homeAddress: "г Москва, ул Академика Королёва, д 12", metro: "ВДНХ", homeLat: 55.8219, homeLng: 37.6194 },
  { homeAddress: "г Москва, ул Енисейская, д 19", metro: "Бабушкинская", homeLat: 55.8698, homeLng: 37.6641 },
  { homeAddress: "г Москва, ул Русаковская, д 24", metro: "Сокольники", homeLat: 55.7892, homeLng: 37.6798 },
  { homeAddress: "г Москва, ул Касаткина, д 11", metro: "ВДНХ", homeLat: 55.8256, homeLng: 37.6562 },
];

const SELF_REGISTERED_WORKERS = [
  {
    email: "self.ekaterina.vdnh@horecago.demo",
    name: "Екатерина Соколова",
    phone: "+79161204411",
    homeAddress: "г Москва, ул Космонавтов, д 14",
    metro: "ВДНХ",
    homeLat: 55.8204,
    homeLng: 37.6531,
    inn: makeValidInn12("7717458210"),
    birthDate: "1997-04-18",
    medBookNumber: "ЛМК-77294012",
    npdStatus: "ACTIVE",
    jumpContractorId: "JMP-88412",
    positions: ["Официант", "Хостес"],
  },
  {
    email: "self.dmitry.alekseev@horecago.demo",
    name: "Дмитрий Волков",
    phone: "+79263408822",
    homeAddress: "г Москва, ул Маломосковская, д 21",
    metro: "Алексеевская",
    homeLat: 55.8126,
    homeLng: 37.6472,
    inn: makeValidInn12("7717891234"),
    birthDate: "1994-11-03",
    medBookNumber: "ЛМК-77410829",
    npdStatus: "ACTIVE",
    jumpContractorId: "JMP-88419",
    positions: ["Повар (линейный)", "Повар", "Официант"],
  },
  {
    email: "self.alina.ostankino@horecago.demo",
    name: "Алина Морозова",
    phone: "+79035117733",
    homeAddress: "г Москва, ул Академика Королёва, д 8, корп 1",
    metro: "ВДНХ",
    homeLat: 55.8208,
    homeLng: 37.6248,
    inn: makeValidInn12("7716543219"),
    birthDate: "1999-08-25",
    medBookNumber: "ЛМК-77559011",
    npdStatus: "ACTIVE",
    jumpContractorId: null,
    positions: ["Горничная", "Официант"],
  },
  {
    email: "self.timur.rostokino@horecago.demo",
    name: "Тимур Хасанов",
    phone: "+79657891144",
    homeAddress: "г Москва, ул Бажова, д 17",
    metro: "ВДНХ",
    homeLat: 55.8339,
    homeLng: 37.6597,
    inn: makeValidInn12("5029123456"),
    birthDate: "1992-02-11",
    medBookNumber: "ЛМК-50112944",
    npdStatus: "ACTIVE",
    jumpContractorId: "JMP-88455",
    positions: ["Мойщик посуды", "Грузчик / подсобный"],
  },
  {
    email: "self.olga.sokolniki@horecago.demo",
    name: "Ольга Кузнецова",
    phone: "+79159023355",
    homeAddress: "г Москва, ул Гастелло, д 39",
    metro: "Сокольники",
    homeLat: 55.7885,
    homeLng: 37.6902,
    inn: makeValidInn12("7718234567"),
    birthDate: "1995-07-09",
    medBookNumber: "ЛМК-77883120",
    npdStatus: "ACTIVE",
    jumpContractorId: null,
    positions: ["Бармен", "Официант"],
  },
];

async function main() {
  // 1. Обновляем координаты отелей-клиентов и смен без координат (Москва, пр-кт Мира 150)
  const clientOrgs = await prisma.org.findMany({ where: { type: "CLIENT" } });
  for (const org of clientOrgs) {
    if (org.lat === null || org.lng === null) {
      await prisma.org.update({
        where: { id: org.id },
        data: {
          address: org.address || "г Москва, пр-кт Мира, д 150",
          city: org.city || "Москва",
          cityKey: cityKeyOf(org.city || "Москва"),
          lat: 55.8226,
          lng: 37.6467,
        },
      });
    }
  }

  const shiftsWithoutCoords = await prisma.shift.findMany({
    where: { OR: [{ lat: null }, { lng: null }] },
    include: { org: { select: { lat: true, lng: true } } },
  });
  for (const s of shiftsWithoutCoords) {
    await prisma.shift.update({
      where: { id: s.id },
      data: {
        lat: s.org?.lat ?? 55.8226,
        lng: s.org?.lng ?? 37.6467,
      },
    });
  }

  // 2. Проставляем адреса проживания существующим работникам без homeAddress
  const existingProfiles = await prisma.workerProfile.findMany({
    where: { OR: [{ homeAddress: null }, { homeLat: null }] },
    orderBy: { userId: "asc" },
  });
  for (let i = 0; i < existingProfiles.length; i++) {
    const p = existingProfiles[i];
    const sample = AGENCY_ADDRESSES[i % AGENCY_ADDRESSES.length];
    await prisma.workerProfile.update({
      where: { userId: p.userId },
      data: {
        city: p.city || "Москва",
        cityKey: cityKeyOf(p.city || "Москва"),
        homeAddress: p.homeAddress || sample.homeAddress,
        homeLat: p.homeLat ?? sample.homeLat,
        homeLng: p.homeLng ?? sample.homeLng,
        metro: p.metro || sample.metro,
      },
    });
  }

  // 3. Создаём / обновляем 5 самостоятельно зарегистрированных исполнителей рядом с ВДНХ
  const allPositions = await prisma.position.findMany();
  const findPosId = (names: string[]): number[] => {
    const ids: number[] = [];
    for (const target of names) {
      const low = target.toLowerCase();
      const found = allPositions.find(
        (p) => p.name.toLowerCase() === low || p.name.toLowerCase().includes(low.split(" ")[0]),
      );
      if (found && !ids.includes(found.id)) ids.push(found.id);
    }
    return ids;
  };

  for (const w of SELF_REGISTERED_WORKERS) {
    const user = await prisma.user.upsert({
      where: { email: w.email },
      update: { name: w.name, phone: w.phone },
      create: {
        email: w.email,
        name: w.name,
        phone: w.phone,
        role: "WORKER",
        emailVerifiedAt: new Date(),
        consentedAt: new Date(),
        consentVersion: "1.0",
      },
    });

    await prisma.workerProfile.upsert({
      where: { userId: user.id },
      update: {
        city: "Москва",
        cityKey: "москва",
        homeAddress: w.homeAddress,
        homeLat: w.homeLat,
        homeLng: w.homeLng,
        metro: w.metro,
        inn: w.inn,
        birthDate: w.birthDate,
        medBookNumber: w.medBookNumber,
        hasMedBook: true,
        isRussianCitizen: true,
        isLookingForWork: true,
        npdStatus: w.npdStatus,
        jumpContractorId: w.jumpContractorId,
      },
      create: {
        userId: user.id,
        city: "Москва",
        cityKey: "москва",
        homeAddress: w.homeAddress,
        homeLat: w.homeLat,
        homeLng: w.homeLng,
        metro: w.metro,
        inn: w.inn,
        birthDate: w.birthDate,
        medBookNumber: w.medBookNumber,
        hasMedBook: true,
        isRussianCitizen: true,
        isLookingForWork: true,
        npdStatus: w.npdStatus,
        jumpContractorId: w.jumpContractorId,
      },
    });

    const posIds = findPosId(w.positions);
    for (const positionId of posIds) {
      await prisma.workerSkill.upsert({
        where: { workerId_positionId: { workerId: user.id, positionId } },
        update: {},
        create: { workerId: user.id, positionId },
      });
    }
  }

  console.log(
    `Geo seed complete: updated ${shiftsWithoutCoords.length} shifts, ${existingProfiles.length} profiles, ensured ${SELF_REGISTERED_WORKERS.length} self-registered workers.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
