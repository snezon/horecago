"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { upsertClientOrgForUser } from "@/lib/domain/orgs";
import { cityKeyOf } from "@/lib/domain/city";

export async function saveHrOnboarding(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");

  // Первое заполнение ведёт в кабинет, правка — обратно в профиль: иначе
  // заказчик, поменявший телефон, каждый раз улетал бы на дашборд.
  const firstTime = !user.hrProfile;

  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const hotelName = String(formData.get("hotelName") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim().slice(0, 80) || null;
  const cityKey = cityKeyOf(city);

  await prisma.user.update({ where: { id: user.id }, data: { name, phone } });
  await prisma.hRProfile.upsert({
    where: { userId: user.id },
    update: { hotelName, address, city, cityKey },
    create: { userId: user.id, hotelName, address, city, cityKey },
  });
  await upsertClientOrgForUser(user.id, hotelName);

  // Первый раз ведём в профиль, а не на дашборд: там человек сразу задаёт
  // пароль и перестаёт зависеть от писем — а корпоративная почта их режет.
  redirect(firstTime ? "/profile?welcome=1" : "/profile");
}
