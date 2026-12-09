"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, getCurrentSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { upsertClientOrgForUser } from "@/lib/domain/orgs";
import { cityKeyOf } from "@/lib/domain/city";
import { geocodeAddress } from "@/lib/domain/geo";
import { normalizePhone, parseCoord } from "@/lib/format";

export async function saveHrOnboarding(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");

  const firstTime = !user.hrProfile;

  const name = String(formData.get("name") ?? "").trim();
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) || null : null;
  const hotelName = String(formData.get("hotelName") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  let city = String(formData.get("city") ?? "").trim().slice(0, 80) || null;
  let lat = parseCoord(formData.get("lat"));
  let lng = parseCoord(formData.get("lng"));

  if (address && (lat === null || lng === null)) {
    const geo = await geocodeAddress(address, city);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
      if (!city && geo.city) city = geo.city;
    }
  }

  const cityKey = cityKeyOf(city);

  await prisma.user.update({ where: { id: user.id }, data: { name, phone } });
  await prisma.hRProfile.upsert({
    where: { userId: user.id },
    update: { hotelName, address, city, cityKey },
    create: { userId: user.id, hotelName, address, city, cityKey },
  });

  const org = await upsertClientOrgForUser(user.id, hotelName, {
    address,
    city,
    lat,
    lng,
  });

  // Обновляем activeOrgId в текущей сессии, чтобы Workspace Switcher сразу показал созданный отель
  const session = await getCurrentSession();
  if (session && !session.activeOrgId) {
    await prisma.session.update({
      where: { id: session.id },
      data: { activeOrgId: org.id },
    });
  }

  // Если пароль уже задан (регистрация через /register) — сразу ведём в кабинет /hr.
  // Если пароля нет (вход по magic-link) — предлагаем задать пароль в /profile?welcome=1.
  revalidatePath("/profile");
  revalidatePath("/hr");
  if (firstTime) {
    redirect(user.passwordHash ? "/hr" : "/profile?welcome=1");
  }
  redirect("/profile?saved=1");
}
