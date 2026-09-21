import "./globals.css";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import { LogOut, LayoutDashboard, Plus, ListChecks, User, Newspaper, Users, Bell } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { unreadCount } from "@/lib/domain/notifications";
import { ResendVerification } from "@/app/_components/ResendVerification";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "HoReCaGo — быстрый найм в отели",
  description: "Сервис найма линейного персонала в HoReCa за минуты, не недели.",
  // Нужен, чтобы сайт можно было добавить на главный экран iPhone: без этого
  // веб-пуши там не приходят вовсе.
  manifest: "/manifest.json",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const unread = user ? await unreadCount(user.id) : 0;
  return (
    <html lang="ru" className={inter.variable}>
      <body>
        <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-ink-200/70">
          <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
            <Link href="/" className="flex items-center gap-2 font-semibold text-ink-900">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-ink-900 text-accent-400 text-sm font-bold">H</span>
              <span className="text-base">HoReCaGo</span>
            </Link>

            <nav className="flex items-center gap-1 sm:gap-2 text-sm">
              {user?.role === "WORKER" && (
                <>
                  <NavLink href="/feed" icon={<Newspaper className="w-4 h-4" />} label="Лента" />
                  <NavLink href="/applications" icon={<ListChecks className="w-4 h-4" />} label="Отклики" />
                  <NavLink href="/profile" icon={<User className="w-4 h-4" />} label="Профиль" />
                </>
              )}
              {user?.role === "HR" && (
                <>
                  <NavLink href="/hr" icon={<LayoutDashboard className="w-4 h-4" />} label="Дашборд" />
                  <NavLink href="/workers" icon={<Users className="w-4 h-4" />} label="Соискатели" />
                  <NavLink href="/profile" icon={<User className="w-4 h-4" />} label="Профиль" />
                  <Link href="/hr/shifts/new" className="btn-accent !py-2 !px-3">
                    <Plus className="w-4 h-4" />
                    <span className="hidden sm:inline">Смена</span>
                  </Link>
                </>
              )}
              {user && (
                <Link
                  href="/notifications"
                  className="btn-ghost !py-2 !px-2 relative"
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
                <form action="/api/auth/logout" method="post">
                  <button className="btn-ghost !py-2 !px-2" title="Выйти">
                    <LogOut className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <>
                  <Link href="/login?role=HR" className="btn-ghost !py-2 hidden sm:inline-flex">
                    Опубликовать смену
                  </Link>
                  <Link href="/login" className="btn-ghost !py-2 text-sm">Войти</Link>
                  <Link href="/register" className="btn-primary !py-2 text-sm">Регистрация</Link>
                </>
              )}
            </nav>
          </div>
        </header>
        {user && !user.emailVerifiedAt && (
          // Полоса, а не блокировка: работать это не мешает, но про
          // подтверждение человек забывать не должен — от него зависят
          // контакты соискателей.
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
          © {new Date().getFullYear()} HoReCaGo · Найм в индустрии гостеприимства ·{" "}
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
    <Link href={href} className="btn-ghost !py-2 !px-3 hidden sm:inline-flex">
      {icon}
      <span>{label}</span>
    </Link>
  );
}
