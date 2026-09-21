# Личный кабинет и вход по паролю — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Человек задаёт пароль и входит им, не завися от писем, и правит все свои данные в одном разделе — независимо от роли.

**Architecture:** Пароль — дополнение к магической ссылке, не замена: ссылка остаётся способом восстановления. Хеширование на встроенном `scrypt`, без новых зависимостей. Проверка пароля и блокировка перебора вынесены в отдельные модули и тестируются без интерфейса.

**Tech Stack:** Next.js 14 (App Router, server actions), TypeScript, Prisma + SQLite, `node:crypto`, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-21-password-and-profile-design.md`

## Global Constraints

- Комментарии и подписи по-русски; комментарий объясняет причину.
- Формат хеша — `scrypt$<соль hex>$<хеш hex>`, соль 16 байт на пароль, сравнение только `timingSafeEqual`.
- Минимальная длина пароля — 8 символов, других требований нет.
- Ошибка входа одна на все случаи: «Неверная почта или пароль».
- Пять неудач подряд запирают вход по паролю на 15 минут; магическая ссылка при этом работает.
- Роль обязательна только для пути со ссылкой; при входе по паролю не спрашивается.
- Почта не редактируется.
- Тесты интерфейса не пишем.
- Прогон: `npx vitest run`, типы: `npx tsc --noEmit`.
- На прод не выкатывать без отдельной команды пользователя.

---

### Task 1: Хеширование пароля

**Files:**
- Create: `lib/password.ts`
- Test: `tests/password.test.ts`

**Interfaces:**
- Produces:
  - `export const MIN_PASSWORD_LENGTH = 8`
  - `export function hashPassword(password: string): Promise<string>`
  - `export function verifyPassword(password: string, stored: string | null): Promise<boolean>`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/password.test.ts
import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password";

describe("хеширование пароля", () => {
  it("правильный пароль проходит проверку", async () => {
    const stored = await hashPassword("верный-пароль");
    expect(await verifyPassword("верный-пароль", stored)).toBe(true);
  });

  it("неправильный не проходит", async () => {
    const stored = await hashPassword("верный-пароль");
    expect(await verifyPassword("другой-пароль", stored)).toBe(false);
  });

  it("два одинаковых пароля дают разные хеши", async () => {
    // Соль на каждый пароль: иначе одинаковые пароли видны по одинаковым хешам.
    const a = await hashPassword("одинаковый");
    const b = await hashPassword("одинаковый");
    expect(a).not.toBe(b);
    expect(await verifyPassword("одинаковый", a)).toBe(true);
    expect(await verifyPassword("одинаковый", b)).toBe(true);
  });

  it("без сохранённого хеша проверка не проходит", async () => {
    expect(await verifyPassword("любой", null)).toBe(false);
  });

  it("испорченный хеш не роняет проверку", async () => {
    expect(await verifyPassword("любой", "мусор")).toBe(false);
    expect(await verifyPassword("любой", "scrypt$нехекс$нехекс")).toBe(false);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/password.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/password"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/password.ts
import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export const MIN_PASSWORD_LENGTH = 8;

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

/**
 * Встроенный scrypt вместо bcrypt: тот тянет нативную сборку, а прод — VPS на
 * 2 ГБ, где каждая пересборка при деплое стоит времени и памяти.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

/**
 * Сравнение только timingSafeEqual: обычное сравнение строк выходит из цикла
 * на первом несовпадении и тем самым выдаёт длину совпавшего префикса.
 */
export async function verifyPassword(
  password: string,
  stored: string | null,
): Promise<boolean> {
  if (!stored) return false;

  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== KEY_LENGTH) return false;

  const salt = Buffer.from(saltHex, "hex");
  if (salt.length !== SALT_BYTES) return false;

  const actual = await scryptAsync(password, salt, KEY_LENGTH);
  return timingSafeEqual(actual, expected);
}
```

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run tests/password.test.ts`
Expected: PASS, 5 тестов

- [ ] **Step 5: Коммит**

```bash
git add lib/password.ts tests/password.test.ts
git commit -m "Хеширование пароля на встроенном scrypt"
```

---

### Task 2: Поля пароля и блокировки

**Files:**
- Modify: `prisma/schema.prisma` (модель `User`)
- Test: `tests/domain/password-fields.test.ts`

**Interfaces:**
- Produces: `User.passwordHash`, `User.failedLogins`, `User.lockedUntil`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/password-fields.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

describe("поля пароля", () => {
  beforeEach(resetDb);

  it("новый пользователь без пароля и без блокировки", async () => {
    // Существующие входят по ссылке, как и раньше: пароль — дополнение.
    const user = await prisma.user.create({
      data: { email: "w@example.com", role: "WORKER" },
    });
    expect(user.passwordHash).toBeNull();
    expect(user.failedLogins).toBe(0);
    expect(user.lockedUntil).toBeNull();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/password-fields.test.ts`
