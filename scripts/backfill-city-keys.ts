import { prisma } from "../lib/db";
import { cityKeyOf, cityFromAddress } from "../lib/domain/city";

/**
 * Проставляет ключи городов существующим записям.
 *
 * SQLite не приводит кириллицу к нижнему регистру, поэтому в миграции этого
 * не сделать — ключи считает то же самое правило, что и приложение.
 *
 * У смен, заведённых до того, как город стал полем, берём его из адреса:
 * иначе поиск по городу молча не нашёл бы ни одной старой смены.
 */
async function main() {
  let hr = 0;
  for (const profile of await prisma.hRProfile.findMany()) {
    const city = profile.city ?? cityFromAddress(profile.address);
    const key = cityKeyOf(city);
    if (!key || (profile.cityKey === key && profile.city === city)) continue;
    await prisma.hRProfile.update({
      where: { userId: profile.userId },
      data: { city: profile.city ?? city, cityKey: key },
    });
    hr += 1;
  }

  let shifts = 0;
  for (const shift of await prisma.shift.findMany()) {
    const city = (shift.city?.trim() || "") || cityFromAddress(shift.address);
    const key = cityKeyOf(city);
    if (!key || (shift.cityKey === key && shift.city === city)) continue;
    await prisma.shift.update({
      where: { id: shift.id },
      data: { city: shift.city?.trim() || city, cityKey: key },
    });
    shifts += 1;
  }

  let orgs = 0;
  for (const org of await prisma.org.findMany()) {
    const key = cityKeyOf(org.city);
    if (!key || org.cityKey === key) continue;
    await prisma.org.update({ where: { id: org.id }, data: { cityKey: key } });
    orgs += 1;
  }

  console.log(`Проставлено: заказчиков ${hr}, смен ${shifts}, организаций ${orgs}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
