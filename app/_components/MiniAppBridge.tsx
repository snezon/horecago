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

const ROOT_PATHS = new Set(["/", "/feed", "/my-shifts", "/hr", "/agency/shifts", "/miniapp"]);

export function MiniAppBridge({ isAuthenticated }: { isAuthenticated: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const authAttemptedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Если пользователь явно нажал «Выйти», не авто-входим обратно в бесконечный цикл.
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get("logged_out") === "1") {
      try {
        sessionStorage.setItem("miniapp_logged_out", "1");
      } catch {
        // ignore storage errors
      }
    } else if (isAuthenticated || pathname === "/miniapp") {
      try {
        sessionStorage.removeItem("miniapp_logged_out");
      } catch {
        // ignore storage errors
      }
    }

    let cancelled = false;
    let cleanupBack: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const attach = (attempt: number) => {
      if (cancelled) return;
      const app = detectMiniApp();
      if (!app) {
        if (attempt < 10) {
          timer = setTimeout(() => attach(attempt + 1), 200);
        }
        return;
      }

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
          cleanupBack = () => {
            if (bb.offClick) bb.offClick(handleBack);
          };
        }
      }

      let wasLoggedOut = false;
      try {
        wasLoggedOut = sessionStorage.getItem("miniapp_logged_out") === "1";
      } catch {
        wasLoggedOut = false;
      }

      // Бесшовная авто-авторизация, если открыли внутреннюю страницу в WebView без cookie.
      // Ограничиваем reload через sessionStorage (макс. 1 раз в 60 сек), чтобы блокировка
      // 3rd-party cookies (Safari ITP) не вызывала бесконечный цикл перезагрузок.
      let recentReload = false;
      try {
        const lastTs = Number(sessionStorage.getItem("miniapp_auth_reload_ts") || "0");
        recentReload = Number.isFinite(lastTs) && Date.now() - lastTs < 60_000;
      } catch {
        recentReload = false;
      }

      const isManualAuthPage =
        pathname === "/miniapp" ||
        pathname === "/login" ||
        pathname === "/register" ||
        pathname.startsWith("/join/");

      if (
        !isAuthenticated &&
        !wasLoggedOut &&
        !recentReload &&
        !isManualAuthPage &&
        !authAttemptedRef.current
      ) {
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
              try {
                sessionStorage.setItem("miniapp_auth_reload_ts", String(Date.now()));
              } catch {
                // ignore
              }
              if (data.isNew || pathname === "/" || (typeof data.redirectTo === "string" && data.redirectTo.startsWith("/join/"))) {
                const dest = data.redirectTo || "/feed";
                window.location.href = dest;
              } else {
                window.location.reload();
              }
            }
          })
          .catch(() => {});
      }
    };

    attach(0);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (cleanupBack) cleanupBack();
    };
  }, [pathname, router, isAuthenticated]);

  return null;
}