Expected: FAIL — поля `passwordHash` нет

- [ ] **Step 3: Добавить поля**

В `prisma/schema.prisma`, в модель `User`, после `consentVersion`:

```prisma
  // Пароль — дополнение к магической ссылке, а не замена: ссылка остаётся
  // способом восстановления, поэтому отдельного сброса не нужно.
  passwordHash   String?
  // Счётчик перебора живёт здесь же: считать его надо на адрес, а адрес и
  // есть пользователь.
  failedLogins   Int       @default(0)
  lockedUntil    DateTime?
```

- [ ] **Step 4: Применить миграцию**

Run: `npx prisma migrate dev --name password --skip-seed`
Expected: миграция применена, клиент пересобран

- [ ] **Step 5: Прогнать тест**

Run: `npx vitest run tests/domain/password-fields.test.ts`
Expected: PASS, 1 тест

- [ ] **Step 6: Коммит**

```bash
git add prisma/schema.prisma prisma/migrations tests/domain/password-fields.test.ts
git commit -m "Поля пароля и счётчика неудачных попыток"
```

---

### Task 3: Вход по паролю с защитой от перебора

**Files:**
- Create: `lib/domain/password-auth.ts`
- Test: `tests/domain/password-auth.test.ts`

**Interfaces:**
- Consumes: `hashPassword`, `verifyPassword` из Task 1
- Produces:
  - `export const MAX_FAILED_LOGINS = 5`
  - `export const LOCK_MINUTES = 15`
  - `export type LoginResult = { ok: true; userId: string } | { ok: false; reason: "BAD_CREDENTIALS" | "LOCKED" }`
  - `export function attemptPasswordLogin(email: string, password: string, now?: Date): Promise<LoginResult>`
  - `export function setPassword(userId: string, password: string, currentPassword: string | null): Promise<"OK" | "TOO_SHORT" | "WRONG_CURRENT" | "NOT_FOUND">`
  - `export function removePassword(userId: string, currentPassword: string): Promise<"OK" | "WRONG_CURRENT" | "NOT_FOUND">`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/password-auth.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import {
  attemptPasswordLogin,
  setPassword,
  removePassword,
  MAX_FAILED_LOGINS,
} from "@/lib/domain/password-auth";

const NOW = new Date(2026, 8, 21, 12, 0);

async function userWithPassword(email: string, password: string) {
  const user = await prisma.user.create({ data: { email, role: "WORKER" } });
  await setPassword(user.id, password, null);
  return user;
}

