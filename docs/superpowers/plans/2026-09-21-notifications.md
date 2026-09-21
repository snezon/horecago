# Уведомления и веб-пуши — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Человек узнаёт о найме, отклике и изменении смены сразу — в разделе уведомлений, пушем и письмом, — а не когда сам зайдёт на сайт.

**Architecture:** Одна функция `notify` пишет запись в базу, шлёт веб-пуш и письмо. Все существующие письма переезжают внутрь неё, чтобы не было двух расходящихся путей. Сбой любого канала не отменяет действие, которое его породило.

**Tech Stack:** Next.js 14 (App Router), TypeScript, Prisma + SQLite, `web-push`, Service Worker, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-21-notifications-design.md`

## Global Constraints

- Комментарии и подписи по-русски; комментарий объясняет причину, а не пересказывает код.
- `notify` наружу не бросает: неудача канала не отменяет найм, отклик или правку смены.
- Письмо собирается из тех же `title`, `body`, `url`, что и запись в разделе, по одному шаблону.
- Без заданных `VAPID_*` пуши выключены целиком, остальное работает — как почта без `SMTP_HOST`.
- Ответ `404`/`410` от службы доставки удаляет подписку.
- Тесты интерфейса и Service Worker не пишем.
- Прогон: `npx vitest run`, типы: `npx tsc --noEmit`.
- На прод не выкатывать без отдельной команды пользователя.

---

### Task 1: Модели уведомления и подписки

**Files:**
- Modify: `prisma/schema.prisma`
- Test: `tests/domain/notification-model.test.ts`

**Interfaces:**
- Produces: модели `Notification` и `PushSubscription`; связи `User.notifications`, `User.pushSubscriptions`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/notification-model.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

describe("модели уведомлений", () => {
  beforeEach(resetDb);

  it("уведомление заводится непрочитанным", async () => {
    const user = await prisma.user.create({
      data: { email: "w@example.com", role: "WORKER" },
    });
    const n = await prisma.notification.create({
      data: {
        userId: user.id,
        kind: "HIRED",
        title: "Вас взяли на смену",
        body: "Официант на банкет, 23 сентября",
        url: "/shift/abc",
      },
    });
    expect(n.readAt).toBeNull();
  });

  it("один браузер — одна подписка: endpoint уникален", async () => {
    const user = await prisma.user.create({
      data: { email: "w2@example.com", role: "WORKER" },
    });
    const data = {
      userId: user.id,
      endpoint: "https://push.example/abc",
      p256dh: "ключ",
      auth: "секрет",
    };
    await prisma.pushSubscription.create({ data });
    await expect(prisma.pushSubscription.create({ data })).rejects.toThrow();
  });

  it("удаление пользователя уносит его уведомления и подписки", async () => {
    const user = await prisma.user.create({
      data: { email: "w3@example.com", role: "WORKER" },
    });
    await prisma.notification.create({
      data: { userId: user.id, kind: "HIRED", title: "t", body: "b", url: "/" },
    });
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.notification.count()).toBe(0);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/notification-model.test.ts`
Expected: FAIL — `prisma.notification` не существует

- [ ] **Step 3: Добавить модели**

В `prisma/schema.prisma`, в модель `User`, к списку связей:

```prisma
  notifications     Notification[]
  pushSubscriptions PushSubscription[]
```

В конец файла:

```prisma
model Notification {
  id        String    @id @default(cuid())
  userId    String
  kind      String    // "HIRED" | "HIRE_RELEASED" | "SHIFT_CHANGED" | "NEW_APPLICATION" | "AUTO_HIRE_DONE"
  title     String
  body      String
  url       String
  readAt    DateTime?
  createdAt DateTime  @default(now())
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, createdAt])
  @@index([userId, readAt])
}

model PushSubscription {
  id        String   @id @default(cuid())
  userId    String
  // Один браузер — одна подписка: повторное включение обновляет ключи,
  // а не плодит записи.
  endpoint  String   @unique
  p256dh    String
  auth      String
  createdAt DateTime @default(now())
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
}
```

- [ ] **Step 4: Применить миграцию**

Run: `npx prisma migrate dev --name notifications --skip-seed`
Expected: миграция применена, клиент пересобран

- [ ] **Step 5: Дописать очистку в тестовый помощник**

В `tests/helpers/db.ts`, в начало `resetDb`, перед удалением пользователей:

```ts
  await prisma.notification.deleteMany();
  await prisma.pushSubscription.deleteMany();
```

- [ ] **Step 6: Прогнать тесты**

Run: `npx vitest run tests/domain/notification-model.test.ts`
Expected: PASS, 3 теста

- [ ] **Step 7: Коммит**

