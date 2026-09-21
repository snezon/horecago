"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Mail, ArrowLeft, CheckCircle2, AlertTriangle } from "lucide-react";
import Link from "next/link";

const ROLES = ["WORKER", "AGENCY", "CLIENT"] as const;
type Role = (typeof ROLES)[number];

const ROLE_LABELS: Record<Role, string> = {
  WORKER: "Ищу работу",
  AGENCY: "Кадровое агентство",
  CLIENT: "Отель или ресторан",
};

const ROLE_TITLES: Record<Role, string> = {
  WORKER: "Вход для соискателя",
  AGENCY: "Вход для кадрового агентства",
  CLIENT: "Вход для работодателя",
};

function normalizeInitialRole(raw: string | null): Role | null {
  if (raw === "HR") return "CLIENT";
  return (ROLES as readonly string[]).includes(raw ?? "") ? (raw as Role) : null;
}

const ERROR_MESSAGES: Record<string, string> = {
  expired: "Ссылка устарела. Введите почту ещё раз, мы пришлём новую.",
  used: "Ссылка уже использована. Введите почту ещё раз.",
  mail: "Не удалось отправить письмо. Попробуйте ещё раз через минуту.",
  credentials: "Неверная почта или пароль.",
  locked:
    "Слишком много попыток. Попробуйте через 15 минут или войдите по ссылке из письма — оставьте поле пароля пустым.",
  role: "Выберите, кто вы — соискатель, агентство или работодатель.",
};

function errorMessage(code: string | null): string | null {
  if (!code) return null;
  return ERROR_MESSAGES[code] ?? null;
}

export default function LoginPage() {
  const params = useSearchParams();
  const [role, setRole] = useState<Role | null>(normalizeInitialRole(params.get("role")));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState<{ url?: string; deliveryId?: string } | null>(null);
  const [bounce, setBounce] = useState<{ reason: string | null; raw: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(errorMessage(params.get("error")));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Роль нужна только новой регистрации по ссылке: у того, кто входит
    // паролем, она уже есть.
    if (!password && !role) {
      setError("Выберите, кто вы");
      return;
    }
    setLoading(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role, password: password || undefined }),
    });
    setLoading(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setError(errorMessage(j.error) ?? j.error ?? "Ошибка");
      return;
    }
    const j = await res.json();
    // Вход по паролю уже завёл сессию — письма не будет, ведём внутрь.
    if (j.role) {
      window.location.href =
        j.role === "HR" ? "/hr" : j.role === "AGENCY" ? "/agency" : "/feed";
      return;
    }
    setSent({ url: j.url, deliveryId: j.deliveryId });
  }

  // Ответ релея «250» означает приём в очередь, а не доставку: настоящий
  // отказ приходит отдельным письмом через секунды. Пока человек смотрит на
  // экран, мы успеваем его поймать и сказать правду вместо «проверьте почту».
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
        // Молчим: сеть могла мигнуть, следующая попытка через три секунды.
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [sent, bounce]);

  if (bounce) {
    return (
      <div className="max-w-md mx-auto">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900 mb-6">
          <ArrowLeft className="w-4 h-4" /> На главную
        </Link>
        <div className="card">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-red-50 text-red-600 mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold mb-2">Письмо не доставлено</h1>
          <p className="text-sm font-medium text-ink-900 mb-3">{email}</p>
          <p className="text-sm text-ink-700 mb-3">
            {bounce.reason ?? "Почтовый сервер получателя отклонил письмо."}
          </p>
          {bounce.raw && (
            <p className="text-xs text-ink-500 mb-4 break-words">
              Ответ их сервера: {bounce.raw}
            </p>
          )}
          <button
            onClick={() => {
              setBounce(null);
              setSent(null);
              setEmail("");
            }}
            className="btn-primary w-full !py-3"
          >
            Ввести другую почту
          </button>
        </div>
      </div>
    );
  }

  if (sent) {
    return (
      <div className="max-w-md mx-auto">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900 mb-6">
          <ArrowLeft className="w-4 h-4" /> На главную
        </Link>
        <div className="card text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 mb-4">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold mb-2">Ссылка отправлена</h1>
          <p className="text-sm text-ink-600 mb-1">Проверьте почту</p>
          <p className="text-sm font-medium text-ink-900 mb-6">{email}</p>
          <p className="text-xs text-ink-500">Ссылка действительна 60 минут.</p>
          {sent.url && (
            <div className="mt-5 p-3 rounded-lg bg-accent-50 border border-accent-200/50 text-left">
              <div className="text-xs font-semibold text-accent-700 mb-1">DEV: магическая ссылка</div>
              <a href={sent.url} className="text-xs text-ink-700 underline break-all">{sent.url}</a>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900 mb-6">
        <ArrowLeft className="w-4 h-4" /> На главную
      </Link>
      <div className="card">
        <h1 className="text-2xl font-semibold mb-2">
          {role ? ROLE_TITLES[role] : "Вход"}
        </h1>
        <p className="text-sm text-ink-600 mb-6">
          Введите email — пришлём ссылку для входа. Если задали пароль, введите
          его и войдёте сразу.
        </p>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="label">Кто вы</label>
            <div className="flex flex-wrap gap-2">
              {ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={role === r ? "chip-active" : "chip-default"}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Email</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-400" />
              <input
                type="email"
                className="input pl-10"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="you@example.com"
                autoFocus
              />
            </div>
          </div>
          <div>
            <label className="label">Пароль</label>
            <input
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Если вы его задали"
              autoComplete="current-password"
            />
            <p className="text-xs text-ink-500 mt-1">
              Оставьте пустым — пришлём ссылку для входа. Пароль задаётся в профиле.
            </p>
          </div>
          {error && <div className="text-sm text-red-600">{error}</div>}
          <p className="text-sm text-ink-500">
            Нет аккаунта?{" "}
            <Link href="/register" className="text-ink-900 underline">
              Зарегистрироваться
            </Link>
          </p>
          <button className="btn-primary w-full !py-3" disabled={loading}>
            {loading ? "Проверяем..." : password ? "Войти" : "Получить ссылку"}
          </button>
        </form>
      </div>
    </div>
  );
}
