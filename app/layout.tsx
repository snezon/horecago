import "./globals.css";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import {
  LogOut,
  LayoutDashboard,
  Plus,
  ListChecks,
  User,
  Newspaper,
  Users,
  Bell,
  ShieldCheck,
  ClipboardCheck,
  FileSpreadsheet,
  BarChart3,
  Settings,
  Briefcase,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { unreadCount } from "@/lib/domain/notifications";
import { getHotelContext } from "@/lib/domain/permissions";
import { ResendVerification } from "@/app/_components/ResendVerification";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "HoReCaGo — VMS и быстрый найм персонала в отели",
  description: "Координация HR-агентств, контроль СБ, чекин, табель 1С/Диадок и прямой найм в HoReCa.",
  manifest: "/manifest.json",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const unread = user ? await unreadCount(user.id) : 0;
  const hotelCtx = user?.role === "HR" ? await getHotelContext(user.id) : null;

  return (
    <html lang="ru" className={inter.variable}>
      <body>
        <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-ink-200/70">
          <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-2">
            <Link href="/" className="flex items-center gap-2 font-semibold text-ink-900 shrink-0">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-ink-900 text-accent-400 text-sm font-bold">H</span>
              <span className="text-base">HoReCaGo</span>
            </Link>

            <nav className="flex items-center gap-0.5 sm:gap-1 text-sm overflow-x-auto">
              {user?.role === "WORKER" && (
                <>
                  <NavLink href="/feed" icon={<Newspaper className="w-4 h-4" />} label="Лента" />
                  <NavLink href="/applications" icon={<ListChecks className="w-4 h-4" />} label="Отклики" />
                  <NavLink href="/profile" icon={<User className="w-4 h-4" />} label="Профиль" />
                </>
              )}

              {user?.role === "AGENCY" && (
                <>
                  <NavLink href="/agency/shifts" icon={<Briefcase className="w-4 h-4" />} label="Заявки отелей" />
                  <NavLink href="/agency" icon={<LayoutDashboard className="w-4 h-4" />} label="Кабинет" />
                  <NavLink href="/agency/workers" icon={<Users className="w-4 h-4" />} label="Работники" />
                </>
              )}

              {user?.role === "HR" && hotelCtx && (
                <>
                  {(hotelCtx.can("SHIFTS") || hotelCtx.can("AGENCIES")) && (
                    <NavLink href="/hr" icon={<LayoutDashboard className="w-4 h-4" />} label="Смены" />
                  )}
                  {hotelCtx.can("CHECKIN") && (
                    <NavLink href="/hr/checkin" icon={<ClipboardCheck className="w-4 h-4" />} label="Чекин" />
                  )}
                  {hotelCtx.can("SECURITY") && (
                    <NavLink href="/hr/security" icon={<ShieldCheck className="w-4 h-4" />} label="СБ" />
                  )}
                  {hotelCtx.can("TIMESHEET") && (
                    <NavLink href="/hr/timesheet" icon={<FileSpreadsheet className="w-4 h-4" />} label="Табель" />
                  )}
                  {hotelCtx.can("ANALYTICS") && (
                    <NavLink href="/hr/analytics" icon={<BarChart3 className="w-4 h-4" />} label="Аналитика" />
                  )}
                  {hotelCtx.can("TEAM") && (
                    <NavLink href="/hr/settings" icon={<Settings className="w-4 h-4" />} label="Настройки" />
                  )}
                  {hotelCtx.can("SHIFTS") && (
                    <Link href="/hr/shifts/new" className="btn-accent !py-2 !px-3 shrink-0 ml-1">
                      <Plus className="w-4 h-4" />
                      <span className="hidden md:inline">Смена</span>
                    </Link>
                  )}
                </>
              )}

              {user?.role === "HR" && !hotelCtx && (
                <>
                  <NavLink href="/hr" icon={<LayoutDashboard className="w-4 h-4" />} label="Дашборд" />
                  <NavLink href="/profile" icon={<User className="w-4 h-4" />} label="Профиль" />
                </>
              )}

              {user && (
                <Link
                  href="/notifications"
                  className="btn-ghost !py-2 !px-2 relative shrink-0"
                  title="Уведомления"
                >
                  <Bell className="w-4 h-4" />
                  {unread > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-accent-500 text-white text-[11px] leading-[18px] text-center">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Link>
              )}

              {user ? (
                <form action="/api/auth/logout" method="post" className="shrink-0">
                  <button className="btn-ghost !py-2 !px-2" title="Выйти">
                    <LogOut className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <>
                  <Link href="/login?role=HR" className="btn-ghost !py-2 hidden sm:inline-flex">
                    Для отелей
                  </Link>
                  <Link href="/login" className="btn-ghost !py-2 text-sm">Войти</Link>
                  <Link href="/register" className="btn-primary !py-2 text-sm">Регистрация</Link>
                </>
              )}
            </nav>
          </div>
        </header>

        {user && !user.emailVerifiedAt && (
          <div className="bg-accent-50 border-b border-accent-200/60">
            <div className="max-w-6xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-ink-800">
                Подтвердите почту <b className="text-ink-900">{user.email}</b> — мы
                отправили письмо со ссылкой.
              </span>
              <ResendVerification compact />
            </div>
          </div>
        )}

        <main className="max-w-6xl mx-auto px-4 py-10">{children}</main>
        <footer className="border-t border-ink-200/70 mt-16 py-8 text-center text-xs text-ink-500">
          © {new Date().getFullYear()} HoReCaGo · VMS и найм персонала в отели ·{" "}
          <Link href="/privacy" className="underline hover:text-ink-700">
            Обработка персональных данных
          </Link>
        </footer>
      </body>
    </html>
  );
}

function NavLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link href={href} className="btn-ghost !py-2 !px-2.5 shrink-0 inline-flex items-center gap-1.5">
      {icon}
      <span className="hidden lg:inline">{label}</span>
    </Link>
  );
}