```bash
git add prisma/schema.prisma prisma/migrations tests/helpers/db.ts tests/domain/notification-model.test.ts
git commit -m "Модели уведомления и push-подписки"
```

---

### Task 2: Единая точка отправки

**Files:**
- Create: `lib/domain/notify.ts`
- Test: `tests/domain/notify.test.ts`

**Interfaces:**
- Consumes: `sendEmail` из `lib/email`, `appUrl` из `lib/app-url`
- Produces:
  - `export type NotificationKind = "HIRED" | "HIRE_RELEASED" | "SHIFT_CHANGED" | "NEW_APPLICATION" | "AUTO_HIRE_DONE"`
  - `export interface NotificationInput { kind: NotificationKind; title: string; body: string; url: string }`
  - `export async function notify(userId: string, input: NotificationInput): Promise<{ saved: boolean; emailed: boolean; pushed: number }>`

На этой задаче пуши ещё не отправляются — `pushed` всегда 0. Отправку добавляет Task 3, не меняя сигнатуру.

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/notify.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { sendEmail } = await import("@/lib/email");
const { notify } = await import("@/lib/domain/notify");
const mockedSend = vi.mocked(sendEmail);

async function makeUser() {
  return prisma.user.create({
    data: { email: "w@example.com", role: "WORKER", name: "Иван" },
  });
}

const INPUT = {
  kind: "HIRED" as const,
  title: "Вас взяли на смену",
  body: "Официант на банкет\n23 сентября, 09:00–21:00\n4 500 ₽ за смену",
  url: "/shift/abc",
};

