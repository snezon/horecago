import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck, Send, KeyRound, CheckCircle2, AlertCircle } from "lucide-react";
import { getAdminSession } from "@/lib/admin-auth";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { sendAdminOtpAction, verifyAdminOtpAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams?: { email?: string; sent?: string; error?: string };
}) {
  const existing = await getAdminSession();
  if (existing) redirect("/admin");

  const email = (searchParams?.email ?? "").trim();
  const codeSent = searchParams?.sent === "1" && Boolean(email);
  const error = searchParams?.error;

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <div className="card space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            Админка Horeca.tech
          </div>
          <h1 className="text-2xl font-bold text-[#111111]">Вход по коду в Telegram</h1>
          <p className="text-xs text-black/55 leading-relaxed">
            Отдельная сессия администратора — не связана с аккаунтами отелей и исполнителей. Пароль не нужен: одноразовый 6-значный код придёт в ваш Telegram-бот уведомлений.
          </p>
        </div>

        {error && (
          <div className="rounded-xl bg-[#FFF1F2] border border-[#FECDD3] px-3.5 py-2.5 text-xs text-[#9F1239] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {codeSent && !error && (
          <div className="rounded-xl bg-[#ECFCCB] border border-[#84CC16]/30 px-3.5 py-2.5 text-xs text-[#3F6212] flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Одноразовый код отправлен в Telegram-бот уведомлений для <b>{email}</b> (действует 10 минут).
            </span>
          </div>
        )}

        {!codeSent ? (
          <form action={sendAdminOtpAction} className="space-y-4">
            <div>
              <label className="label">Email администратора</label>
              <input
                name="email"
                type="email"
                required
                autoFocus
                defaultValue={email}
                placeholder="snezon@ya.ru"
                className="input"
              />
            </div>

            <SubmitButton
              pendingLabel="Отправляем код в Telegram…"
              className="btn-primary w-full !py-2.5 inline-flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4" />
              Получить код в Telegram
            </SubmitButton>
          </form>
        ) : (
          <div className="space-y-4">
            <form action={verifyAdminOtpAction} className="space-y-4">
              <input type="hidden" name="email" value={email} />
              <div>
                <label className="label">6-значный код из Telegram</label>
                <input
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoFocus
                  placeholder="000000"
                  className="input text-center text-xl font-mono tracking-[0.35em] font-semibold"
                />
              </div>

              <SubmitButton
                pendingLabel="Проверяем код…"
                className="btn-primary w-full !py-2.5 inline-flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                Войти в админку
              </SubmitButton>
            </form>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-black/[0.06] text-xs">
              <form action={sendAdminOtpAction}>
                <input type="hidden" name="email" value={email} />
                <button type="submit" className="text-[#4F46E5] hover:underline font-medium">
                  Отправить новый код
                </button>
              </form>
              <Link href="/admin/login" className="text-black/50 hover:text-black">
                Другой email
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
