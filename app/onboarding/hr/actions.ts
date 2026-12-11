"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, getCurrentSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { upsertClientOrgForUser } from "@/lib/domain/orgs";
import { getHotelContext } from "@/lib/domain/permissions";
import { cityKeyOf } from "@/lib/domain/city";
import { geocodeAddress } from "@/lib/domain/geo";
import { normalizePhone, parseCoord } from "@/lib/format";

export async function saveHrOnboarding(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");

  const firstTime = !user.hrProfile;
  const hotelCtx = await getHotelContext(user.id);

  const name = String(formData.get("name") ?? "").trim();
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) || null : null;

  await prisma.user.update({ where: { id: user.id }, data: { name, phone } });

  // Если пользователь состоит в активном отеле НЕ как OWNER, не позволяем ему
  // редактировать реквизиты отеля через форму онбординга (H-9).
  if (hotelCtx && hotelCtx.membership.role !== "OWNER") {
    revalidatePath("/profile");
    redirect("/profile?saved=1");
  }

  const hotelName = String(formData.get("hotelName") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  let city = String(formData.get("city") ?? "").trim().slice(0, 80) || null;
  let lat = parseCoord(formData.get("lat"));
  let lng = parseCoord(formData.get("lng"));

  if (address && (lat === null || lng === null || !city)) {
    const geo = await geocodeAddress(address, city);
    if (geo) {
      if (lat === null) lat = geo.lat;
      if (lng === null) lng = geo.lng;
      if (!city && geo.city) city = geo.city;
    }
  }

  const cityKey = cityKeyOf(city);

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
    preferredOrgId: hotelCtx?.org.id ?? null,
  });

  // Обновляем activeOrgId в текущей сессии, чтобы Workspace Switcher сразу показал созданный/активный отель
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