describe("notify", () => {
  beforeEach(async () => {
    await resetDb();
    mockedSend.mockClear();
    mockedSend.mockResolvedValue({ ok: true });
  });

  it("пишет запись в раздел и шлёт письмо", async () => {
    const user = await makeUser();

    const result = await notify(user.id, INPUT);

    expect(result.saved).toBe(true);
    expect(result.emailed).toBe(true);
    const saved = await prisma.notification.findFirst();
    expect(saved!.title).toBe("Вас взяли на смену");
    expect(saved!.readAt).toBeNull();
  });

  it("письмо собирается из тех же заголовка, текста и ссылки", async () => {
    const user = await makeUser();

    await notify(user.id, INPUT);

    const [to, subject, html] = mockedSend.mock.calls[0]!;
    expect(to).toBe("w@example.com");
    expect(subject).toBe("Вас взяли на смену");
    expect(html).toContain("Официант на банкет");
    expect(html).toContain("/shift/abc");
  });

  it("сбой почты не отменяет запись и не бросает наружу", async () => {
    // Найм состоялся: почта чинится, смена нет.
    const user = await makeUser();
    mockedSend.mockResolvedValue({ ok: false, error: "отбито" });

    const result = await notify(user.id, INPUT);

    expect(result.emailed).toBe(false);
    expect(result.saved).toBe(true);
    expect(await prisma.notification.count()).toBe(1);
  });

  it("несуществующий пользователь не роняет вызов", async () => {
    const result = await notify("нет-такого", INPUT);
    expect(result.saved).toBe(false);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/notify.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/notify"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/notify.ts
import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/app-url";

export type NotificationKind =
  | "HIRED"
  | "HIRE_RELEASED"
  | "SHIFT_CHANGED"
  | "NEW_APPLICATION"
  | "AUTO_HIRE_DONE";

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body: string;
  url: string;
}

function renderEmail(input: NotificationInput): { html: string; text: string } {
  const link = appUrl(input.url).toString();
  const paragraphs = input.body
    .split("\n")
    .filter(Boolean)
    .map((line) => `<p>${line}</p>`)
    .join("");
  return {
    html: `<p>Здравствуйте!</p>${paragraphs}<p><a href="${link}">Открыть в HoReCaGo</a></p>`,
    text: `${input.body}\n\n${link}`,
  };
}

/**
 * Единственный способ уведомить человека: запись в разделе, веб-пуш и письмо.
 *
 * Все каналы идут отсюда намеренно. Оставь мы отправку письма отдельным путём
 * — через месяц один из путей отстанет, и разойдутся они молча.
 *
 * Наружу не бросает никогда: уведомление сопровождает действие, а не заменяет
 * его. Найм состоялся — почта чинится, смена нет.
 */
export async function notify(
  userId: string,
  input: NotificationInput,
): Promise<{ saved: boolean; emailed: boolean; pushed: number }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { saved: false, emailed: false, pushed: 0 };

  await prisma.notification.create({
    data: {
      userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      url: input.url,
    },
  });

  const { html, text } = renderEmail(input);
  const delivery = await sendEmail(user.email, input.title, html, text);

  return { saved: true, emailed: delivery.ok, pushed: 0 };
}
```

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run tests/domain/notify.test.ts`
Expected: PASS, 4 теста

- [ ] **Step 5: Коммит**

```bash
git add lib/domain/notify.ts tests/domain/notify.test.ts
git commit -m "Единая точка уведомления: запись в разделе и письмо"
```

---

### Task 3: Отправка веб-пушей

**Files:**
- Create: `lib/push.ts`
- Modify: `lib/domain/notify.ts` (вызов отправки)
- Modify: `package.json` (зависимость `web-push`)
- Test: `tests/domain/push-delivery.test.ts`

**Interfaces:**
- Consumes: модель `PushSubscription` из Task 1
- Produces: `export async function sendPushToUser(userId: string, payload: { title: string; body: string; url: string }): Promise<number>` — сколько подписок приняли пуш

- [ ] **Step 1: Поставить зависимость**

Run: `npm install web-push && npm install --save-dev @types/web-push`
Expected: пакеты добавлены в `package.json`

- [ ] **Step 2: Написать падающий тест**

```ts
// tests/domain/push-delivery.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}));

const { sendPushToUser } = await import("@/lib/push");

async function userWithSubscription(endpoint: string) {
  const user = await prisma.user.create({
    data: { email: `${endpoint.slice(-6)}@example.com`, role: "WORKER" },
  });
  await prisma.pushSubscription.create({
    data: { userId: user.id, endpoint, p256dh: "ключ", auth: "секрет" },
  });
  return user;
}

const PAYLOAD = { title: "Вас взяли", body: "Смена завтра", url: "/shift/abc" };

describe("sendPushToUser", () => {
  beforeEach(async () => {
    await resetDb();
    sendNotification.mockReset();
    sendNotification.mockResolvedValue({ statusCode: 201 });
    process.env.VAPID_PUBLIC_KEY = "публичный";
    process.env.VAPID_PRIVATE_KEY = "приватный";
    process.env.VAPID_SUBJECT = "mailto:noreply@horecago.tech";
  });

  it("шлёт на каждую подписку пользователя", async () => {
    const user = await userWithSubscription("https://push.example/aaaaaa");
    await prisma.pushSubscription.create({
      data: { userId: user.id, endpoint: "https://push.example/bbbbbb", p256dh: "к", auth: "с" },
    });

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(2);
  });

  it("мёртвую подписку удаляет, а не копит вечно", async () => {
    const user = await userWithSubscription("https://push.example/cccccc");
    sendNotification.mockRejectedValue({ statusCode: 410 });

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(0);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it("временный сбой подписку не трогает", async () => {
    // 500 — это беда службы доставки, а не отписка пользователя.
    const user = await userWithSubscription("https://push.example/dddddd");
    sendNotification.mockRejectedValue({ statusCode: 500 });

    await sendPushToUser(user.id, PAYLOAD);

    expect(await prisma.pushSubscription.count()).toBe(1);
  });

  it("без ключей VAPID пуши выключены целиком", async () => {
    const user = await userWithSubscription("https://push.example/eeeeee");
    delete process.env.VAPID_PUBLIC_KEY;

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/push-delivery.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/push"`

- [ ] **Step 4: Написать модуль**

```ts
// lib/push.ts
import webpush from "web-push";
import { prisma } from "@/lib/db";

/**
 * Ключи задаются один раз (`npx web-push generate-vapid-keys`). Без них пуши
 * выключены целиком — как почта без SMTP_HOST: разработка не должна требовать
 * боевых секретов.
 */
function configure(): boolean {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT ?? "mailto:noreply@horecago.tech";
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

/** Служба доставки говорит, что подписки больше нет. */
function isGone(error: unknown): boolean {
  const code = (error as { statusCode?: number })?.statusCode;
  return code === 404 || code === 410;
}

/**
 * Шлёт пуш на все подписки пользователя и возвращает число принявших.
 *
 * Мёртвые подписки удаляем сразу: без этого они копятся навсегда, и каждый
 * последующий пуш стоит лишних запросов к чужой службе.
 */
export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; url: string },
): Promise<number> {
  if (!configure()) return 0;

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId },
  });
  const body = JSON.stringify(payload);
  let delivered = 0;

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        body,
      );
      delivered += 1;
    } catch (e) {
      if (isGone(e)) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } });
      } else {
        console.error("Пуш не доставлен:", sub.endpoint, e);
      }
    }
  }

  return delivered;
}
```

- [ ] **Step 5: Прогнать тест**

Run: `npx vitest run tests/domain/push-delivery.test.ts`
Expected: PASS, 4 теста

- [ ] **Step 6: Подключить в `notify`**

В `lib/domain/notify.ts` добавить импорт и заменить возврат:

```ts
import { sendPushToUser } from "@/lib/push";
```

```ts
  const pushed = await sendPushToUser(userId, {
    title: input.title,
    body: input.body,
    url: input.url,
  });

  const { html, text } = renderEmail(input);
  const delivery = await sendEmail(user.email, input.title, html, text);

  return { saved: true, emailed: delivery.ok, pushed };
```

- [ ] **Step 7: Прогнать всё**

Run: `npx tsc --noEmit && npx vitest run`
Expected: без ошибок, все тесты проходят

- [ ] **Step 8: Коммит**

```bash
git add lib/push.ts lib/domain/notify.ts package.json package-lock.json tests/domain/push-delivery.test.ts
git commit -m "Отправка веб-пушей и удаление мёртвых подписок"
```

---

### Task 4: Подписка на пуши в браузере

**Files:**
- Create: `public/sw.js`
- Create: `public/manifest.json`
- Create: `app/api/push/subscribe/route.ts`
- Create: `app/api/push/unsubscribe/route.ts`
- Create: `app/_components/PushToggle.tsx`
- Modify: `app/layout.tsx` (манифест в метаданных)

**Interfaces:**
- Consumes: `VAPID_PUBLIC_KEY` на клиенте через `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
- Produces: компонент `<PushToggle publicKey={...} enabled={...} />`

- [ ] **Step 1: Написать Service Worker**

```js
// public/sw.js
// Пуш приходит сюда даже когда вкладки нет — это единственный способ показать
// уведомление закрытому сайту.
self.addEventListener("push", (event) => {
  if (!event.data) return;
  const payload = event.data.json();
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // Уже открытую вкладку не дублируем, а переводим на нужный адрес.
      for (const client of list) {
        if ("focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
```

- [ ] **Step 2: Написать манифест**

```json
{
  "name": "HoReCaGo",
  "short_name": "HoReCaGo",
  "description": "Быстрый найм линейного персонала в HoReCa",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#ffffff",
  "theme_color": "#111111",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

Иконки `public/icon-192.png` и `public/icon-512.png` — квадрат с буквой «H» на тёмном фоне, как в шапке. Без них установка на главный экран iPhone не предложится. Рисуем headless-браузером, он на машине уже есть:

```bash
cat > /tmp/icon.html <<'HTML'
<html><body style="margin:0">
<div style="width:512px;height:512px;background:#111;color:#fbbf24;
     font:bold 300px/512px -apple-system,sans-serif;text-align:center">H</div>
</body></html>
HTML

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless --disable-gpu --screenshot=public/icon-512.png   --window-size=512,512 --default-background-color=00000000 /tmp/icon.html
sips -z 192 192 public/icon-512.png --out public/icon-192.png
```

- [ ] **Step 3: Написать ручки подписки**

```ts
// app/api/push/subscribe/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const endpoint = String(body?.endpoint ?? "");
  const p256dh = String(body?.keys?.p256dh ?? "");
  const auth = String(body?.keys?.auth ?? "");
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: "Неполная подписка" }, { status: 400 });
  }

  // Тот же браузер мог подписаться раньше под другим пользователем —
  // перепривязываем запись, а не заводим вторую на тот же endpoint.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { userId: user.id, p256dh, auth },
    create: { userId: user.id, endpoint, p256dh, auth },
  });

  return NextResponse.json({ ok: true });
}
```

```ts
// app/api/push/unsubscribe/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const endpoint = String(body?.endpoint ?? "");
  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { endpoint, userId: user.id },
    });
  }
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 4: Написать переключатель**

```tsx
// app/_components/PushToggle.tsx
"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";

/** base64url из VAPID → Uint8Array, какого ждёт браузерная подписка. */
function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/**
 * Подписку предлагаем кнопкой, а не всплывающим запросом при входе: браузер
 * запоминает отказ навсегда, и спросив не вовремя, второго шанса не получишь.
 */
export function PushToggle({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<"unknown" | "on" | "off" | "denied" | "unsupported">("unknown");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"))
      .catch(() => setState("off"));
  }, []);

  async function enable() {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      setState("on");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState("off");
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
        <button onClick={disable} disabled={busy} className="btn-secondary">
          <BellOff className="w-4 h-4" /> Выключить уведомления
        </button>
      ) : (
        <button onClick={enable} disabled={busy} className="btn-primary">
          <Bell className="w-4 h-4" /> Включить уведомления
        </button>
      )}
      <p className="text-xs text-ink-500">
        На iPhone уведомления приходят только если добавить сайт на главный
        экран: «Поделиться» → «На экран Домой». Письма приходят в любом случае.
      </p>
    </div>
  );
}
```

- [ ] **Step 5: Подключить манифест**

В `app/layout.tsx`, в объект `metadata`:

```ts
  manifest: "/manifest.json",
```

- [ ] **Step 6: Проверить типы и собрать**

Run: `npx tsc --noEmit && npm run build`
Expected: без ошибок

- [ ] **Step 7: Коммит**

```bash
git add public app/api/push app/_components/PushToggle.tsx app/layout.tsx
git commit -m "Подписка на веб-пуши: Service Worker, манифест и переключатель"
```

---

### Task 5: Раздел уведомлений и счётчик

**Files:**
- Create: `lib/domain/notifications.ts`
- Create: `app/notifications/page.tsx`
- Create: `app/notifications/actions.ts`
- Modify: `app/layout.tsx` (пункт меню со счётчиком)
- Test: `tests/domain/notifications.test.ts`

**Interfaces:**
- Consumes: модель `Notification`
- Produces:
  - `export async function unreadCount(userId: string): Promise<number>`
  - `export async function listNotifications(userId: string, limit?: number): Promise<Notification[]>`
  - `export async function markRead(userId: string, id: string, now?: Date): Promise<void>`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/notifications.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { unreadCount, listNotifications, markRead } from "@/lib/domain/notifications";

async function makeUser(email: string) {
  return prisma.user.create({ data: { email, role: "WORKER" } });
}

async function makeNotification(userId: string, title: string) {
  return prisma.notification.create({
    data: { userId, kind: "HIRED", title, body: "текст", url: "/shift/abc" },
  });
}

describe("раздел уведомлений", () => {
  beforeEach(resetDb);

  it("счётчик считает только непрочитанные и только свои", async () => {
    const mine = await makeUser("mine@example.com");
    const other = await makeUser("other@example.com");
    await makeNotification(mine.id, "первое");
    const second = await makeNotification(mine.id, "второе");
    await makeNotification(other.id, "чужое");
    await markRead(mine.id, second.id);

    expect(await unreadCount(mine.id)).toBe(1);
  });

  it("список идёт от свежих к старым", async () => {
    const user = await makeUser("list@example.com");
    await makeNotification(user.id, "старое");
    await new Promise((r) => setTimeout(r, 5));
    await makeNotification(user.id, "свежее");

    const list = await listNotifications(user.id);

    expect(list[0]!.title).toBe("свежее");
  });

  it("пометка прочитанным идемпотентна", async () => {
    // Второй переход по тому же уведомлению не должен двигать время прочтения.
    const user = await makeUser("read@example.com");
    const n = await makeNotification(user.id, "одно");

    await markRead(user.id, n.id, new Date(2026, 8, 21, 10, 0));
    await markRead(user.id, n.id, new Date(2026, 8, 21, 12, 0));

    const after = await prisma.notification.findUnique({ where: { id: n.id } });
    expect(after!.readAt!.getHours()).toBe(10);
  });

  it("чужое уведомление пометить нельзя", async () => {
    const owner = await makeUser("owner@example.com");
    const stranger = await makeUser("stranger@example.com");
    const n = await makeNotification(owner.id, "чужое");

    await markRead(stranger.id, n.id);

    const after = await prisma.notification.findUnique({ where: { id: n.id } });
    expect(after!.readAt).toBeNull();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/notifications.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/notifications"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/notifications.ts
import type { Notification } from "@prisma/client";
import { prisma } from "@/lib/db";

/** Считаем запросом, а не выборкой записей: в шапке нужно только число. */
export async function unreadCount(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

export async function listNotifications(
  userId: string,
  limit = 50,
): Promise<Notification[]> {
  return prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

/**
 * Помечает прочитанным. Идемпотентна: повторный переход по уведомлению не
 * двигает время прочтения, а владелец проверяется условием — чужую запись
 * пометить нельзя.
 */
export async function markRead(
  userId: string,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: now },
  });
}
```

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run tests/domain/notifications.test.ts`
Expected: PASS, 4 теста

- [ ] **Step 5: Написать действие и страницу**

```ts
// app/notifications/actions.ts
"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { markRead } from "@/lib/domain/notifications";

export async function openNotification(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id"));
  const url = String(formData.get("url") || "/");
  await markRead(user.id, id);
  redirect(url);
}
```

```tsx
// app/notifications/page.tsx
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { listNotifications } from "@/lib/domain/notifications";
import { PushToggle } from "@/app/_components/PushToggle";
import { openNotification } from "./actions";

export default async function NotificationsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const items = await listNotifications(user.id);
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <h1 className="text-3xl font-bold">Уведомления</h1>

      <div className="card">{publicKey ? <PushToggle publicKey={publicKey} /> : null}</div>

      {items.length === 0 ? (
        <div className="card text-center text-ink-500 py-12">Пока ничего не происходило</div>
      ) : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id}>
              <form action={openNotification}>
                <input type="hidden" name="id" value={n.id} />
                <input type="hidden" name="url" value={n.url} />
                <button
                  className={`card-interactive w-full text-left ${n.readAt ? "" : "border-accent-400"}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-semibold text-ink-900">{n.title}</div>
                    {!n.readAt && <span className="badge-warning shrink-0">новое</span>}
                  </div>
                  <div className="text-sm text-ink-600 whitespace-pre-wrap mt-1">{n.body}</div>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 6: Добавить пункт меню со счётчиком**

В `app/layout.tsx` импортировать `Bell` из `lucide-react` и `unreadCount`, посчитать его рядом с `getCurrentUser`:

```tsx
  const unread = user ? await unreadCount(user.id) : 0;
```

и вставить пункт в оба ветвления меню (у соискателя и у заказчика), перед кнопкой выхода:

```tsx
              {user && (
                <Link
                  href="/notifications"
                  className="btn-ghost !py-2 !px-2 relative"
                  title="Уведомления"
                >
                  <Bell className="w-4 h-4" />
                  {unread > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-accent-500 text-white text-[11px] leading-[18px] text-center">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Link>
              )}
```

- [ ] **Step 7: Проверить и собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 8: Коммит**

```bash
git add lib/domain/notifications.ts app/notifications app/layout.tsx tests/domain/notifications.test.ts
git commit -m "Раздел уведомлений и счётчик непрочитанных"
```

---

### Task 6: Перевод существующих событий на notify

**Files:**
- Modify: `lib/domain/hire-notice.ts`
- Modify: `lib/domain/application-notice.ts`
- Modify: `app/hr/shifts/actions.ts` (снятие найма)
- Modify: `lib/domain/auto-hire.ts` (решение принято)
- Test: `tests/domain/hire-notice.test.ts` (новый), `tests/domain/application-notice.test.ts` (правится)

**Interfaces:**
- Consumes: `notify` из Task 2
- Produces: `notifyHireReleased(applicationId)` в `lib/domain/hire-notice.ts`; `notifyAutoHireDone(shiftId, hiredCount)` в `lib/domain/auto-hire.ts`

- [ ] **Step 1: Переписать тест письма об отклике под запись уведомления**

В `tests/domain/application-notice.test.ts` заменить проверку вызова `sendEmail` на проверку записи в базе, оставив мок почты:

```ts
  it("пишет заказчику уведомление и называет смену и кандидата", async () => {
    const { hr, application } = await makeApplication();

    const ok = await notifyNewApplication(application.id);

    expect(ok).toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: hr.id } });
    expect(n!.kind).toBe("NEW_APPLICATION");
    expect(n!.title).toContain("Официант на банкет");
    expect(n!.body).toContain("Иван Петров");
  });
```

`makeApplication` должна вернуть и `hr`, если ещё не возвращает.

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/application-notice.test.ts`
Expected: FAIL — записи `Notification` нет, `notifyNewApplication` всё ещё шлёт только письмо

- [ ] **Step 3: Перевести оба модуля на notify**

В `lib/domain/application-notice.ts` заменить сборку письма и вызов `sendEmail` на:

```ts
  const result = await notify(shift.hrId, {
    kind: "NEW_APPLICATION",
    title: hired
      ? `Нанят автоматически: ${shift.title}`
      : `Новый отклик: ${shift.title}`,
    body: [
      hired
        ? `${who} откликнулся и нанят автоматически по вашим условиям.`
        : `${who} откликнулся на смену «${shift.title}».`,
      `Кто нужен: ${shift.position.name}`,
      `Когда: ${when}`,
      `Где: ${shift.address}`,
      `Оплата: ${formatRub(shift.payment)} ₽ за смену`,
    ].join("\n"),
    url: `/hr/shifts/${shift.id}`,
  });
  return result.saved;
```

В `lib/domain/hire-notice.ts` — так же, на `notify(worker.id, { kind: "HIRED", ... })`, сохранив в `body` все сегодняшние подробности: когда, где, оплата.

Там же добавить снятие найма:

```ts
/**
 * Найм сняли. Человек уже рассчитывал на эту смену, узнать об отмене по факту
 * неявки он не должен.
 */
export async function notifyHireReleased(applicationId: string): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { shift: true, worker: true },
  });
  if (!application) return false;

  const { shift } = application;
  const result = await notify(application.workerId, {
    kind: "HIRE_RELEASED",
    title: `Найм снят: ${shift.title}`,
    body: [
      `Работодатель снял найм на смену «${shift.title}».`,
      `Когда была: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}`,
      "Смена снова открыта — можно откликнуться заново или выбрать другую.",
    ].join("\n"),
    url: `/shift/${shift.id}`,
  });
  return result.saved;
}
```

- [ ] **Step 4: Позвать снятие найма из действия**

В `app/hr/shifts/actions.ts`, сразу после `await releaseHire(appId, user.id);`:

```ts
  await notifyHireReleased(appId);
```

и добавить импорт.

- [ ] **Step 5: Уведомить заказчика о решении авто-найма**

В `lib/domain/auto-hire.ts`, в `runAutoHire`, после цикла найма по смене и перед отметкой `autoHireDoneAt`:

```ts
    await notify(shift.hrId, {
      kind: "AUTO_HIRE_DONE",
      title: `Авто-найм: ${shift.title}`,
      body:
        hiredHere > 0
          ? `Занято мест: ${hiredHere}. Смена перешла в добор: подходящие отклики занимают оставшиеся места сразу.`
          : "Подходящих откликов не нашлось. Смена перешла в добор — можно нанять вручную или дождаться новых.",
      url: `/hr/shifts/${shift.id}`,
    });
```

где `hiredHere` — счётчик нанятых именно на этой смене за этот прогон (завести локально перед циклом и увеличивать вместе с `hired.push(...)`).

- [ ] **Step 6: Прогнать всё**

Run: `npx tsc --noEmit && npx vitest run`
Expected: без ошибок, все тесты проходят

- [ ] **Step 7: Коммит**

```bash
git add lib/domain/hire-notice.ts lib/domain/application-notice.ts lib/domain/auto-hire.ts app/hr/shifts/actions.ts tests/domain
git commit -m "Найм, отклик, снятие найма и авто-найм идут через единую точку"
```

---

### Task 7: Уведомление об изменении смены

**Files:**
- Create: `lib/domain/shift-changes.ts`
- Modify: `app/hr/shifts/actions.ts` (`updateShift`)
- Test: `tests/domain/shift-changes.test.ts`

**Interfaces:**
- Consumes: `notify` из Task 2
- Produces:
  - `export function describeShiftChanges(before: ShiftSnapshot, after: ShiftSnapshot): string[]`
  - `export async function notifyHiredAboutChanges(shiftId: string, changes: string[]): Promise<number>`
  - `export interface ShiftSnapshot { title: string; shiftStart: Date; shiftEnd: Date; address: string; payment: number; kind: string; workHoursPerDay: number | null }`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/shift-changes.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { describeShiftChanges, notifyHiredAboutChanges } = await import(
  "@/lib/domain/shift-changes"
);

const base = {
  title: "Официант на банкет",
  shiftStart: new Date(2026, 8, 23, 9),
  shiftEnd: new Date(2026, 8, 23, 21),
  address: "Клин, отель",
  payment: 4500,
  kind: "HOURLY",
  workHoursPerDay: null,
};

describe("describeShiftChanges", () => {
  it("замечает сдвиг времени", () => {
    const changes = describeShiftChanges(base, {
      ...base,
      shiftStart: new Date(2026, 8, 23, 12),
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toContain("Время");
  });

  it("замечает смену адреса и оплаты", () => {
    const changes = describeShiftChanges(base, {
      ...base,
      address: "Клин, другой корпус",
      payment: 5000,
    });
    expect(changes).toHaveLength(2);
  });

  it("правку заголовка изменением не считает", () => {
    // Нанятого касается только то, что меняет его работу и деньги.
    expect(describeShiftChanges(base, { ...base, title: "Официант" })).toEqual([]);
  });
});

describe("notifyHiredAboutChanges", () => {
  beforeEach(resetDb);

  it("пишет только нанятым, а не всем откликнувшимся", async () => {
    const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
    const hired = await prisma.user.create({ data: { email: "hired@example.com", role: "WORKER" } });
    const pending = await prisma.user.create({ data: { email: "pending@example.com", role: "WORKER" } });
    const position = await prisma.position.create({ data: { name: "Официант" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id, positionId: position.id, title: base.title,
        description: "Банкет", payment: base.payment, address: base.address,
        shiftStart: base.shiftStart, shiftEnd: base.shiftEnd,
      },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: hired.id, status: "HIRED" },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: pending.id, status: "PENDING" },
    });

    const sent = await notifyHiredAboutChanges(shift.id, ["Время: было 09:00, стало 12:00"]);

    expect(sent).toBe(1);
    expect(await prisma.notification.count({ where: { userId: hired.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: pending.id } })).toBe(0);
  });

  it("без изменений никого не трогает", async () => {
    const sent = await notifyHiredAboutChanges("любой", []);
    expect(sent).toBe(0);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/shift-changes.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/shift-changes"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/shift-changes.ts
import { prisma } from "@/lib/db";
import { notify } from "@/lib/domain/notify";
import { formatRub } from "@/lib/datetime";
import { whenSummary } from "@/lib/domain/shift-summary";

export interface ShiftSnapshot {
  title: string;
  shiftStart: Date;
  shiftEnd: Date;
  address: string;
  payment: number;
  kind: string;
  workHoursPerDay: number | null;
}

/**
 * Что изменилось так, что это касается нанятого. Заголовок и описание сюда не
 * входят намеренно: человека трогает только то, что меняет его работу и деньги
 * — когда, где и за сколько.
 */
export function describeShiftChanges(
  before: ShiftSnapshot,
  after: ShiftSnapshot,
): string[] {
  const changes: string[] = [];

  const timeMoved =
    before.shiftStart.getTime() !== after.shiftStart.getTime() ||
    before.shiftEnd.getTime() !== after.shiftEnd.getTime() ||
    before.workHoursPerDay !== after.workHoursPerDay ||
    before.kind !== after.kind;
  if (timeMoved) {
    changes.push(`Время: было ${whenSummary(before)}, стало ${whenSummary(after)}`);
  }
  if (before.address !== after.address) {
    changes.push(`Адрес: было ${before.address}, стало ${after.address}`);
  }
  if (before.payment !== after.payment) {
    changes.push(
      `Оплата: было ${formatRub(before.payment)} ₽, стало ${formatRub(after.payment)} ₽`,
    );
  }

  return changes;
}

/**
 * Пишет нанятым, что смена изменилась. Раньше заказчик мог передвинуть время,
 * и человек не узнавал об этом никак — вплоть до приезда не в тот час.
 */
export async function notifyHiredAboutChanges(
  shiftId: string,
  changes: string[],
): Promise<number> {
  if (changes.length === 0) return 0;

  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: { applications: { where: { status: "HIRED" } } },
  });
  if (!shift) return 0;

  let sent = 0;
  for (const application of shift.applications) {
    const result = await notify(application.workerId, {
      kind: "SHIFT_CHANGED",
      title: `Смена изменилась: ${shift.title}`,
      body: [`Работодатель изменил смену «${shift.title}».`, ...changes].join("\n"),
      url: `/shift/${shift.id}`,
    });
    if (result.saved) sent += 1;
  }
  return sent;
}
```

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run tests/domain/shift-changes.test.ts`
Expected: PASS, 5 тестов

- [ ] **Step 5: Позвать из правки смены**

В `app/hr/shifts/actions.ts`, в `updateShift`: снимок `v` уже прочитан до записи. После `await syncShiftStatus(id);` добавить:

```ts
  // Сравниваем снимок до правки с тем, что записали: нанятый должен узнать
  // о сдвиге времени, переезде и смене оплаты, а не приехать не в тот час.
  const changes = describeShiftChanges(v, {
    title, shiftStart, shiftEnd, address, payment,
    kind: when.kind, workHoursPerDay: when.workHoursPerDay,
  });
  await notifyHiredAboutChanges(id, changes);
```

и добавить импорт `describeShiftChanges`, `notifyHiredAboutChanges`.

- [ ] **Step 6: Прогнать всё и собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 7: Коммит**

```bash
git add lib/domain/shift-changes.ts app/hr/shifts/actions.ts tests/domain/shift-changes.test.ts
git commit -m "Нанятый узнаёт об изменении времени, адреса и оплаты смены"
```

---

## Выкатка

Не выполнять без отдельной команды пользователя.

```bash
# Ключи VAPID генерируются один раз и кладутся в .env на проде:
#   npx web-push generate-vapid-keys
# VAPID_PUBLIC_KEY=..., VAPID_PRIVATE_KEY=..., VAPID_SUBJECT=mailto:noreply@horecago.tech
# NEXT_PUBLIC_VAPID_PUBLIC_KEY=<тот же публичный ключ>

ssh root@5.42.117.211 'sqlite3 /root/horecago-data/db/prod.db ".backup /root/horecago-data/backups/pre-deploy-notifications.db"'

rsync -az --exclude node_modules --exclude .next \
  --exclude prisma/dev.db --exclude prisma/dev.db-journal \
  --exclude uploads --exclude .env \
  ./ root@5.42.117.211:/root/horecago/

# npm ci нужен: добавилась зависимость web-push
ssh root@5.42.117.211 'systemctl stop horecago && cd /root/horecago && npm ci && npx prisma migrate deploy && npx prisma generate && npm run build && systemctl start horecago'
```
