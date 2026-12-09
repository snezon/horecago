"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Mail, ArrowLeft, CheckCircle2, AlertTriangle, KeyRound, Lock } from "lucide-react";
import Link from "next/link";
import { safeRelativePath } from "@/lib/safe-redirect";

const ROLES = ["WORKER", "AGENCY", "CLIENT"] as const;
type Role = (typeof ROLES)[number];

const ROLE_LABELS: Record<Role, string> = {
  WORKER: "Исполнитель",
  AGENCY: "HR-агентство",
  CLIENT: "Отель / ресторан",
};

function normalizeInitialRole(raw: string | null): Role {
  if (raw === "HR") return "CLIENT";
  if (raw && (ROLES as readonly string[]).includes(raw)) return raw as Role;
  return "CLIENT";
}

function safeNextPath(raw: string | null): string | null {
  return safeRelativePath(raw);
}

const ERROR_MESSAGES: Record<string, string> = {
  expired: "Ссылка устарела. Введите почту ещё раз, мы пришлём новую.",
  used: "Ссылка уже использована. Введите почту ещё раз.",
  mail: "Не удалось отправить письмо. Попробуйте войти по паролю.",
  credentials:
    "Неверная почта или пароль. Если вы раньше входили по ссылке из письма и ещё не задавали пароль — перейдите на вкладку «Ссылка на почту».",
  locked: "Слишком много попыток. Попробуйте через 15 минут или войдите по ссылке на почту.",
  role: "Выберите вашу роль.",
};

type Mode = "password" | "magic" | "code" | "reset";

