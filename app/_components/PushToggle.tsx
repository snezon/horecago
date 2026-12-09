"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";

/**
 * base64url из VAPID → ArrayBuffer, какого ждёт браузерная подписка.
 */
function urlBase64ToBuffer(base64: string): ArrayBuffer {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) view[i] = raw.charCodeAt(i);
  return buffer;
}

export function PushToggle({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<"unknown" | "on" | "off" | "denied" | "unsupported">("unknown");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !("Notification" in window)
    ) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"))
      .catch(() => setState("off"));
  }, []);

  async function enable() {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setState("unsupported");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission === "denied") {
        setState("denied");
        return;
      }
      if (permission !== "granted") {
        setState("off");
        return;
      }
      await navigator.serviceWorker.register("/sw.js");
      const readyReg = await navigator.serviceWorker.ready;
      const existing = await readyReg.pushManager.getSubscription();
      const sub =
        existing ??
        (await readyReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToBuffer(publicKey),
        }));
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) {
        await sub.unsubscribe().catch(() => {});
        setError("Не удалось подключить уведомления — попробуйте ещё раз.");
        setState("off");
        return;
      }
      setState("on");
    } catch {
      setError("Браузер не смог активировать уведомления. Письма продолжают приходить.");
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setError(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const res = await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        if (!res.ok) {
          setError("Не удалось отключить подписку на сервере — попробуйте ещё раз.");
          return;
        }
        await sub.unsubscribe().catch(() => {});
      }
      setState("off");
    } catch {
      setError("Ошибка сети при отключении уведомлений.");
    } finally {
      setBusy(false);
    }
  }

  if (state === "unsupported") {
    return (
      <p className="text-sm text-ink-500">
        Этот браузер не умеет уведомления. Письма приходят в любом случае.
      </p>
    );
  }
  if (state === "denied") {
    return (
      <p className="text-sm text-ink-500">
        Уведомления запрещены в настройках браузера. Разрешить их можно там же,
        в настройках сайта. Письма приходят в любом случае.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {state === "on" ? (
        <button type="button" onClick={disable} disabled={busy} className="btn-secondary">
          <BellOff className="w-4 h-4" /> Выключить уведомления
        </button>
      ) : (
        <button
          type="button"
          onClick={enable}
          disabled={busy || state === "unknown"}
          className="btn-primary disabled:opacity-55"
        >
          <Bell className="w-4 h-4" /> Включить уведомления
        </button>
      )}
      {error && <p className="text-xs text-[#9F1239]">{error}</p>}
      <p className="text-xs text-ink-500">
        На iPhone уведомления приходят только если добавить сайт на главный
        экран: «Поделиться» → «На экран Домой». Письма приходят в любом случае.
      </p>
    </div>
  );
}
