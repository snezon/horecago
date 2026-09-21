"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail, ArrowLeft, CheckCircle2 } from "lucide-react";

const ROLES = ["WORKER", "AGENCY", "CLIENT"] as const;
type Role = (typeof ROLES)[number];

const ROLE_LABELS: Record<Role, string> = {
  WORKER: "Ищу работу",
  AGENCY: "Кадровое агентство",
  CLIENT: "Отель или ресторан",
};

const ERRORS: Record<string, string> = {
  short: "Пароль должен быть не короче 8 символов.",
  role: "Выберите, кто вы.",
};

export default function RegisterPage() {
  const [role, setRole] = useState<Role | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!role) {
      setError("Выберите, кто вы");
      return;
    }
    setLoading(true);
    setError(null);

    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, role }),
    });
    setLoading(false);

    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setError(ERRORS[j.error] ?? "Не получилось зарегистрироваться");
      return;
    }

    const j = await res.json();
    // Адрес уже занят: аккаунт не создан, человеку ушла ссылка для входа.
    if (j.sent) {
      setSent(true);
      return;
    }
    window.location.href =
      role === "CLIENT" ? "/onboarding/hr" : role === "AGENCY" ? "/onboarding/agency" : "/onboarding/worker";
  }

  if (sent) {
    return (
      <div className="max-w-md mx-auto">
        <div className="card text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 mb-4">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold mb-2">Мы отправили письмо</h1>
          <p className="text-sm text-ink-600 mb-1">Проверьте почту</p>
          <p className="text-sm font-medium text-ink-900 mb-4">{email}</p>
          <Link href="/login" className="btn-secondary">На страницу входа</Link>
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
        <h1 className="text-2xl font-semibold mb-2">Регистрация</h1>
        <p className="text-sm text-ink-600 mb-6">
          Почта и пароль — и вы внутри. Письмо для подтверждения придёт следом,
          ждать его не нужно.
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
                autoComplete="email"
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
              required
              minLength={8}
              placeholder="Не короче 8 символов"
              autoComplete="new-password"
            />
          </div>

          {error && <div className="text-sm text-red-600">{error}</div>}

          <button className="btn-primary w-full !py-3" disabled={loading}>
            {loading ? "Создаём..." : "Зарегистрироваться"}
          </button>
        </form>

        <p className="text-sm text-ink-500 mt-4">
          Уже есть аккаунт?{" "}
          <Link href="/login" className="text-ink-900 underline">Войти</Link>
        </p>
      </div>
    </div>
  );
}