function LoginForm() {
  const params = useSearchParams();
  const nextPath = safeNextPath(params.get("next"));
  const initialMode: Mode = params.get("code") ? "code" : "password";

  const [mode, setMode] = useState<Mode>(initialMode);
  const [role, setRole] = useState<Role>(normalizeInitialRole(params.get("role")));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [joinCode, setJoinCode] = useState((params.get("code") ?? "").toUpperCase());
  const [joinNote, setJoinNote] = useState("");
  const [sent, setSent] = useState<{ url?: string; deliveryId?: string; isReset?: boolean } | null>(null);
  const [bounce, setBounce] = useState<{ reason: string | null; raw: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get("error") ? ERROR_MESSAGES[params.get("error")!] ?? params.get("error") : null,
  );
  const [successNote, setSuccessNote] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccessNote(null);

    const payload =
      mode === "reset"
        ? { email, intent: "reset_password" }
        : mode === "magic"
          ? { email, role, ...(nextPath ? { next: nextPath } : {}) }
          : {
              email,
              password,
              ...(mode === "code" && joinCode.trim()
                ? { joinCode: joinCode.trim(), joinNote: joinNote.trim() || undefined }
                : {}),
            };

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(ERROR_MESSAGES[j.error] ?? j.error ?? "Не удалось войти");
        return;
      }

      const j = await res.json();
      if (j.redirectTo) {
        window.location.href = nextPath ?? safeRelativePath(j.redirectTo) ?? "/";
        return;
      }
      if (j.role) {
        if (j.joinMessage && !nextPath) {
          setSuccessNote(j.joinMessage);
          setTimeout(() => {
            window.location.href =
              j.role === "HR" ? "/hr" : j.role === "AGENCY" ? "/agency/shifts" : "/feed";
          }, 1200);
          return;
        }
        window.location.href =
          nextPath ??
          (j.role === "HR" ? "/hr" : j.role === "AGENCY" ? "/agency/shifts" : "/feed");
        return;
      }
      setSent({ url: j.url, deliveryId: j.deliveryId, isReset: Boolean(j.resetSent) });
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const id = sent?.deliveryId;
    if (!id || bounce) return;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > 3 * 60_000) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await fetch(`/api/auth/delivery/${id}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "BOUNCED") {
          setBounce({ reason: data.reason ?? null, raw: data.raw ?? null });
          clearInterval(timer);
        }
      } catch {
        // ignore transient network error
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [sent?.deliveryId, bounce]);

  if (sent) {
    return (
      <div className="max-w-md mx-auto px-4 py-8 sm:py-12">
        <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 text-center space-y-4">
          {bounce ? (
            <>
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#FFF1F2] text-[#9F1239]">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h1 className="text-xl font-medium text-[#111111]">Письмо не доставлено</h1>
              <p className="text-sm font-light text-black/60">{bounce.reason ?? "Проверьте адрес почты."}</p>
              <button
                type="button"
                onClick={() => {
                  setSent(null);
                  setBounce(null);
                }}
                className="rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium"
              >
                Попробовать другой адрес
              </button>
            </>
          ) : (
            <>
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#ECFCCB] text-[#3F6212]">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h1 className="text-xl font-medium text-[#111111]">
                {sent.isReset ? "Ссылка для сброса пароля отправлена" : "Ссылка для входа отправлена"}
              </h1>
              <p className="text-sm font-light text-black/55">
                {sent.isReset ? (
                  <>
                    Если аккаунт <span className="font-medium text-[#111111]">{email}</span> зарегистрирован,
                    мы отправили на него одноразовую ссылку для сброса пароля.
                  </>
                ) : (
                  <>
                    Проверьте почту <span className="font-medium text-[#111111]">{email}</span>
                  </>
                )}
              </p>
              {sent.url && (
                <div className="rounded-2xl bg-[#F4F4F5] p-3 text-left">
                  <div className="text-[11px] font-medium text-black/45 mb-1">Ссылка (dev-режим)</div>
                  <a href={sent.url} className="text-xs text-[#5250F7] underline break-all">
                    {sent.url}
                  </a>
                </div>
              )}
            </>
          )}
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
            Вход в Horeca<span className="text-[#4F46E5]">.tech</span>
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5">
            Единый аккаунт для всех ваших отелей, агентств и личных смен.
          </p>
        </div>

        {/* Плоские underline-табы без вложенных пилюль */}
        <div className="flex items-center gap-5 border-b border-black/[0.08] overflow-x-auto">
          {(
            [
              { key: "password", label: "Пароль" },
              { key: "code", label: "Код организации" },
              { key: "magic", label: "Ссылка на почту" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setMode(t.key);
                setError(null);
              }}
              className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
                mode === t.key
                  ? "border-[#111111] text-[#111111] font-medium"
                  : "border-transparent text-black/45 hover:text-[#111111]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-4">
          {mode === "code" && (
            <div className="rounded-2xl bg-[#F4F4F5] p-3.5 space-y-3">
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1.5">
                  Код организации *
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#5250F7] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    required
                    placeholder="HOTEL-4821"
                    className="w-full rounded-xl bg-white border border-black/[0.08] pl-9 pr-3 py-2 text-sm font-mono uppercase tracking-wider text-[#111111] focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1">
                  Ваша должность / отдел
                </label>
                <input
                  value={joinNote}
                  onChange={(e) => setJoinNote(e.target.value)}
                  placeholder="Например: Супервайзер F&B"
                  className="w-full rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs text-[#111111] focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25"
                />
              </div>
            </div>
          )}

          {mode === "magic" && (
            <div>
              <label className="block text-xs font-medium text-black/65 mb-1.5">
                Для нового аккаунта — кто вы
              </label>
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
          )}

          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Email *</label>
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

          {mode !== "magic" && mode !== "reset" && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-black/65">Пароль *</label>
                {mode === "password" && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("reset");
                      setError(null);
                      setSuccessNote(null);
                    }}
                    className="text-xs font-medium text-[#4F46E5] hover:underline"
                  >
                    Забыли пароль?
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-black/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="input !pl-10 !text-sm"
                />
              </div>
            </div>
          )}

          {mode === "reset" && (
            <div className="rounded-2xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-black/65 flex items-center justify-between gap-2">
              <span>Отправим на почту одноразовую ссылку для сброса пароля (действует 30 минут).</span>
              <button
                type="button"
                onClick={() => {
                  setMode("password");
                  setError(null);
                }}
                className="shrink-0 font-medium text-[#111111] underline"
              >
                Назад
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
              {error}
            </div>
          )}
          {successNote && (
            <div className="rounded-2xl bg-[#ECFCCB] px-3.5 py-2.5 text-xs text-[#3F6212]">
              {successNote}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white py-3 text-sm font-medium transition-colors disabled:opacity-55"
          >
            {loading
              ? mode === "reset"
                ? "Отправляем…"
                : "Входим…"
              : mode === "reset"
                ? "Отправить ссылку для сброса"
                : mode === "magic"
                  ? "Отправить ссылку для входа"
                  : mode === "code"
                    ? "Войти и присоединиться"
                    : "Войти"}
          </button>
        </form>

        <div className="pt-4 border-t border-black/[0.06] flex items-center justify-between gap-2 text-xs text-black/55">
          <span>
            Нет аккаунта?{" "}
            <Link
              href={nextPath ? `/register?next=${encodeURIComponent(nextPath)}` : "/register"}
              className="font-medium text-[#111111] hover:text-[#5250F7] transition-colors"
            >
              Регистрация
            </Link>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="max-w-md mx-auto py-16 text-center text-sm text-black/40">Загрузка…</div>}>
      <LoginForm />
    </Suspense>
  );
}
