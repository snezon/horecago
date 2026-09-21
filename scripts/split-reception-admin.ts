import { splitReceptionAdmin } from "../lib/domain/positions";
import { prisma } from "../lib/db";

async function main() {
  const result = await splitReceptionAdmin();
  console.log(
    `Позиция переименована в «${result.renamed}», добавлена «${result.created}»`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
