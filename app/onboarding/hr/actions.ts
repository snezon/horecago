"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { upsertClientOrgForUser } from "@/lib/domain/orgs";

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

  await prisma.user.update({ where: { id: user.id }, data: { name, phone } });
  await prisma.hRProfile.upsert({
    where: { userId: user.id },
    update: { hotelName, address, city },
    create: { userId: user.id, hotelName, address, city },
  });
  await upsertClientOrgForUser(user.id, hotelName);

  redirect(firstTime ? "/hr" : "/profile");
}
