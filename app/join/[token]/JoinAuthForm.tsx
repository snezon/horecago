"use client";

import { useState } from "react";
import { Mail, Lock, User as UserIcon, CheckCircle2, ArrowRight } from "lucide-react";

type Tab = "register" | "login";

export function JoinAuthForm({
  token,
  orgName,
}: {
  token: string;
  orgName: string;
}) {
  const [tab, setTab] = useState<Tab>("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState<{ message: string; url?: string } | null>(null);

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/join-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          mode: tab,
          email,
          password,
          ...(tab === "register" ? { name } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.switchToLogin) {
          setTab("login");
        }
        setError(data.error ?? "Не удалось принять приглашение.");
        return;
      }

      if (data.magicSent) {
        setMagicSent({ message: data.message, url: data.url });
        return;
      }

      window.location.href = data.redirectTo ?? "/hr";
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setLoading(false);
    }
  }

  async function sendMagicLink() {
    if (!email.trim() || !email.includes("@")) {
      setError("Сначала укажите ваш email выше.");
      return;
    }
    setMagicLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/join-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          mode: "magic",
          email,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Не удалось отправить ссылку на почту.");
        return;
      }
      setMagicSent({ message: data.message, url: data.url });
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setMagicLoading(false);
    }
  }

  if (magicSent) {
    return (
      <div className="rounded-2xl bg-[#ECFCCB]/60 border border-[#84CC16]/30 p-5 text-center space-y-3">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#ECFCCB] text-[#3F6212]">
          <CheckCircle2 className="w-5 h-5" />
        </div>
        <div className="text-sm font-medium text-[#111111]">Проверьте почту</div>
        <p className="text-xs font-light text-black/65 leading-relaxed">{magicSent.message}</p>
        {magicSent.url && (
          <a href={magicSent.url} className="block text-xs text-[#5250F7] underline break-all">
            {magicSent.url}
          </a>
        )}
        <button
          type="button"
          onClick={() => setMagicSent(null)}
          className="text-xs font-medium text-black/55 hover:text-[#111111] underline"
        >
          Указать другой email
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-5 border-b border-black/[0.08]">
        <button
          type="button"
          onClick={() => {
            setTab("register");
            setError(null);
          }}
          className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
            tab === "register"
              ? "border-[#111111] text-[#111111] font-medium"
              : "border-transparent text-black/45 hover:text-[#111111]"
          }`}
        >
          Создать пароль и войти
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("login");
            setError(null);
          }}
          className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
            tab === "login"
              ? "border-[#111111] text-[#111111] font-medium"
              : "border-transparent text-black/45 hover:text-[#111111]"
          }`}
        >
          Уже есть аккаунт
        </button>
      </div>

      <p className="text-xs font-light text-black/55 leading-relaxed">
        {tab === "register"
          ? `Укажите вашу почту и придумайте пароль — вы сразу попадёте в кабинет «${orgName}».`
          : `Войдите в существующий аккаунт Horeca.tech — доступ к «${orgName}» подключится автоматически.`}
      </p>

      <form onSubmit={submitForm} className="space-y-3.5">
        {tab === "register" && (
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Ваше имя
            </label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например: Анна Смирнова"
                autoComplete="name"
                className="input !pl-10 !text-sm"
              />
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-black/65 mb-1.5">
            Email *
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@hotel.ru"
              autoComplete="email"
              className="input !pl-10 !text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-black/65 mb-1.5">
            {tab === "register" ? "Придумайте пароль *" : "Ваш пароль *"}
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              required
              minLength={tab === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={tab === "register" ? "Не короче 8 символов" : "••••••••"}
              autoComplete={tab === "register" ? "new-password" : "current-password"}
              className="input !pl-10 !text-sm"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239] leading-relaxed">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#111111] text-white py-3 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55"
        >
          {loading
            ? "Подключаем…"
            : tab === "register"
              ? "Присоединиться к команде"
              : "Войти и присоединиться"}
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>

      <div className="pt-2 border-t border-black/[0.06] text-center">
        <button
          type="button"
          onClick={sendMagicLink}
          disabled={magicLoading}
          className="text-xs font-medium text-black/60 hover:text-[#111111] underline underline-offset-2 transition-colors disabled:opacity-55"
        >
          {magicLoading
            ? "Отправляем ссылку…"
            : "Нет пароля или забыли его? Войти по ссылке на почту"}
        </button>
      </div>
    </div>
  );
}
