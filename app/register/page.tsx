"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { safeRelativePath } from "@/lib/safe-redirect";
import { Mail, ArrowLeft, CheckCircle2, Lock, KeyRound } from "lucide-react";

const ROLES = ["CLIENT", "AGENCY", "WORKER"] as const;
type Role = (typeof ROLES)[number];

const ROLE_LABELS: Record<Role, string> = {
  CLIENT: "Отель / ресторан",
  AGENCY: "HR-агентство",
  WORKER: "Исполнитель",
};

const ERRORS: Record<string, string> = {
  short: "Пароль должен быть не короче 8 символов.",
  role: "Выберите, кто вы.",
};

function safeNextPath(raw: string | null): string | null {
  return safeRelativePath(raw);
}

function RegisterForm() {
  const params = useSearchParams();
  const nextPath = safeNextPath(params.get("next"));
  const initialRoleRaw = params.get("role");
  const initialRole: Role =
    initialRoleRaw && (ROLES as readonly string[]).includes(initialRoleRaw)
      ? (initialRoleRaw as Role)
      : "CLIENT";

  const [role, setRole] = useState<Role>(initialRole);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [joinCode, setJoinCode] = useState((params.get("code") ?? "").toUpperCase());
  const [joinNote, setJoinNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [joinedNotice, setJoinedNotice] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          role,
          ...(joinCode.trim()
            ? { joinCode: joinCode.trim(), joinNote: joinNote.trim() || undefined }
            : {}),
        }),
      });

      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(ERRORS[j.error] ?? j.error ?? "Не получилось зарегистрироваться");
        return;
      }

      const j = await res.json();
      if (j.sent) {
        setSent(true);
        return;
      }
      if (j.joinMessage && !nextPath) {
        setJoinedNotice(j.joinMessage);
        return;
      }
      window.location.href =
        nextPath ??
        (role === "CLIENT"
          ? "/onboarding/hr"
          : role === "AGENCY"
            ? "/onboarding/agency"
            : "/onboarding/worker");
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setLoading(false);
    }
  }

  if (joinedNotice) {
    return (
      <div className="max-w-md mx-auto py-8 sm:py-12 px-4">
        <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#ECFCCB] text-[#3F6212]">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-medium text-[#111111]">Заявка отправлена</h1>
          <p className="text-sm font-light text-black/60 leading-relaxed">{joinedNotice}</p>
          <a
            href="/feed"
            className="inline-flex items-center justify-center w-full rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A]"
          >
            Перейти в личный кабинет
          </a>
        </div>
      </div>
    );
  }

  if (sent) {
    return (
      <div className="max-w-md mx-auto px-4 py-8 sm:py-12">
        <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#ECFCCB] text-[#3F6212]">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-medium text-[#111111]">Мы отправили письмо</h1>
          <p className="text-sm font-light text-black/55">
            Проверьте почту <span className="font-medium text-[#111111]">{email}</span>
          </p>
          <Link
            href="/login"
            className="inline-flex items-center justify-center rounded-full border border-black/15 px-5 py-2.5 text-sm font-medium text-[#111111]"
          >
            На страницу входа
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-6 sm:py-12 space-y-5">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-black/50 hover:text-[#111111] transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> На главную
      </Link>

      <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 space-y-6">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-medium tracking-[-0.02em] text-[#111111]">
            Создать аккаунт
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5">
            Один аккаунт — доступ к вашим отелям, агентствам и сменам с переключением в 1 клик.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Стартовая роль</label>
            <div className="grid grid-cols-3 gap-2">
              {ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`rounded-xl py-2 px-2 text-xs font-medium border transition-colors ${
                    role === r
                      ? "border-[#111111] bg-[#111111] text-white"
                      : "border-black/[0.08] bg-white text-black/65 hover:border-black/25"
                  }`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Email *</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  role === "WORKER"
                    ? "you@example.com"
                    : role === "AGENCY"
                      ? "hr@agency.ru"
                      : "you@hotel.ru"
                }
                autoComplete="email"
                className="input !pl-10 !text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Пароль *</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Не короче 8 символов"
                autoComplete="new-password"
                className="input !pl-10 !text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Код организации (если вас уже ждут в команде)
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#5250F7] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Опционально"
                className="input !pl-10 !text-sm font-mono uppercase placeholder:normal-case placeholder:font-sans placeholder:tracking-normal tracking-wider"
              />
            </div>
            {joinCode.trim().length > 0 && (
              <input
                value={joinNote}
                onChange={(e) => setJoinNote(e.target.value)}
                placeholder="Ваша должность / отдел для руководителя"
                className="input !text-xs mt-2"
              />
            )}
          </div>

          {error && (
            <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white py-3 text-sm font-medium transition-colors disabled:opacity-55"
          >
            {loading ? "Создаём…" : "Зарегистрироваться"}
          </button>
        </form>

        <p className="text-xs text-black/55 pt-4 border-t border-black/[0.06]">
          Уже есть аккаунт?{" "}
          <Link
            href={nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login"}
            className="font-medium text-[#111111] hover:text-[#5250F7]"
          >
            Войти
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="max-w-md mx-auto py-16 text-center text-sm text-black/40">Загрузка…</div>}>
      <RegisterForm />
    </Suspense>
  );
}
