import "./globals.css";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Inter } from "next/font/google";
import Link from "next/link";
import Script from "next/script";
import { Bell, LogOut } from "lucide-react";
import { getCurrentSession } from "@/lib/auth";
import { isSyntheticEmail } from "@/lib/format";
import { getHotelContext } from "@/lib/domain/permissions";
import { getUserWorkspaces } from "@/lib/domain/workspace";
import { unreadCount } from "@/lib/domain/notifications";
import { ResendVerification } from "@/app/_components/ResendVerification";
import { SupportWidget } from "@/app/_components/SupportWidget";
import { WorkspaceSwitcher } from "@/app/_components/WorkspaceSwitcher";
import { MiniAppBridge } from "@/app/_components/MiniAppBridge";
import { YandexMetrika } from "@/app/_components/YandexMetrika";
import { PillLink, MobileNavLink } from "@/app/_components/NavLinks";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://horecago.tech"),
  title: {
    default: "Horeca.tech — сменный персонал для отелей и ресторанов (HoReCa)",
    template: "%s — Horeca.tech",
  },
  description:
    "Платформа управления сменным персоналом для отелей и ресторанов: самозанятые НПД, ИП и аккредитованные HR-агентства, чекин, допуски СБ, автовыплаты по СБП с чеками ФНС, УПД Диадок 5.03 и табель 1С.",
  keywords: [
    "сменный персонал для отелей",
    "подработка в отеле и ресторане",
    "самозанятые НПД HoReCa",
    "экстрастафф отель",
    "горничные на смену",
    "официанты на смену",
    "VMS для отелей",
    "УПД 5.03 Диадок",
    "Horeca.tech",
  ],
  alternates: {
    canonical: "https://horecago.tech",
  },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: "https://horecago.tech",
    siteName: "Horeca.tech",
    title: "Horeca.tech — сменный персонал для отелей и ресторанов (HoReCa)",
    description:
      "Официальный найм сменного персонала для отелей и ресторанов и свободная подработка с автовыплатами по СБП и чеками НПД.",
  },
  verification: {
    yandex: "8437016d50feff8c",
  },
  manifest: "/manifest.json",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getCurrentSession();
  const user = session?.user ?? null;
  const [hotelCtx, workspaceData, unreadNotifications] = await Promise.all([
    user?.role === "HR" ? getHotelContext(user.id) : Promise.resolve(null),
    user ? getUserWorkspaces(user.id, user.role, session?.activeOrgId ?? null) : Promise.resolve(null),
    user ? unreadCount(user.id) : Promise.resolve(0),
  ]);

  return (
    <html lang="ru" className={`${inter.variable} ${inter.className}`}>
      <body className={`${inter.className} bg-white text-[#111111]`}>
        <Script
          src="https://telegram.org/js/telegram-web-app.js"
          strategy="afterInteractive"
        />
        <Script
          src="https://st.max.ru/js/max-web-app.js"
          strategy="afterInteractive"
        />
        <MiniAppBridge isAuthenticated={Boolean(user)} />
        <Suspense fallback={null}>
          <YandexMetrika />
        </Suspense>
          <div className="min-h-screen flex flex-col">
            {/* Чистая плавающая шапка-пилюля (на мобильных — сплошной полупрозрачный фон от top-0, чтобы контент не просвечивал) */}
          <header className="sticky top-0 md:top-4 z-30 bg-white/95 md:bg-transparent backdrop-blur-md md:backdrop-blur-none border-b border-black/[0.06] md:border-b-0 pt-2 pb-2 md:py-0 px-2.5 sm:px-6 lg:px-10 md:pointer-events-none">
            <div className="pointer-events-auto max-w-[1320px] w-full mx-auto py-1.5 sm:py-2 px-3 sm:px-4 rounded-full bg-white/95 backdrop-blur-md border border-black/[0.08] shadow-[0_4px_24px_rgba(0,0,0,0.05)] flex items-center justify-between gap-1.5 sm:gap-3 overflow-hidden">
              <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 overflow-hidden">
                <Link
                  href="/"
                  className="miniapp-hide-brand pl-0.5 sm:pl-2 text-[13px] sm:text-[15px] font-semibold tracking-tight text-[#111111] shrink-0 hover:opacity-75 transition-opacity"
                >
                  Horeca<span className="text-[#4F46E5]">.tech</span>
                </Link>

                {user && workspaceData && (
                  <WorkspaceSwitcher
                    workspaces={workspaceData.workspaces}
                    pendingRequests={workspaceData.pendingRequests}
                  />
                )}

                <nav className="hidden md:flex items-center gap-0.5 text-[13px] font-normal text-black/60 overflow-x-auto no-scrollbar">
                  {user?.role === "WORKER" && (
                    <>
                      <PillLink href="/feed">Поиск смен</PillLink>
                      <PillLink href="/my-shifts">Мои смены</PillLink>
                      <PillLink href="/applications">Отклики</PillLink>
                      <PillLink href="/finance">Финансы</PillLink>
                      <PillLink href="/profile">Профиль</PillLink>
                    </>
                  )}

                  {user?.role === "AGENCY" && (
                    <>
                      <PillLink href="/agency/shifts">Смены</PillLink>
                      <PillLink href="/agency/workers">Сотрудники</PillLink>
                      <PillLink href="/agency/finance">Финансы</PillLink>
                      <PillLink href="/agency/settings">Настройки</PillLink>
                      <PillLink href="/profile">Профиль</PillLink>
                    </>
                  )}

                  {user?.role === "HR" && hotelCtx && (
                    <>
                      {(hotelCtx.can("SHIFTS") || hotelCtx.can("AGENCIES")) && (
                        <PillLink href="/hr">Смены</PillLink>
                      )}
                      {hotelCtx.can("CHECKIN") && <PillLink href="/hr/checkin">Чекин</PillLink>}
                      {hotelCtx.can("SECURITY") && <PillLink href="/hr/security">Допуски</PillLink>}
                      {hotelCtx.can("TIMESHEET") && <PillLink href="/hr/timesheet">Сверка</PillLink>}
                      {hotelCtx.can("TIMESHEET") && <PillLink href="/hr/finance">Финансы</PillLink>}
                      {hotelCtx.can("ANALYTICS") && <PillLink href="/hr/analytics">Аналитика</PillLink>}
                      {hotelCtx.can("TEAM") && <PillLink href="/hr/settings">Настройки</PillLink>}
                      <PillLink href="/profile">Профиль</PillLink>
                    </>
                  )}

                  {!user && (
                    <>
                      <PillLink href="/for-hotels">Для отелей</PillLink>
                      <PillLink href="/for-workers">Для исполнителей</PillLink>
                      <PillLink href="/feed">Смены</PillLink>
                      <PillLink href="/#consultation">Консультация</PillLink>
                    </>
                  )}
                </nav>
              </div>

              <div className="shrink-0 flex items-center gap-0.5 sm:gap-1">
                {user ? (
                  <>
                    <Link
                      href="/notifications"
                      aria-label="Уведомления"
                      title="Уведомления"
                      className="relative inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full text-black/55 hover:text-black hover:bg-black/[0.05] transition-colors"
                    >
                      <Bell className="w-4 h-4" />
                      {unreadNotifications > 0 && (
                        <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#4F46E5] text-white text-[10px] font-semibold flex items-center justify-center leading-none">
                          {unreadNotifications > 9 ? "9+" : unreadNotifications}
                        </span>
                      )}
                    </Link>
                    <SupportWidget userName={user.name || user.email || "Пользователь"} />
                    <form action="/api/auth/logout" method="post">
                      <button
                        aria-label="Выйти"
                        title="Выйти"
                        className="inline-flex items-center justify-center w-8 h-8 sm:w-auto sm:h-auto sm:px-3.5 sm:py-1.5 rounded-full text-[13px] font-medium text-black/55 hover:text-black hover:bg-black/[0.05] transition-colors"
                      >
                        <LogOut className="w-4 h-4 sm:hidden" />
                        <span className="hidden sm:inline">Выйти</span>
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <Link
                      href="/login"
                      className="inline-flex items-center px-3.5 sm:px-4 py-1.5 rounded-full text-[13px] font-medium text-black/70 hover:text-black hover:bg-black/[0.05] transition-colors whitespace-nowrap"
                    >
                      Войти
                    </Link>
                    <Link
                      href="/register"
                      className="inline-flex items-center px-4 sm:px-5 py-1.5 rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white text-[13px] font-medium transition-colors whitespace-nowrap"
                    >
                      Регистрация
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Компактная навигация для мобильных и Mini Apps — в одну прокручиваемую строку на непрозрачном фоне шапки */}
            {user && (
              <nav className="pointer-events-auto md:hidden mt-1.5 max-w-[1320px] mx-auto flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1.5 px-0.5 py-0.5 text-[11.5px] font-medium text-black/65">
                {user.role === "WORKER" && (
                  <>
                    <MobileNavLink href="/feed">Поиск смен</MobileNavLink>
                    <MobileNavLink href="/my-shifts">Мои смены</MobileNavLink>
                    <MobileNavLink href="/applications">Отклики</MobileNavLink>
                    <MobileNavLink href="/finance">Финансы</MobileNavLink>
                    <MobileNavLink href="/profile">Профиль</MobileNavLink>
                  </>
                )}
                {user.role === "AGENCY" && (
                  <>
                    <MobileNavLink href="/agency/shifts">Смены</MobileNavLink>
                    <MobileNavLink href="/agency/workers">Сотрудники</MobileNavLink>
                    <MobileNavLink href="/agency/finance">Финансы</MobileNavLink>
                    <MobileNavLink href="/agency/settings">Настройки</MobileNavLink>
                    <MobileNavLink href="/profile">Профиль</MobileNavLink>
                  </>
                )}
                {user.role === "HR" && hotelCtx && (
                  <>
                    {(hotelCtx.can("SHIFTS") || hotelCtx.can("AGENCIES")) && (
                      <MobileNavLink href="/hr">Смены</MobileNavLink>
                    )}
                    {hotelCtx.can("CHECKIN") && <MobileNavLink href="/hr/checkin">Чекин</MobileNavLink>}
                    {hotelCtx.can("SECURITY") && <MobileNavLink href="/hr/security">Допуски</MobileNavLink>}
                    {hotelCtx.can("TIMESHEET") && <MobileNavLink href="/hr/timesheet">Сверка</MobileNavLink>}
                    {hotelCtx.can("TIMESHEET") && <MobileNavLink href="/hr/finance">Финансы</MobileNavLink>}
                    {hotelCtx.can("ANALYTICS") && <MobileNavLink href="/hr/analytics">Аналитика</MobileNavLink>}
                    {hotelCtx.can("TEAM") && <MobileNavLink href="/hr/settings">Настройки</MobileNavLink>}
                    <MobileNavLink href="/profile">Профиль</MobileNavLink>
                  </>
                )}
              </nav>
            )}
          </header>

          {user && !user.emailVerifiedAt && !isSyntheticEmail(user.email) && (
            <div className="max-w-[1160px] mx-auto px-6 lg:px-10 mt-4">
              <div className="rounded-2xl bg-[#F4F4F5] px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="text-black/75">
                  Подтвердите почту <b className="text-black">{user.email}</b> — мы отправили ссылку.
                </span>
                <ResendVerification compact />
              </div>
            </div>
          )}
          {user && !user.emailVerifiedAt && isSyntheticEmail(user.email) && user.role !== "WORKER" && (
            <div className="max-w-[1160px] mx-auto px-6 lg:px-10 mt-4">
              <div className="rounded-2xl bg-[#EEF2FF] px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="text-[#3730A3]">
                  Укажите рабочую почту, чтобы открыть контакты, документы СБ и уведомления.
                </span>
                <Link
                  href="/profile#email-section"
                  className="inline-flex items-center rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Указать почту
                </Link>
              </div>
            </div>
          )}

            <main className="w-full flex-1 pt-6">{children}</main>

            <footer className="w-full mt-auto border-t border-black/[0.07] bg-white">
              <div className="max-w-[1160px] mx-auto px-6 lg:px-10 py-8 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <Link
                    href="/"
                    className="text-sm font-semibold tracking-tight text-[#111111] hover:opacity-75 transition-opacity"
                  >
                    Horeca<span className="text-[#4F46E5]">.tech</span>
                  </Link>
                  <div className="flex items-center gap-5 flex-wrap text-xs text-black/50">
                    <Link href="/for-hotels" className="hover:text-[#111111] transition-colors">
                      Для отелей и ресторанов
                    </Link>
                    <Link href="/for-workers" className="hover:text-[#111111] transition-colors">
                      Для исполнителей
                    </Link>
                    <Link href="/feed" className="hover:text-[#111111] transition-colors">
                      Открытые смены
                    </Link>
                    <a
                      href="mailto:noreply@horecago.tech"
                      className="hover:text-[#111111] transition-colors"
                    >
                      noreply@horecago.tech
                    </a>
                    <Link href="/privacy" className="hover:text-[#111111] transition-colors">
                      Политика конфиденциальности
                    </Link>
                  </div>
                </div>

                <div className="text-[11px] font-light text-black/40 leading-relaxed">
                  © {new Date().getFullYear()} Horeca.tech · ИП Иванова Снежана Игоревна · ИНН
                  310259579703 · ОГРНИП 315313000011285
                </div>
              </div>
            </footer>
          </div>
      </body>
    </html>
  );
}
