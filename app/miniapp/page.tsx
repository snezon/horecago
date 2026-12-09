"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Smartphone, AlertCircle, ArrowRight } from "lucide-react";
import { detectMiniApp } from "@/app/_components/MiniAppBridge";

function MiniAppEntryInner() {
  const params = useSearchParams();
  const startAppQuery = params.get("startapp") || params.get("tgWebAppStartParam") || "";
  const [status, setStatus] = useState<"detecting" | "authenticating" | "browser" | "error">(
    "detecting",
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const [infoText, setInfoText] = useState<string | null>(null);
  const [platformLabel, setPlatformLabel] = useState<string>("мессенджере");

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let navTimer: ReturnType<typeof setTimeout> | undefined;

    const tryAuth = async () => {
      const app = detectMiniApp();
      if (!app) {
        attempts += 1;
        if (attempts < 12 && !cancelled) {
          retryTimer = setTimeout(tryAuth, 180);
          return;
        }
        if (!cancelled) setStatus("browser");
        return;
      }

      if (cancelled) return;
      document.documentElement.dataset.miniapp = app.platform;
      setPlatformLabel(app.platform === "max" ? "MAX" : "Telegram");
      app.ready();
      app.expand();
      app.setColors?.();
      setStatus("authenticating");

      try {
        const res = await fetch("/api/auth/miniapp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: app.platform,
            initData: app.initData,
            startParam: startAppQuery || app.startParam || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          redirectTo?: string;
          joinMessage?: string;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.ok) {
          setErrorText(data.error || "Не удалось подтвердить сессию Mini App");
          setStatus("error");
          return;
        }
        const dest = data.redirectTo || "/feed";
        if (data.joinMessage) {
          setInfoText(data.joinMessage);
          navTimer = setTimeout(() => {
            if (!cancelled) window.location.href = dest;
          }, 1200);
          return;
        }
        window.location.href = dest;
      } catch {
        if (!cancelled) {
          setErrorText("Ошибка соединения с сервером Horeca.tech");
          setStatus("error");
        }
      }
    };

    tryAuth();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (navTimer) clearTimeout(navTimer);
    };
  }, [startAppQuery]);

  return (
    <div className="max-w-md mx-auto py-12 px-2">
      <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 text-center space-y-5">
        <div className="text-lg font-semibold tracking-tight text-[#111111]">
          Horeca<span className="text-[#4F46E5]">.tech</span>
        </div>

        {(status === "detecting" || status === "authenticating") && (
          <div className="space-y-3 py-4">
            <Loader2 className="w-7 h-7 text-[#5250F7] animate-spin mx-auto" />
            <h1 className="text-xl font-medium text-[#111111]">
              {status === "authenticating"
                ? `Входим через ${platformLabel}…`
                : "Подключаем Mini App…"}
            </h1>
            <p className="text-xs font-light text-black/50">
              {infoText || "Проверяем подпись и открываем ваше рабочее пространство."}
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="space-y-4 py-2">
            <div className="w-11 h-11 rounded-full bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-medium text-[#111111]">Не удалось войти автоматически</h1>
            <p className="text-xs font-light text-black/55">{errorText}</p>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium"
              >
                Попробовать снова
              </button>
              <Link
                href="/login"
                className="w-full rounded-full border border-black/15 py-2.5 text-sm font-medium text-[#111111]"
              >
                Войти по почте и паролю
              </Link>
            </div>
          </div>
        )}

        {status === "browser" && (
          <div className="space-y-4 py-2">
            <div className="w-11 h-11 rounded-2xl bg-[#EEF2FF] text-[#4338CA] flex items-center justify-center mx-auto">
              <Smartphone className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-medium text-[#111111]">
              Mini App для Telegram и MAX
            </h1>
            <p className="text-sm font-light text-black/55 leading-relaxed">
              Эта страница открывается автоматически внутри чата Telegram или MAX с бесшовным входом без пароля. В обычном браузере вы можете войти напрямую:
            </p>
            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                href="/login"
                className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#111111] text-white py-3 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
              >
                Войти в Horeca.tech
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center justify-center w-full rounded-full border border-black/15 py-2.5 text-sm font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
              >
                Создать аккаунт
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function MiniAppEntryPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-md mx-auto py-16 text-center text-sm text-black/45">
          Загружаем Horeca.tech…
        </div>
      }
    >
      <MiniAppEntryInner />
    </Suspense>
  );
}