describe("attemptPasswordLogin", () => {
  beforeEach(resetDb);

  it("верный пароль пускает", async () => {
    const user = await userWithPassword("w@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("w@example.com", "хорошийпароль", NOW);
    expect(result).toEqual({ ok: true, userId: user.id });
  });

  it("почта сравнивается без учёта регистра и пробелов", async () => {
    await userWithPassword("w2@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("  W2@Example.com ", "хорошийпароль", NOW);
    expect(result.ok).toBe(true);
  });

  it("неверный пароль не пускает", async () => {
    await userWithPassword("w3@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("w3@example.com", "другой", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("у кого пароля нет — не пускает ни с чем", async () => {
    await prisma.user.create({ data: { email: "nopass@example.com", role: "WORKER" } });
    const result = await attemptPasswordLogin("nopass@example.com", "", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("несуществующий адрес отвечает тем же, что и неверный пароль", async () => {
    // Разные ответы показывали бы, какие адреса заведены.
    const result = await attemptPasswordLogin("нет@example.com", "любой", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("пять неудач запирают вход даже с верным паролем", async () => {
    await userWithPassword("brute@example.com", "хорошийпароль");
    for (let i = 0; i < MAX_FAILED_LOGINS; i += 1) {
      await attemptPasswordLogin("brute@example.com", "мимо", NOW);
    }

    const result = await attemptPasswordLogin("brute@example.com", "хорошийпароль", NOW);

    expect(result).toEqual({ ok: false, reason: "LOCKED" });
  });

  it("после истечения блокировки снова пускает", async () => {
    await userWithPassword("unlock@example.com", "хорошийпароль");
    for (let i = 0; i < MAX_FAILED_LOGINS; i += 1) {
      await attemptPasswordLogin("unlock@example.com", "мимо", NOW);
    }

    const later = new Date(NOW.getTime() + 16 * 60_000);
    const result = await attemptPasswordLogin("unlock@example.com", "хорошийпароль", later);

    expect(result.ok).toBe(true);
  });

  it("успешный вход обнуляет счётчик", async () => {
    const user = await userWithPassword("reset@example.com", "хорошийпароль");
    await attemptPasswordLogin("reset@example.com", "мимо", NOW);
    await attemptPasswordLogin("reset@example.com", "хорошийпароль", NOW);

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.failedLogins).toBe(0);
    expect(after!.lockedUntil).toBeNull();
  });
});

describe("setPassword", () => {
  beforeEach(resetDb);

  it("короткий пароль не принимается", async () => {
    const user = await prisma.user.create({ data: { email: "s@example.com", role: "WORKER" } });
    expect(await setPassword(user.id, "короткий", null)).toBe("OK");
    expect(await setPassword(user.id, "семьбук", "короткий")).toBe("TOO_SHORT");
  });

  it("смена требует верный текущий пароль", async () => {
    // Сессия может быть чужой: на общем компьютере в подсобке её не закрывают.
    const user = await userWithPassword("c@example.com", "старыйпароль");
    expect(await setPassword(user.id, "новыйпароль", "не тот")).toBe("WRONG_CURRENT");
    expect(await setPassword(user.id, "новыйпароль", "старыйпароль")).toBe("OK");
    expect((await attemptPasswordLogin("c@example.com", "новыйпароль", NOW)).ok).toBe(true);
  });
});

describe("removePassword", () => {
  beforeEach(resetDb);

  it("снимает пароль, вход остаётся по ссылке", async () => {
    const user = await userWithPassword("r@example.com", "хорошийпароль");

    expect(await removePassword(user.id, "хорошийпароль")).toBe("OK");

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.passwordHash).toBeNull();
  });

  it("без верного текущего пароля не снимает", async () => {
    const user = await userWithPassword("r2@example.com", "хорошийпароль");
    expect(await removePassword(user.id, "мимо")).toBe("WRONG_CURRENT");
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/password-auth.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/password-auth"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/password-auth.ts
import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

export type LoginResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "BAD_CREDENTIALS" | "LOCKED" };

function normalize(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Вход по паролю.
 *
 * Несуществующий адрес, адрес без пароля и неверный пароль отвечают одинаково:
 * разные ответы показывали бы, какие адреса заведены и у каких есть пароль.
 *
 * Блокировка касается только пароля. Магическая ссылка продолжает работать
 * всегда — иначе любой, знающий чужой адрес, лишал бы его доступа пятью
 * попытками.
 */
export async function attemptPasswordLogin(
  email: string,
  password: string,
  now: Date = new Date(),
): Promise<LoginResult> {
  const user = await prisma.user.findUnique({ where: { email: normalize(email) } });
  if (!user || !user.passwordHash) return { ok: false, reason: "BAD_CREDENTIALS" };

  if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
    return { ok: false, reason: "LOCKED" };
  }

  if (await verifyPassword(password, user.passwordHash)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
    return { ok: true, userId: user.id };
  }

  const failed = user.failedLogins + 1;
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLogins: failed,
      lockedUntil:
        failed >= MAX_FAILED_LOGINS
          ? new Date(now.getTime() + LOCK_MINUTES * 60_000)
          : null,
    },
  });
  return { ok: false, reason: "BAD_CREDENTIALS" };
}

/**
 * Задать или сменить пароль. Текущий спрашиваем обязательно, когда он уже
 * есть: сессия может быть чужой.
 */
export async function setPassword(
  userId: string,
  password: string,
  currentPassword: string | null,
): Promise<"OK" | "TOO_SHORT" | "WRONG_CURRENT" | "NOT_FOUND"> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return "NOT_FOUND";

  if (user.passwordHash) {
    const ok = await verifyPassword(currentPassword ?? "", user.passwordHash);
    if (!ok) return "WRONG_CURRENT";
  }

  if (password.length < MIN_PASSWORD_LENGTH) return "TOO_SHORT";

  await prisma.user.update({
    where: { id: userId },
    data: {
      passwordHash: await hashPassword(password),
      failedLogins: 0,
      lockedUntil: null,
    },
  });
  return "OK";
}

/** Снять пароль. Вход остаётся по магической ссылке. */
export async function removePassword(
  userId: string,
  currentPassword: string,
): Promise<"OK" | "WRONG_CURRENT" | "NOT_FOUND"> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return "NOT_FOUND";
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    return "WRONG_CURRENT";
  }

  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: null, failedLogins: 0, lockedUntil: null },
  });
  return "OK";
}
```

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run tests/domain/password-auth.test.ts`
Expected: PASS, 12 тестов

- [ ] **Step 5: Коммит**

```bash
git add lib/domain/password-auth.ts tests/domain/password-auth.test.ts
git commit -m "Вход по паролю и защита от перебора"
```

---

### Task 4: Пароль на экране входа

**Files:**
- Modify: `app/api/auth/login/route.ts`
- Modify: `app/login/page.tsx`
- Test: `tests/api-login.test.ts`

**Interfaces:**
- Consumes: `attemptPasswordLogin` из Task 3, `createSession` из `lib/auth`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/api-login.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb } from "./helpers/db";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (name: string, value: string) => cookieStore.set(name, value),
    delete: (name: string) => cookieStore.delete(name),
  }),
}));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { POST } = await import("@/app/api/auth/login/route");
const { setPassword } = await import("@/lib/domain/password-auth");

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("ручка входа", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("без пароля и без роли отказывает", async () => {
    // Пустая роль раньше молча делала человека работником.
    expect((await post({ email: "a@example.com" })).status).toBe(400);
  });

  it("без пароля с ролью шлёт ссылку", async () => {
    const res = await post({ email: "a@example.com", role: "WORKER" });
    expect(res.status).toBe(200);
    expect(await prisma.magicLink.count()).toBe(1);
  });

  it("верный пароль пускает сразу и роль не спрашивает", async () => {
    const user = await prisma.user.create({
      data: { email: "p@example.com", role: "HR" },
    });
    await setPassword(user.id, "хорошийпароль", null);

    const res = await post({ email: "p@example.com", password: "хорошийпароль" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, role: "HR" });
    expect(await prisma.magicLink.count()).toBe(0);
    expect(await prisma.session.count()).toBe(1);
  });

  it("неверный пароль не пускает и письма не шлёт", async () => {
    const user = await prisma.user.create({
      data: { email: "p2@example.com", role: "WORKER" },
    });
    await setPassword(user.id, "хорошийпароль", null);

    const res = await post({ email: "p2@example.com", password: "мимо" });

    expect(res.status).toBe(401);
    expect(await prisma.magicLink.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/api-login.test.ts`
Expected: FAIL — ручка пароль не знает, третий тест не проходит

- [ ] **Step 3: Переписать ручку**

```ts
// app/api/auth/login/route.ts
import { NextRequest, NextResponse } from "next/server";
import { createMagicLink, createSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { attemptPasswordLogin } from "@/lib/domain/password-auth";

export async function POST(req: NextRequest) {
  const { email, role, password } = await req.json();
  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  }

  // Пароль задан — входим им, роль при этом не нужна: у существующего
  // аккаунта она уже есть, и спрашивать её значит дать лишний способ ошибиться.
  if (typeof password === "string" && password.length > 0) {
    const result = await attemptPasswordLogin(email, password);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason === "LOCKED" ? "locked" : "credentials" },
        { status: 401 },
      );
    }
    await createSession(result.userId);
    const user = await prisma.user.findUnique({ where: { id: result.userId } });
    return NextResponse.json({ ok: true, role: user?.role ?? "WORKER" });
  }

  const raw = String(role ?? "");
  const validRole =
    raw === "HR" ? "CLIENT" :
    raw === "AGENCY" || raw === "CLIENT" || raw === "WORKER" ? raw :
    undefined;
  // Без внятной роли ссылка раньше уходила пустой, а её получатель молча
  // становился работником — так заказчик и оказывался в кабинете соискателя.
  if (!validRole) {
    return NextResponse.json({ error: "role" }, { status: 400 });
  }

  const { url, delivery } = await createMagicLink(email, validRole);
  if (!delivery.ok) {
    return NextResponse.json({ error: "mail" }, { status: 502 });
  }
  // In dev (no SMTP): return URL so it shows in UI; in prod hide it.
  return NextResponse.json({ ok: true, url: process.env.SMTP_HOST ? undefined : url });
}
```

- [ ] **Step 4: Добавить поле на экран входа**

В `app/login/page.tsx`:

- в `ERROR_MESSAGES` добавить:

```ts
  credentials: "Неверная почта или пароль.",
  locked: "Слишком много попыток. Попробуйте через 15 минут или войдите по ссылке из письма.",
```

- завести состояние `const [password, setPassword] = useState("")` и слать его в теле запроса;
- роль требовать только когда пароль пуст:

```ts
    if (!password && !role) {
      setError("Выберите, кто вы");
      return;
    }
```

- после успешного ответа с `ok` и `role` вместо экрана «Ссылка отправлена» уходить внутрь:

```ts
    if (j.role) {
      window.location.href = j.role === "HR" ? "/hr" : j.role === "AGENCY" ? "/agency" : "/feed";
      return;
    }
```

- добавить поле под почтой:

```tsx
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
              Пусто — пришлём ссылку для входа. Пароль можно задать в профиле.
            </p>
          </div>
```

- [ ] **Step 5: Прогнать тесты**

Run: `npx vitest run tests/api-login.test.ts tests/auth-verify-redirect.test.ts`
Expected: PASS

- [ ] **Step 6: Проверить типы и собрать**

Run: `npx tsc --noEmit && npm run build`
Expected: без ошибок

- [ ] **Step 7: Коммит**

```bash
git add app/api/auth/login/route.ts app/login/page.tsx tests/api-login.test.ts
git commit -m "Вход по паролю на экране входа"
```

---

### Task 5: Блок пароля в профиле

**Files:**
- Create: `app/_components/PasswordSection.tsx`
- Create: `app/profile/password-actions.ts`
- Modify: `app/profile/page.tsx`

**Interfaces:**
- Consumes: `setPassword`, `removePassword` из Task 3
- Produces: серверные действия `savePassword(formData)` и `dropPassword(formData)`

- [ ] **Step 1: Написать действия**

```ts
// app/profile/password-actions.ts
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { setPassword, removePassword } from "@/lib/domain/password-auth";

export async function savePassword(formData: FormData) {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");

  const result = await setPassword(user.id, next, current || null);
  if (result !== "OK") redirect(`/profile?password=${result.toLowerCase()}`);

  revalidatePath("/profile");
  redirect("/profile?password=ok");
}

export async function dropPassword(formData: FormData) {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");

  const result = await removePassword(user.id, current);
  if (result !== "OK") redirect(`/profile?password=${result.toLowerCase()}`);

  revalidatePath("/profile");
  redirect("/profile?password=removed");
}
```

- [ ] **Step 2: Написать блок**

```tsx
// app/_components/PasswordSection.tsx
import { savePassword, dropPassword } from "@/app/profile/password-actions";

const MESSAGES: Record<string, { text: string; bad?: boolean }> = {
  ok: { text: "Пароль сохранён" },
  removed: { text: "Пароль удалён — вход по ссылке из письма" },
  too_short: { text: "Пароль должен быть не короче 8 символов", bad: true },
  wrong_current: { text: "Текущий пароль неверный", bad: true },
  not_found: { text: "Не удалось сохранить пароль", bad: true },
};

/**
 * Пароль — дополнение к ссылке: он нужен тем, у кого корпоративная почта
 * режет письма со ссылками. Ссылка продолжает работать всегда.
 */
export function PasswordSection({
  hasPassword,
  status,
}: {
  hasPassword: boolean;
  status?: string;
}) {
  const message = status ? MESSAGES[status] : undefined;

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="section-title">Пароль</h2>
        <p className="text-sm text-ink-500 mt-1">
          {hasPassword
            ? "Вы входите по паролю. Ссылка из письма тоже работает."
            : "Задайте пароль, чтобы входить без письма. Ссылка продолжит работать."}
        </p>
      </div>

      {message && (
        <p className={`text-sm ${message.bad ? "text-red-600" : "text-emerald-600"}`}>
          {message.text}
        </p>
      )}

      <form action={savePassword} className="space-y-3">
        {hasPassword && (
          <div>
            <label className="label">Текущий пароль</label>
            <input type="password" name="current" className="input" required autoComplete="current-password" />
          </div>
        )}
        <div>
          <label className="label">{hasPassword ? "Новый пароль" : "Придумайте пароль"}</label>
          <input
            type="password"
            name="next"
            className="input"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="Не короче 8 символов"
          />
        </div>
        <button className="btn-primary">{hasPassword ? "Сменить пароль" : "Задать пароль"}</button>
      </form>

      {hasPassword && (
        <form action={dropPassword} className="flex flex-wrap items-end gap-3 pt-3 border-t border-ink-200/70">
          <div className="flex-1 min-w-[200px]">
            <label className="label">Удалить пароль</label>
            <input type="password" name="current" className="input" required placeholder="Текущий пароль" autoComplete="current-password" />
          </div>
          <button className="btn-secondary">Удалить</button>
        </form>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Подключить в профиль**

В `app/profile/page.tsx` принять `searchParams` и вставить блок после основной формы:

```tsx
      <PasswordSection hasPassword={Boolean(user.passwordHash)} status={searchParams.password} />
```

- [ ] **Step 4: Проверить и собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 5: Коммит**

```bash
git add app/_components/PasswordSection.tsx app/profile/password-actions.ts app/profile/page.tsx
git commit -m "Блок пароля в профиле"
```

---

### Task 6: Профиль заказчика

**Files:**
- Modify: `app/profile/page.tsx` (ветвление по роли)
- Modify: `app/onboarding/hr/actions.ts` (возврат в профиль при правке)
- Modify: `app/layout.tsx` (пункт «Профиль» у заказчика)

**Interfaces:**
- Consumes: `saveHrOnboarding` из `app/onboarding/hr/actions`

- [ ] **Step 1: Развести профиль по ролям**

В `app/profile/page.tsx` заменить безусловный редирект соискателя на ветвление: заказчику показываем его поля, соискателю — нынешние.

```tsx
  if (user.role === "HR") {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <h1 className="text-3xl font-bold">Профиль</h1>

        <form action={saveHrOnboarding} className="card space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Ваше имя</label>
              <input name="name" className="input" defaultValue={user.name ?? ""} required />
            </div>
            <div>
              <label className="label">Телефон</label>
              <input name="phone" className="input" defaultValue={user.phone ?? ""} required placeholder="+7..." />
            </div>
          </div>
          <div>
            <label className="label">Название отеля или ресторана</label>
            <input name="hotelName" className="input" defaultValue={user.hrProfile?.hotelName ?? ""} required />
          </div>
          <div>
            <label className="label">Адрес</label>
            <input name="address" className="input" defaultValue={user.hrProfile?.address ?? ""} required />
          </div>
          <button className="btn-primary">Сохранить</button>
        </form>

        <EmailNote email={user.email} />
        <PasswordSection hasPassword={Boolean(user.passwordHash)} status={searchParams.password} />
      </div>
    );
  }
```

- [ ] **Step 2: Написать заметку о почте**

Внизу `app/profile/page.tsx`:

```tsx
/** Почта — ключ входа, менять её нужно с подтверждением на оба адреса. */
function EmailNote({ email }: { email: string }) {
  return (
    <div className="card">
      <div className="label">Почта</div>
      <div className="text-ink-900">{email}</div>
      <p className="text-xs text-ink-500 mt-1">
        Почта — ключ входа, поэтому меняется не отсюда. Если нужен другой
        адрес, напишите нам.
      </p>
    </div>
  );
}
```

Тот же блок добавить и в профиль соискателя.

- [ ] **Step 3: Вернуть заказчика в профиль после сохранения**

В `app/onboarding/hr/actions.ts` редирект после сохранения сделать зависящим от того, первое ли это заполнение. `requireUser` уже возвращает пользователя с `hrProfile`, поэтому снимок берём до записи:

```ts
  // Первое заполнение ведёт в кабинет, правка — обратно в профиль: иначе
  // заказчик, поменявший телефон, каждый раз улетал бы на дашборд.
  const firstTime = !user.hrProfile;
```

и в конце функции заменить `redirect("/hr")` на:

```ts
  redirect(firstTime ? "/hr" : "/profile");
```

- [ ] **Step 4: Добавить пункт меню заказчику**

В `app/layout.tsx`, в ветку `user?.role === "HR"`, перед кнопкой «Смена»:

```tsx
                  <NavLink href="/profile" icon={<User className="w-4 h-4" />} label="Профиль" />
```

- [ ] **Step 5: Проверить и собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 6: Коммит**

```bash
git add app/profile/page.tsx app/onboarding/hr/actions.ts app/layout.tsx
git commit -m "Профиль заказчика и пункт меню"
```

---

## Выкатка

Не выполнять без отдельной команды пользователя.

```bash
ssh root@5.42.117.211 'sqlite3 /root/horecago-data/db/prod.db ".backup /root/horecago-data/backups/pre-deploy-password.db"'

rsync -az --exclude node_modules --exclude .next \
  --exclude prisma/dev.db --exclude prisma/dev.db-journal \
  --exclude uploads --exclude .env \
  ./ root@5.42.117.211:/root/horecago/

ssh root@5.42.117.211 'systemctl stop horecago && cd /root/horecago && npx prisma migrate deploy && npx prisma generate && npm run build && systemctl start horecago'
```
