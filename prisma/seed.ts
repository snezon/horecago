import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export const BASE_POSITIONS = [
  "Горничная",
  "Клинер",
  "Официант",
  "Банкетный официант",
  "Бармен",
  "Бариста",
  "Повар (линейный)",
  "Повар-универсал",
  "Кондитер",
  "Посудомойщик / Стюард",
  "Кухонный работник",
  "Хостес",
  "Ресепшн",
  "Администратор",
  "Швейцар/Посыльный",
  "Грузчик / Разнорабочий",
  "Гардеробщик",
  "Консьерж",
  "Прачечная",
  "Технический персонал",
  "Кассир",
  "Кладовщик",
  "Спа-мастер / Банщик",
  "Аниматор",
  "Водитель / Трансфер",
  "Менеджер смены",
];

async function main() {
  for (const name of BASE_POSITIONS) {
    await prisma.position.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }
  console.log(`Seeded ${BASE_POSITIONS.length} positions`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
