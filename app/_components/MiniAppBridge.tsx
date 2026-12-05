"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

export interface DetectedMiniApp {
  platform: "telegram" | "max";
  initData: string;
  startParam: string | null;
  ready: () => void;
  expand: () => void;
  setColors?: () => void;
  backButton?: {
    show: () => void;
    hide: () => void;
    onClick: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
}

type AnyWebApp = {
  initData?: string;
  initDataUnsafe?: { start_param?: string };
  startParam?: string;
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
};

declare global {
  interface Window {
    Telegram?: { WebApp?: AnyWebApp };
    WebApp?: AnyWebApp;
  }
}

export function detectMiniApp(): DetectedMiniApp | null {
  if (typeof window === "undefined") return null;

  const tg = window.Telegram?.WebApp;
  if (tg && typeof tg.initData === "string" && tg.initData.length > 0) {
    return {
      platform: "telegram",
      initData: tg.initData,
      startParam: tg.initDataUnsafe?.start_param ?? null,
      ready: () => tg.ready?.(),
      expand: () => tg.expand?.(),
      setColors: () => {
        try {
          tg.setHeaderColor?.("#ffffff");
          tg.setBackgroundColor?.("#ffffff");
        } catch {
          // ignore on older clients
        }
      },
      backButton: tg.BackButton,
    };
  }

  const max = window.WebApp;
  if (max && typeof max.initData === "string" && max.initData.length > 0) {
    return {
      platform: "max",
      initData: max.initData,
      startParam: max.initDataUnsafe?.start_param ?? max.startParam ?? null,
      ready: () => max.ready?.(),
      expand: () => max.expand?.(),
      backButton: max.BackButton,
    };
  }

  return null;
}

const ROOT_PATHS = new Set(["/", "/feed", "/hr", "/agency/shifts", "/miniapp"]);

export function MiniAppBridge({ isAuthenticated }: { isAuthenticated: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const authAttemptedRef = useRef(false);

  useEffect(() => {
    const app = detectMiniApp();
    if (!app) return;

    document.documentElement.dataset.miniapp = app.platform;
    app.ready();
    app.expand();
    app.setColors?.();

    // Нативная кнопка «Назад» в Telegram и MAX на вложенных экранах
    const bb = app.backButton;
    const handleBack = () => router.back();
    if (bb) {
      if (ROOT_PATHS.has(pathname)) {
        bb.hide();
      } else {
        bb.show();
        bb.onClick(handleBack);
      }
    }

    // Бесшовная авто-авторизация, если открыли внутреннюю страницу в WebView без cookie
    if (!isAuthenticated && pathname !== "/miniapp" && !authAttemptedRef.current) {
      authAttemptedRef.current = true;
      fetch("/api/auth/miniapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: app.platform,
          initData: app.initData,
          startParam: app.startParam ?? undefined,
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.ok) {
            window.location.href = data.redirectTo || "/feed";
          }
        })
        .catch(() => {});
    }

    return () => {
      if (bb && bb.offClick) {
        bb.offClick(handleBack);
      }
    };
  }, [pathname, router, isAuthenticated]);

  return null;
}
