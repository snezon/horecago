# Форма смены: тип, время и что включено — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Заказчик заводит смену двух типов — почасовую и сутки с размещением, — отдельно указывая даты и время, а соискатель видит реальные рабочие часы, ставку в час и что оплачивает работодатель.

**Architecture:** `shiftStart` и `shiftEnd` остаются единственным хранилищем времени — на них держатся лента, занятость и авто-найм. Тип смены меняет только то, как эти два момента собираются из полей формы и как показываются. Сборка вынесена в чистый модуль без DOM и без базы, поэтому проверяется обычными тестами.

**Tech Stack:** Next.js 14 (App Router, server actions), TypeScript, Prisma + SQLite, Tailwind, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-21-shift-form-design.md`

## Global Constraints

- Комментарии и подписи в интерфейсе — по-русски. Комментарий объясняет причину, а не пересказывает код.
- `shiftStart` и `shiftEnd` не меняют смысла: это абсолютные моменты начала и конца смены.
- Оплата (`payment`) у почасовой — за смену целиком, у суточной — за сутки.
- Рабочие часы в сутки принимаются от 1 до 24 включительно.
- Ставка в час не показывается, если рабочих часов нет или они равны нулю.
- Тесты интерфейса не пишем — в репозитории их нет.
- Прогон тестов: `npx vitest run`. Проверка типов: `npx tsc --noEmit`.
- На прод ничего не выкатывать без отдельной команды пользователя.

---

### Task 1: Сборка времени смены

**Files:**
- Create: `lib/domain/shift-time.ts`
- Test: `tests/domain/shift-time.test.ts`

**Interfaces:**
- Consumes: ничего
- Produces:
  - `export type ShiftKind = "HOURLY" | "DAILY"`
  - `export function buildHourlyRange(date: string, startTime: string, endTime: string): { shiftStart: Date; shiftEnd: Date; crossesMidnight: boolean }`
  - `export function buildDailyRange(startDate: string, endDate: string, checkInTime: string): { shiftStart: Date; shiftEnd: Date }`
  - `export function workHours(kind: ShiftKind, shiftStart: Date, shiftEnd: Date, workHoursPerDay: number | null): number | null`
  - `export function hourlyRate(payment: number, hours: number | null): number | null`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/shift-time.test.ts
import { describe, it, expect } from "vitest";
import {
  buildHourlyRange,
  buildDailyRange,
  workHours,
  hourlyRate,
} from "@/lib/domain/shift-time";

describe("buildHourlyRange", () => {
  it("собирает смену внутри одних суток", () => {
    const r = buildHourlyRange("2026-09-23", "09:00", "21:00");
    expect(r.crossesMidnight).toBe(false);
    expect(r.shiftStart.getDate()).toBe(23);
    expect(r.shiftEnd.getDate()).toBe(23);
    expect(r.shiftEnd.getHours()).toBe(21);
  });

  it("окончание раньше начала переносит конец на следующие сутки", () => {
    const r = buildHourlyRange("2026-09-23", "22:00", "08:00");
    expect(r.crossesMidnight).toBe(true);
    expect(r.shiftEnd.getDate()).toBe(24);
    expect(r.shiftEnd.getHours()).toBe(8);
  });

  it("совпадение времён — это полные сутки, а не нулевая смена", () => {
    const r = buildHourlyRange("2026-09-23", "09:00", "09:00");
    expect(r.crossesMidnight).toBe(true);
    expect(r.shiftEnd.getTime() - r.shiftStart.getTime()).toBe(24 * 3600_000);
  });
});

describe("buildDailyRange", () => {
  it("конец последних суток берёт то же время, что и заезд", () => {
    const r = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(r.shiftStart.getDate()).toBe(23);
    expect(r.shiftStart.getHours()).toBe(14);
    expect(r.shiftEnd.getDate()).toBe(25);
    expect(r.shiftEnd.getHours()).toBe(14);
  });
});

describe("workHours", () => {
  it("у почасовой считает из времени", () => {
    const { shiftStart, shiftEnd } = buildHourlyRange("2026-09-23", "09:00", "21:00");
    expect(workHours("HOURLY", shiftStart, shiftEnd, null)).toBe(12);
  });

  it("у суточной берёт указанное заказчиком значение", () => {
    const { shiftStart, shiftEnd } = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(workHours("DAILY", shiftStart, shiftEnd, 12)).toBe(12);
  });

  it("у суточной без указанных часов честно молчит", () => {
    const { shiftStart, shiftEnd } = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(workHours("DAILY", shiftStart, shiftEnd, null)).toBeNull();
  });
});

describe("hourlyRate", () => {
  it("делит оплату на часы и округляет до рубля", () => {
    expect(hourlyRate(4500, 12)).toBe(375);
  });

  it("без часов и при нуле не показывает ничего вместо бесконечности", () => {
    expect(hourlyRate(4500, null)).toBeNull();
    expect(hourlyRate(4500, 0)).toBeNull();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/shift-time.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/shift-time"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/shift-time.ts
export type ShiftKind = "HOURLY" | "DAILY";

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/** "2026-09-23" + "09:00" → местная дата. Часовой пояс не подмешиваем. */
function at(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min, 0, 0);
}

/**
 * Почасовая смена из одной даты и двух времён.
 *
 * Окончание не позже начала означает переход через полночь — включая ровное
 * совпадение, которое читается как полные сутки. Молчаливый перенос и породил
 * смену на 36 часов, которую никто не заметил, поэтому признак возвращаем
 * наружу: форма обязана сказать об этом словами.
 */
export function buildHourlyRange(
  date: string,
  startTime: string,
  endTime: string,
): { shiftStart: Date; shiftEnd: Date; crossesMidnight: boolean } {
  const shiftStart = at(date, startTime);
  let shiftEnd = at(date, endTime);
  const crossesMidnight = shiftEnd.getTime() <= shiftStart.getTime();
  if (crossesMidnight) shiftEnd = new Date(shiftEnd.getTime() + DAY_MS);
  return { shiftStart, shiftEnd, crossesMidnight };
}

/** Суточная смена: заезд в указанное время, выезд в него же в последний день. */
export function buildDailyRange(
  startDate: string,
  endDate: string,
  checkInTime: string,
): { shiftStart: Date; shiftEnd: Date } {
  return {
    shiftStart: at(startDate, checkInTime),
    shiftEnd: at(endDate, checkInTime),
  };
}

/**
 * Сколько человек реально работает. У почасовой это длина смены, у суточной —
 * отдельное число: на объекте он круглые сутки, а работает часть из них, и
 * одно из другого не выводится.
 */
export function workHours(
  kind: ShiftKind,
  shiftStart: Date,
  shiftEnd: Date,
  workHoursPerDay: number | null,
): number | null {
  if (kind === "DAILY") return workHoursPerDay ?? null;
  return (shiftEnd.getTime() - shiftStart.getTime()) / HOUR_MS;
}

/** Ставка в час. Без часов показывать нечего — это честнее бесконечности. */
export function hourlyRate(payment: number, hours: number | null): number | null {
  if (!hours || hours <= 0) return null;
  return Math.round(payment / hours);
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/shift-time.test.ts`
Expected: PASS, 9 тестов

- [ ] **Step 5: Коммит**

```bash
git add lib/domain/shift-time.ts tests/domain/shift-time.test.ts
git commit -m "Сборка времени смены: почасовая, суточная, рабочие часы и ставка в час"
```

---

### Task 2: Поля типа смены и включённого в базе

**Files:**
- Modify: `prisma/schema.prisma` (модель `Shift`)
- Create: `prisma/migrations/20260921100000_shift_kind_and_perks/migration.sql`
- Test: `tests/domain/shift-defaults.test.ts`

**Interfaces:**
- Consumes: `ShiftKind` из Task 1
- Produces: поля `Shift.kind`, `Shift.workHoursPerDay`, `Shift.paysTravel`, `Shift.providesMeal`, `Shift.providesLodging`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/shift-defaults.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

async function makeShift(data: Record<string, unknown> = {}) {
  const hr = await prisma.user.create({
    data: { email: "hotel@example.com", role: "HR" },
  });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  return prisma.shift.create({
    data: {
      hrId: hr.id,
      positionId: position.id,
      title: "Официант на банкет",
      description: "Банкет",
      payment: 4500,
      address: "Клин, отель",
      shiftStart: new Date(2026, 8, 23, 9),
      shiftEnd: new Date(2026, 8, 23, 21),
      ...data,
    },
  });
}

describe("новые поля смены", () => {
  beforeEach(resetDb);

  it("смена без указанного типа остаётся почасовой без надбавок", async () => {
    // Существующие смены не должны поменять поведение от самой миграции.
    const shift = await makeShift();
    expect(shift.kind).toBe("HOURLY");
    expect(shift.workHoursPerDay).toBeNull();
    expect(shift.paysTravel).toBe(false);
    expect(shift.providesMeal).toBe(false);
    expect(shift.providesLodging).toBe(false);
  });

  it("суточная смена хранит рабочие часы и проживание", async () => {
    const shift = await makeShift({
      kind: "DAILY",
      workHoursPerDay: 12,
      providesLodging: true,
      paysTravel: true,
      providesMeal: true,
    });
    expect(shift.kind).toBe("DAILY");
    expect(shift.workHoursPerDay).toBe(12);
    expect(shift.providesLodging).toBe(true);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/shift-defaults.test.ts`
Expected: FAIL — `Unknown argument 'kind'`

- [ ] **Step 3: Добавить поля в схему**

В `prisma/schema.prisma`, в модель `Shift`, сразу после строки `hiredCount   Int      @default(0)`:

```prisma
  // Тип смены. HOURLY — человек приходит и уходит; DAILY — живёт на объекте.
  // Вахта сюда не входит: это период, а не смена.
  kind            String   @default("HOURLY") // "HOURLY" | "DAILY"
  // Реальные рабочие часы в сутки. У почасовой пусто — там длина смены и есть
  // рабочее время; у суточной одно из другого не выводится.
  workHoursPerDay Int?
  paysTravel      Boolean  @default(false)
  providesMeal    Boolean  @default(false)
  providesLodging Boolean  @default(false)
```

- [ ] **Step 4: Написать миграцию**

```sql
-- prisma/migrations/20260921100000_shift_kind_and_perks/migration.sql
ALTER TABLE "Shift" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'HOURLY';
ALTER TABLE "Shift" ADD COLUMN "workHoursPerDay" INTEGER;
ALTER TABLE "Shift" ADD COLUMN "paysTravel" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shift" ADD COLUMN "providesMeal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shift" ADD COLUMN "providesLodging" BOOLEAN NOT NULL DEFAULT false;
```

- [ ] **Step 5: Применить миграцию и пересобрать клиент**

Run: `npx prisma migrate dev --name shift_kind_and_perks && npx prisma generate`
Expected: миграция применена, клиент пересобран

- [ ] **Step 6: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/shift-defaults.test.ts`
Expected: PASS, 2 теста

- [ ] **Step 7: Коммит**

```bash
git add prisma/schema.prisma prisma/migrations tests/domain/shift-defaults.test.ts
git commit -m "Смена: тип, рабочие часы в сутки, проезд, питание и проживание"
```

---

### Task 3: Разбор формы «Когда» в серверном действии

**Files:**
- Modify: `app/hr/shifts/actions.ts` (функции `createShift` и `updateShift`, и рядом новая `parseWhen`)
- Test: `tests/hr-shift-when.test.ts`

**Interfaces:**
- Consumes: `buildHourlyRange`, `buildDailyRange`, `ShiftKind` из Task 1; поля из Task 2
- Produces: `parseWhen(formData: FormData): { kind: ShiftKind; shiftStart: Date; shiftEnd: Date; workHoursPerDay: number | null }` — внутренняя для файла, наружу не экспортируется

Форма шлёт: `kind`, `date`, `startTime`, `endTime` для почасовой; `kind`, `startDate`, `endDate`, `checkInTime`, `workHoursPerDay` для суточной.

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/hr-shift-when.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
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
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    const e = new Error(`REDIRECT:${to}`);
    (e as Error & { digest?: string }).digest = `REDIRECT:${to}`;
    throw e;
  },
}));

const { createShift } = await import("@/app/hr/shifts/actions");

async function signInAsHr() {
  const hr = await prisma.user.create({
    data: { email: "hotel@example.com", role: "HR" },
  });
  cookieStore.set("horeca_session", "тестовая-сессия");
  await prisma.session.create({
    data: {
      userId: hr.id,
      token: "тестовая-сессия",
      expiresAt: new Date(Date.now() + 86400_000),
    },
  });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  return { hr, position };
}

function baseForm(positionId: number) {
  const fd = new FormData();
  fd.set("positionId", String(positionId));
  fd.set("headcount", "2");
  fd.set("title", "Официант на банкет");
  fd.set("description", "Банкет на 40 человек");
  fd.set("payment", "4500");
  fd.set("address", "Клин, отель");
  return fd;
}

/** createShift заканчивается редиректом — для теста это успех, а не ошибка. */
async function run(action: () => Promise<void>) {
  await action().catch((e: Error) => {
    if (!e.message.startsWith("REDIRECT:")) throw e;
  });
}

describe("createShift: блок «Когда»", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("почасовая смена собирается из даты и двух времён", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "HOURLY");
    fd.set("date", "2026-09-23");
    fd.set("startTime", "09:00");
    fd.set("endTime", "21:00");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.kind).toBe("HOURLY");
    expect(shift!.shiftStart.getHours()).toBe(9);
    expect(shift!.shiftEnd.getDate()).toBe(23);
    expect(shift!.shiftEnd.getHours()).toBe(21);
    expect(shift!.workHoursPerDay).toBeNull();
  });

  it("ночная почасовая смена кончается на следующий день", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "HOURLY");
    fd.set("date", "2026-09-23");
    fd.set("startTime", "22:00");
    fd.set("endTime", "08:00");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.shiftEnd.getDate()).toBe(24);
  });

  it("суточная смена хранит заезд, выезд и рабочие часы", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "DAILY");
    fd.set("startDate", "2026-09-23");
    fd.set("endDate", "2026-09-25");
    fd.set("checkInTime", "14:00");
    fd.set("workHoursPerDay", "12");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.kind).toBe("DAILY");
    expect(shift!.shiftStart.getDate()).toBe(23);
    expect(shift!.shiftEnd.getDate()).toBe(25);
    expect(shift!.workHoursPerDay).toBe(12);
  });

  it("рабочие часы вне 1..24 не сохраняются", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "DAILY");
    fd.set("startDate", "2026-09-23");
    fd.set("endDate", "2026-09-25");
    fd.set("checkInTime", "14:00");
    fd.set("workHoursPerDay", "30");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.workHoursPerDay).toBeNull();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/hr-shift-when.test.ts`
Expected: FAIL — смена создаётся со старым разбором `shiftStart`/`shiftEnd`, `kind` остаётся `HOURLY`, а поля даты не читаются, поэтому `parseLocalDate` бросает `Date required`

- [ ] **Step 3: Добавить разбор в действие**

В `app/hr/shifts/actions.ts` заменить импорт и функцию `parseLocalDate`:

```ts
import { buildHourlyRange, buildDailyRange, type ShiftKind } from "@/lib/domain/shift-time";

/**
 * Блок «Когда» из формы. Даты и время приходят отдельными полями: слитый
 * datetime-local позволял завести смену на 36 часов, не заметив этого.
 */
function parseWhen(formData: FormData): {
  kind: ShiftKind;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
} {
  const kind: ShiftKind = formData.get("kind") === "DAILY" ? "DAILY" : "HOURLY";

  if (kind === "DAILY") {
    const { shiftStart, shiftEnd } = buildDailyRange(
      String(formData.get("startDate") ?? ""),
      String(formData.get("endDate") ?? ""),
      String(formData.get("checkInTime") ?? "09:00"),
    );
    const raw = Number(formData.get("workHoursPerDay"));
    // Вне суток число смысла не имеет; лучше пусто, чем «работа 30 ч в сутки».
    const workHoursPerDay =
      Number.isInteger(raw) && raw >= 1 && raw <= 24 ? raw : null;
    return { kind, shiftStart, shiftEnd, workHoursPerDay };
  }

  const { shiftStart, shiftEnd } = buildHourlyRange(
    String(formData.get("date") ?? ""),
    String(formData.get("startTime") ?? ""),
    String(formData.get("endTime") ?? ""),
  );
  return { kind, shiftStart, shiftEnd, workHoursPerDay: null };
}
```

Удалить функцию `parseLocalDate` и обе пары строк `const shiftStart = parseLocalDate(...)` / `const shiftEnd = parseLocalDate(...)` в `createShift` и `updateShift`, заменив их на:

```ts
  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;
```

В `prisma.shift.create` и `prisma.shift.update` добавить в `data`:

```ts
      kind: when.kind,
      workHoursPerDay: when.workHoursPerDay,
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/hr-shift-when.test.ts tests/hr-shift-update.test.ts`
Expected: PASS. Если `tests/hr-shift-update.test.ts` упал — он шлёт `shiftStart`/`shiftEnd` старым форматом; перевести его формы на `kind`/`date`/`startTime`/`endTime` теми же значениями (23 сентября, 12:00–21:00).

- [ ] **Step 5: Коммит**

```bash
git add app/hr/shifts/actions.ts tests/hr-shift-when.test.ts tests/hr-shift-update.test.ts
git commit -m "Разбор блока «Когда»: тип смены, отдельные даты и время"
```

---

### Task 4: Поля «Когда» и «Что оплачивает работодатель» в форме

**Files:**
- Create: `app/_components/ShiftWhenFields.tsx`
- Create: `app/_components/ShiftPerksFields.tsx`
- Modify: `app/hr/shifts/new/page.tsx` (блок с `shiftStart`/`shiftEnd`, строки 61-72)
- Modify: `app/hr/shifts/[id]/page.tsx` (блок редактирования, строки 218-227)
- Modify: `app/hr/shifts/actions.ts` (`parseRequirements` — добавить три галочки)

**Interfaces:**
- Consumes: поля формы, которые читает `parseWhen` из Task 3
- Produces: компоненты `<ShiftWhenFields values={...} />` и `<ShiftPerksFields values={...} />`

- [ ] **Step 1: Написать компонент выбора времени**

```tsx
// app/_components/ShiftWhenFields.tsx
"use client";

import { useState } from "react";
import { buildHourlyRange } from "@/lib/domain/shift-time";

const MONTHS = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];

interface Values {
  kind?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  startDate?: string;
  endDate?: string;
  checkInTime?: string;
  workHoursPerDay?: number | null;
}

/**
 * Даты и время разведены по разным полям. Слитый datetime-local позволял
 * завести смену на 36 часов и не заметить этого: карточка печатала только
 * часы, без даты окончания.
 */
export function ShiftWhenFields({ values = {} }: { values?: Values }) {
  const [kind, setKind] = useState(values.kind === "DAILY" ? "DAILY" : "HOURLY");
  const [date, setDate] = useState(values.date ?? "");
  const [startTime, setStartTime] = useState(values.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(values.endTime ?? "17:00");

  const overnight =
    date && startTime && endTime
      ? buildHourlyRange(date, startTime, endTime)
      : null;

  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-4">
      <div className="text-sm font-semibold text-ink-900">Когда</div>
      <input type="hidden" name="kind" value={kind} />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setKind("HOURLY")}
          className={kind === "HOURLY" ? "chip-active" : "chip-default"}
        >
          Почасовая
        </button>
        <button
          type="button"
          onClick={() => setKind("DAILY")}
          className={kind === "DAILY" ? "chip-active" : "chip-default"}
        >
          Сутки с размещением
        </button>
      </div>

      {kind === "HOURLY" ? (
        <>
          <div>
            <label className="label">Дата</label>
            <input
              name="date"
              type="date"
              className="input"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Начало</label>
              <input
                name="startTime"
                type="time"
                className="input"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Окончание</label>
              <input
                name="endTime"
                type="time"
                className="input"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>
          {overnight?.crossesMidnight && (
            <p className="text-xs text-accent-700">
              Смена закончится {overnight.shiftEnd.getDate()}{" "}
              {MONTHS[overnight.shiftEnd.getMonth()]} — это{" "}
              {Math.round(
                (overnight.shiftEnd.getTime() - overnight.shiftStart.getTime()) /
                  3600_000,
              )}{" "}
              ч.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Заезд</label>
              <input name="startDate" type="date" className="input" required defaultValue={values.startDate ?? ""} />
            </div>
            <div>
              <label className="label">Выезд</label>
              <input name="endDate" type="date" className="input" required defaultValue={values.endDate ?? ""} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Время заезда</label>
              <input name="checkInTime" type="time" className="input" required defaultValue={values.checkInTime ?? "14:00"} />
            </div>
            <div>
              <label className="label">Рабочих часов в сутки</label>
              <input
                name="workHoursPerDay"
                type="number"
                min={1}
                max={24}
                className="input"
                placeholder="12"
                defaultValue={values.workHoursPerDay ?? ""}
              />
            </div>
          </div>
          <p className="text-xs text-ink-500">
            Человек живёт на объекте, но работает не круглые сутки. Это число
            соискатель и увидит — по нему он считает свою ставку в час.
          </p>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Написать компонент включённого**

```tsx
// app/_components/ShiftPerksFields.tsx
interface Values {
  paysTravel?: boolean;
  providesMeal?: boolean;
  providesLodging?: boolean;
}

const PERKS: { name: keyof Values; label: string }[] = [
  { name: "paysTravel", label: "Оплачиваем проезд" },
  { name: "providesMeal", label: "Кормим на смене" },
  { name: "providesLodging", label: "Предоставляем проживание" },
];

/** Что входит сверх оплаты. Для соискателя это часть цены, а не мелочь. */
export function ShiftPerksFields({
  values = {},
  kind = "HOURLY",
}: {
  values?: Values;
  kind?: string;
}) {
  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-3">
      <div className="text-sm font-semibold text-ink-900">
        Что оплачивает работодатель
      </div>
      {PERKS.map((perk) => (
        <label key={perk.name} className="flex items-start gap-2.5 text-sm text-ink-700">
          <input
            type="checkbox"
            name={perk.name}
            value="1"
            // У суточной проживание предлагается отмеченным: «сутки с
            // размещением» без размещения — противоречие. Снять можно.
            defaultChecked={
              values[perk.name] ??
              (perk.name === "providesLodging" && kind === "DAILY")
            }
            className="accent-ink-900 mt-0.5"
          />
          <span>{perk.label}</span>
        </label>
      ))}
    </div>
  );
}
```

- [ ] **Step 3: Прочитать галочки в действии**

В `app/hr/shifts/actions.ts`, в `parseRequirements`, в возвращаемый объект добавить:

```ts
    paysTravel: Boolean(formData.get("paysTravel")),
    providesMeal: Boolean(formData.get("providesMeal")),
    providesLodging: Boolean(formData.get("providesLodging")),
```

- [ ] **Step 4: Подставить компоненты в обе формы**

В `app/hr/shifts/new/page.tsx` заменить блок `<div className="grid sm:grid-cols-2 gap-4">` с полями `shiftStart` и `shiftEnd` на `<ShiftWhenFields />`, а перед `<ShiftRequirementsFields />` вставить `<ShiftPerksFields />`. Добавить импорты:

```tsx
import { ShiftWhenFields } from "@/app/_components/ShiftWhenFields";
import { ShiftPerksFields } from "@/app/_components/ShiftPerksFields";
```

Удалить ставший ненужным импорт `toLocalInput` и вычисление `start`/`end` в начале компонента.

В `app/hr/shifts/[id]/page.tsx` заменить блок с `shiftStart`/`shiftEnd` на:

```tsx
            <ShiftWhenFields
              values={{
                kind: shift.kind,
                date: toDateInput(shift.shiftStart),
                startTime: toTimeInput(shift.shiftStart),
                endTime: toTimeInput(shift.shiftEnd),
                startDate: toDateInput(shift.shiftStart),
                endDate: toDateInput(shift.shiftEnd),
                checkInTime: toTimeInput(shift.shiftStart),
                workHoursPerDay: shift.workHoursPerDay,
              }}
            />
```

и добавить `<ShiftPerksFields values={shift} kind={shift.kind} />` перед `<ShiftRequirementsFields values={shift} />`.

Импорты в `app/hr/shifts/[id]/page.tsx`: добавить `ShiftWhenFields`, `ShiftPerksFields`, а в импорт из `@/lib/datetime` — `toDateInput` и `toTimeInput`. Убрать `toLocalInput`, если он больше нигде в файле не используется.

- [ ] **Step 5: Добавить `toTimeInput` в `lib/datetime.ts`**

```ts
/** Время для input[type="time"] — "09:00" по местным часам */
export function toTimeInput(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
```

- [ ] **Step 6: Проверить типы и собрать**

Run: `npx tsc --noEmit && npm run build`
Expected: обе команды без ошибок

- [ ] **Step 7: Коммит**

```bash
git add app/_components/ShiftWhenFields.tsx app/_components/ShiftPerksFields.tsx app/hr/shifts/new/page.tsx "app/hr/shifts/[id]/page.tsx" app/hr/shifts/actions.ts lib/datetime.ts
git commit -m "Форма смены: тип, отдельные даты и время, что оплачивает работодатель"
```

---

### Task 5: Честный показ мест

**Files:**
- Create: `lib/domain/seats.ts`
- Modify: `app/shift/[id]/page.tsx:58-62`
- Modify: `app/feed/page.tsx:69-71`
- Modify: `app/hr/shifts/[id]/page.tsx` (бейдж мест у заказчика)
- Test: `tests/domain/seats.test.ts`

**Interfaces:**
- Consumes: ничего
- Produces:
  - `export function seatsLeft(headcount: number, hiredCount: number): number`
  - `export function seatsLabelForWorker(headcount: number, hiredCount: number): string`
  - `export function seatsLabelForEmployer(headcount: number, hiredCount: number): string`
  - `export function plural(n: number, one: string, few: string, many: string): string`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/seats.test.ts
import { describe, it, expect } from "vitest";
import {
  seatsLeft,
  seatsLabelForWorker,
  seatsLabelForEmployer,
  plural,
} from "@/lib/domain/seats";

describe("места на смене", () => {
  it("соискателю показывает остаток", () => {
    expect(seatsLabelForWorker(2, 1)).toBe("Осталось 1 место");
    expect(seatsLabelForWorker(5, 0)).toBe("Осталось 5 мест");
    expect(seatsLabelForWorker(3, 1)).toBe("Осталось 2 места");
  });

  it("заказчику показывает набор целиком, а не остаток", () => {
    // Заказчик, заказавший двоих, читал «1 место» как «нужен один».
    expect(seatsLabelForEmployer(2, 1)).toBe("Нанят 1 из 2");
    expect(seatsLabelForEmployer(3, 0)).toBe("Нанято 0 из 3");
    expect(seatsLabelForEmployer(3, 2)).toBe("Нанято 2 из 3");
  });

  it("остаток не уходит в минус при перенаборе", () => {
    expect(seatsLeft(2, 3)).toBe(0);
  });

  it("склоняет по-русски", () => {
    expect(plural(1, "место", "места", "мест")).toBe("место");
    expect(plural(2, "место", "места", "мест")).toBe("места");
    expect(plural(5, "место", "места", "мест")).toBe("мест");
    expect(plural(11, "место", "места", "мест")).toBe("мест");
    expect(plural(21, "место", "места", "мест")).toBe("место");
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/seats.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/seats"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/seats.ts

/** Русское склонение по числу: 1 место, 2 места, 5 мест. */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** Свободных мест. Перенабор не уводит счётчик в минус. */
export function seatsLeft(headcount: number, hiredCount: number): number {
  return Math.max(0, headcount - hiredCount);
}

/** Соискателю важно, сколько мест ещё свободно. */
export function seatsLabelForWorker(headcount: number, hiredCount: number): string {
  const left = seatsLeft(headcount, hiredCount);
  return `Осталось ${left} ${plural(left, "место", "места", "мест")}`;
}

/**
 * Заказчику важен весь набор. Раньше обе стороны видели один и тот же
 * остаток, и заказчик, заказавший двоих, читал «1 место» как «нужен один».
 */
export function seatsLabelForEmployer(headcount: number, hiredCount: number): string {
  const verb = hiredCount === 1 ? "Нанят" : "Нанято";
  return `${verb} ${hiredCount} из ${headcount}`;
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/seats.test.ts`
Expected: PASS, 4 теста

- [ ] **Step 5: Подставить в экраны**

В `app/shift/[id]/page.tsx` заменить содержимое бейджа `badge-warning` на `{seatsLabelForWorker(shift.headcount, shift.hiredCount)}` и удалить локальную переменную `slotsLeft`, если она больше не используется.

В `app/feed/page.tsx` заменить `{slotsLeft} {plural(slotsLeft, "место", "места", "мест")}` на `{seatsLabelForWorker(s.headcount, s.hiredCount)}`, удалить локальную функцию `plural` (строки 10-16) и локальную `slotsLeft`, импортировать `plural` и `seatsLabelForWorker` из `@/lib/domain/seats`.

В `app/hr/shifts/[id]/page.tsx` бейдж мест заменить на `{seatsLabelForEmployer(shift.headcount, shift.hiredCount)}`.

В `app/applications/page.tsx:198` и `app/workers/page.tsx:266` удалить локальные копии `plural` и импортировать её из `@/lib/domain/seats` — три одинаковые копии в трёх файлах расходятся при первой же правке.

- [ ] **Step 6: Проверить типы и прогнать всё**

Run: `npx tsc --noEmit && npx vitest run`
Expected: без ошибок, все тесты проходят

- [ ] **Step 7: Коммит**

```bash
git add lib/domain/seats.ts tests/domain/seats.test.ts app/feed/page.tsx "app/shift/[id]/page.tsx" "app/hr/shifts/[id]/page.tsx" app/applications/page.tsx app/workers/page.tsx
git commit -m "Места на смене: заказчику набор целиком, соискателю остаток"
```

---

### Task 6: Часы, ставка в час и включённое на карточке

**Files:**
- Create: `app/_components/ShiftWhenSummary.tsx`
- Create: `app/_components/ShiftPerksBadges.tsx`
- Modify: `app/shift/[id]/page.tsx` (блок `InfoRow` «Когда» и «Оплата за смену»)
- Modify: `app/feed/page.tsx` (строки со `shiftLabel` и оплатой)
- Test: `tests/domain/shift-summary.test.ts`

**Interfaces:**
- Consumes: `workHours`, `hourlyRate`, `ShiftKind` из Task 1
- Produces:
  - `export function whenSummary(shift: {kind: string; shiftStart: Date; shiftEnd: Date; workHoursPerDay: number | null}): string`
  - `export function paymentSummary(shift: {kind: string; payment: number; shiftStart: Date; shiftEnd: Date; workHoursPerDay: number | null}): string`
  - оба живут в `lib/domain/shift-summary.ts`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/shift-summary.test.ts
import { describe, it, expect } from "vitest";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";

const hourly = {
  kind: "HOURLY",
  payment: 4500,
  shiftStart: new Date(2026, 8, 23, 9),
  shiftEnd: new Date(2026, 8, 23, 21),
  workHoursPerDay: null,
};

const daily = {
  kind: "DAILY",
  payment: 6000,
  shiftStart: new Date(2026, 8, 23, 14),
  shiftEnd: new Date(2026, 8, 25, 14),
  workHoursPerDay: 12,
};

describe("whenSummary", () => {
  it("у почасовой показывает время и длину", () => {
    const s = whenSummary(hourly);
    expect(s).toContain("09:00–21:00");
    expect(s).toContain("12 часов");
  });

  it("у суточной называет тип и рабочие часы в сутки", () => {
    const s = whenSummary(daily);
    expect(s).toContain("сутки с размещением");
    expect(s).toContain("12 ч в сутки");
  });
});

describe("paymentSummary", () => {
  it("у почасовой даёт оплату за смену и ставку в час", () => {
    const s = paymentSummary(hourly).replace(/\s/g, " ");
    expect(s).toContain("4 500 ₽ за смену");
    expect(s).toContain("375 ₽/ч");
  });

  it("у суточной даёт оплату за сутки, итог за период и ставку в час", () => {
    const s = paymentSummary(daily).replace(/\s/g, " ");
    expect(s).toContain("6 000 ₽ за сутки");
    expect(s).toContain("12 000 ₽"); // двое суток
    expect(s).toContain("500 ₽/ч");
  });

  it("без рабочих часов ставку в час не выдумывает", () => {
    const s = paymentSummary({ ...daily, workHoursPerDay: null });
    expect(s).not.toContain("₽/ч");
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/shift-summary.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/shift-summary"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/shift-summary.ts
import { shiftLabel, formatRub } from "@/lib/datetime";
import { workHours, hourlyRate, type ShiftKind } from "@/lib/domain/shift-time";

interface ShiftTimes {
  kind: string;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
}

function kindOf(kind: string): ShiftKind {
  return kind === "DAILY" ? "DAILY" : "HOURLY";
}

/** Сколько суток длится суточная смена. Минимум одни. */
function daysOf(shift: ShiftTimes): number {
  const ms = shift.shiftEnd.getTime() - shift.shiftStart.getTime();
  return Math.max(1, Math.round(ms / 86_400_000));
}

/**
 * «Когда» словами. Соискатель принимает решение по числу рабочих часов, а не
 * по границам смены: за 8 и за 12 часов ставка разная.
 */
export function whenSummary(shift: ShiftTimes): string {
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);
  const hours = workHours(kindOf(shift.kind), shift.shiftStart, shift.shiftEnd, shift.workHoursPerDay);

  if (kindOf(shift.kind) === "DAILY") {
    const tail = hours ? ` · работа ${hours} ч в сутки` : "";
    return `${when} · сутки с размещением${tail}`;
  }
  return hours ? `${when} · ${hours} часов` : when;
}

/** Оплата словами: у почасовой за смену, у суточной за сутки плюс итог. */
export function paymentSummary(
  shift: ShiftTimes & { payment: number },
): string {
  const hours = workHours(kindOf(shift.kind), shift.shiftStart, shift.shiftEnd, shift.workHoursPerDay);
  const rate = hourlyRate(shift.payment, hours);
  const perHour = rate ? ` · ≈${formatRub(rate)} ₽/ч` : "";

  if (kindOf(shift.kind) === "DAILY") {
    const days = daysOf(shift);
    const total = shift.payment * days;
    return `${formatRub(shift.payment)} ₽ за сутки · всего ${formatRub(total)} ₽${perHour}`;
  }
  return `${formatRub(shift.payment)} ₽ за смену${perHour}`;
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/shift-summary.test.ts`
Expected: PASS, 5 тестов

- [ ] **Step 5: Написать бейджи включённого**

```tsx
// app/_components/ShiftPerksBadges.tsx
const PERKS: { key: "paysTravel" | "providesMeal" | "providesLodging"; label: string }[] = [
  { key: "paysTravel", label: "Проезд оплачивается" },
  { key: "providesMeal", label: "Питание" },
  { key: "providesLodging", label: "Проживание" },
];

/** Что входит сверх оплаты — для соискателя это часть цены смены. */
export function ShiftPerksBadges({
  shift,
}: {
  shift: { paysTravel: boolean; providesMeal: boolean; providesLodging: boolean };
}) {
  const active = PERKS.filter((p) => shift[p.key]);
  if (active.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {active.map((p) => (
        <span key={p.key} className="badge-success">{p.label}</span>
      ))}
    </div>
  );
}
```

- [ ] **Step 6: Подставить в карточку и ленту**

В `app/shift/[id]/page.tsx`: значение `InfoRow` «Когда» заменить на `whenSummary(shift)`, подпись «Оплата за смену» — на «Оплата», значение — на `paymentSummary(shift)` с сохранением `paymentNote`. Под сеткой `InfoRow` добавить `<ShiftPerksBadges shift={shift} />`.

В `app/feed/page.tsx`: `shiftLabel(s.shiftStart, s.shiftEnd)` заменить на `whenSummary(s)`, а строку оплаты — на `paymentSummary(s)`.

- [ ] **Step 7: Проверить типы и прогнать всё**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 8: Коммит**

```bash
git add lib/domain/shift-summary.ts tests/domain/shift-summary.test.ts app/_components/ShiftPerksBadges.tsx "app/shift/[id]/page.tsx" app/feed/page.tsx
git commit -m "Карточка смены: рабочие часы, ставка в час и что включено"
```

---

### Task 7: Ставка соискателя уходит из условий подбора

**Files:**
- Modify: `lib/domain/matching.ts` (тип `CriterionKey`, `CRITERIA_LABELS`, `describeFailures`, `matchShift`)
- Modify: `tests/domain/matching.test.ts`
- Modify: `tests/domain/auto-hire.test.ts`
- Modify: `app/profile/page.tsx:65` и `app/onboarding/worker/page.tsx:60` (подпись поля)

**Interfaces:**
- Consumes: ничего
- Produces: `CriterionKey` без значения `"payment"`; `WorkerMatchProfile.minPayment` остаётся в типе, потому что его читает `lib/domain/worker-filter.ts`

- [ ] **Step 1: Поправить тесты под новое поведение**

В `tests/domain/matching.test.ts`:
- строка 29: `expect(m.matched).toEqual(["city", "metro", "medBook", "payment"])` → без `"payment"`;
- тест со строкой 80 (`expect(m.failed).toContain("payment")`) заменить целиком на:

```ts
  it("ставка кандидата больше не отсеивает его: откликнувшись, он согласился", () => {
    const m = matchShift(shift, { ...worker, minPayment: 99_000 });
    expect(m.fits).toBe(true);
    expect(m.failed).toEqual([]);
  });
```

- строка 97: `expect(m.matched).toEqual(["payment"])` → `expect(m.matched).toEqual([])`;
- строка 112: из списка ключей убрать `"payment"`;
- оба теста `describeFailures` со ставкой (строки 131 и 146) удалить, оставив тест про остальные условия.

В `tests/domain/auto-hire.test.ts` в строках 93-102 заменить `fits(["payment"])` на `fits([])` и `fits(["city", "payment"])` на `fits(["city"])`.

- [ ] **Step 2: Прогнать тесты и убедиться, что они падают**

Run: `npx vitest run tests/domain/matching.test.ts tests/domain/auto-hire.test.ts`
Expected: FAIL — `matchShift` всё ещё добавляет `"payment"` в `matched`/`failed`

- [ ] **Step 3: Убрать критерий из домена**

В `lib/domain/matching.ts`:

```ts
export type CriterionKey = "city" | "metro" | "medBook" | "workPermit";

export const CRITERIA_LABELS: Record<CriterionKey, string> = {
  city: "город",
  metro: "метро",
  medBook: "медкнижка",
  workPermit: "разрешение на работу",
};
```

Из `describeFailures` удалить ветку `case "payment"` и ставший ненужным импорт `formatRub`.

В `matchShift` удалить строку `check("payment", ...)` и заменить комментарий над функцией:

```
 * Насколько работник отвечает условиям смены. Условие, которого заказчик не
 * задал, не учитывается вовсе — иначе смена без требований считалась бы
 * «совпавшей на ноль из пяти» и порядок отбора терял смысл.
 *
 * Ожидаемая ставка работника условием не является: в подбор он попадает
 * только через отклик, а откликнуться — значит согласиться на названную
 * оплату. Отсеивать согласившегося по его же прежним ожиданиям бессмысленно.
```

`WorkerMatchProfile.minPayment` оставить: поле читает `worker-filter.ts`.

- [ ] **Step 4: Прогнать тесты и убедиться, что они проходят**

Run: `npx vitest run`
Expected: все тесты проходят

- [ ] **Step 5: Поменять подпись поля в профиле**

В `app/profile/page.tsx` и `app/onboarding/worker/page.tsx` подпись поля `minPayment` заменить на «Желаемая ставка за смену, ₽» и добавить под ним подсказку:

```tsx
          <p className="text-xs text-ink-500 mt-1">
            Необязательно. Это ориентир для работодателя, когда он сам ищет
            людей. Откликаться на смены с меньшей оплатой он вам не мешает.
          </p>
```

- [ ] **Step 6: Проверить типы и собрать**

Run: `npx tsc --noEmit && npm run build`
Expected: без ошибок

- [ ] **Step 7: Коммит**

```bash
git add lib/domain/matching.ts tests/domain/matching.test.ts tests/domain/auto-hire.test.ts app/profile/page.tsx app/onboarding/worker/page.tsx
git commit -m "Ожидаемая ставка работника больше не условие подбора"
```

---

### Task 8: Ресепшн и Администратор — разные позиции

**Files:**
- Create: `scripts/split-reception-admin.ts`
- Modify: `prisma/seed.ts:14`
- Test: `tests/domain/split-position.test.ts`

**Interfaces:**
- Consumes: ничего
- Produces: `export async function splitReceptionAdmin(): Promise<{ renamed: string; created: string }>` в `lib/domain/positions.ts`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/split-position.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { splitReceptionAdmin } from "@/lib/domain/positions";

describe("splitReceptionAdmin", () => {
  beforeEach(resetDb);

  it("переименовывает склейку в «Администратор» и заводит «Ресепшн»", async () => {
    // Именно переименование, а не удаление: на старой позиции уже висят
    // смены и навыки работников, и удаление стёрло бы их историю.
    const old = await prisma.position.create({ data: { name: "Ресепшн/Администратор" } });
    const hr = await prisma.user.create({ data: { email: "h@example.com", role: "HR" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        positionId: old.id,
        title: "Администратор в ресторан",
        description: "Опыт от 3 лет",
        payment: 4500,
        address: "Клин",
        shiftStart: new Date(2026, 8, 23, 9),
        shiftEnd: new Date(2026, 8, 23, 21),
      },
    });

    const result = await splitReceptionAdmin();

    expect(result.renamed).toBe("Администратор");
    expect(result.created).toBe("Ресепшн");
    const after = await prisma.shift.findUnique({
      where: { id: shift.id },
      include: { position: true },
    });
    expect(after!.position.name).toBe("Администратор");
    expect(await prisma.position.findUnique({ where: { name: "Ресепшн" } })).not.toBeNull();
  });

  it("повторный запуск ничего не ломает", async () => {
    await prisma.position.create({ data: { name: "Ресепшн/Администратор" } });
    await splitReceptionAdmin();
    await splitReceptionAdmin();

    expect(await prisma.position.count({ where: { name: "Ресепшн" } })).toBe(1);
    expect(await prisma.position.count({ where: { name: "Администратор" } })).toBe(1);
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/split-position.test.ts`
Expected: FAIL — `splitReceptionAdmin is not a function`

- [ ] **Step 3: Написать функцию**

В конец `lib/domain/positions.ts`:

```ts
/**
 * Разводит склейку «Ресепшн/Администратор» на две позиции.
 *
 * Старая запись переименовывается, а не удаляется: на ней висят смены и
 * навыки работников, и удаление стёрло бы их историю. «Ресепшн» заводится
 * рядом новой записью.
 */
export async function splitReceptionAdmin(): Promise<{
  renamed: string;
  created: string;
}> {
  const merged = await prisma.position.findUnique({
    where: { name: "Ресепшн/Администратор" },
  });
  if (merged) {
    await prisma.position.update({
      where: { id: merged.id },
      data: { name: "Администратор" },
    });
  }
  await prisma.position.upsert({
    where: { name: "Администратор" },
    update: {},
    create: { name: "Администратор" },
  });
  await prisma.position.upsert({
    where: { name: "Ресепшн" },
    update: {},
    create: { name: "Ресепшн" },
  });
  return { renamed: "Администратор", created: "Ресепшн" };
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/split-position.test.ts`
Expected: PASS, 2 теста

- [ ] **Step 5: Написать скрипт запуска и поправить сид**

```ts
// scripts/split-reception-admin.ts
import { splitReceptionAdmin } from "../lib/domain/positions";
import { prisma } from "../lib/db";

async function main() {
  const result = await splitReceptionAdmin();
  console.log(`Позиция переименована в «${result.renamed}», добавлена «${result.created}»`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
```

В `prisma/seed.ts` строку `"Ресепшн/Администратор",` заменить на две:

```ts
  "Ресепшн",
  "Администратор",
```

- [ ] **Step 6: Коммит**

```bash
git add lib/domain/positions.ts scripts/split-reception-admin.ts prisma/seed.ts tests/domain/split-position.test.ts
git commit -m "Ресепшн и Администратор разведены на две позиции"
```

---

### Task 9: Предзаполнение описания задачами по должности

**Files:**
- Create: `lib/data/position-tasks.ts`
- Create: `app/_components/ShiftDescriptionField.tsx`
- Modify: `app/hr/shifts/new/page.tsx` (поля «Должность» и «Описание»)
- Test: `tests/domain/position-tasks.test.ts`

**Interfaces:**
- Consumes: ничего
- Produces: `export function tasksFor(positionName: string): string` — готовый текст описания или пустая строка

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/position-tasks.test.ts
import { describe, it, expect } from "vitest";
import { tasksFor } from "@/lib/data/position-tasks";

describe("tasksFor", () => {
  it("на известную должность даёт несколько строк задач", () => {
    const text = tasksFor("Официант");
    expect(text.length).toBeGreaterThan(0);
    expect(text.split("\n").length).toBeGreaterThanOrEqual(3);
  });

  it("у ресепшн и администратора задачи разные", () => {
    expect(tasksFor("Ресепшн")).not.toBe(tasksFor("Администратор"));
  });

  it("на незнакомую должность молчит, а не выдумывает", () => {
    expect(tasksFor("Космонавт")).toBe("");
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/position-tasks.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/data/position-tasks"`

- [ ] **Step 3: Написать справочник**

```ts
// lib/data/position-tasks.ts

/**
 * Типовые задачи по должности — заготовка описания смены. Заказчик правит её
 * свободно: это подсказка, а не шаблон, который надо заполнять.
 */
const TASKS: Record<string, string[]> = {
  "Горничная": ["Уборка номеров по стандарту отеля", "Смена белья и полотенец", "Пополнение расходных материалов"],
  "Клинер": ["Уборка общественных зон", "Вынос мусора", "Поддержание чистоты в течение смены"],
  "Официант": ["Приём заказов и обслуживание гостей", "Сервировка и уборка столов", "Работа с кассой"],
  "Бармен": ["Приготовление напитков по меню", "Поддержание порядка на баре", "Работа с кассой"],
  "Бариста": ["Приготовление кофе и напитков", "Обслуживание гостей на кассе", "Чистка оборудования"],
  "Повар (линейный)": ["Работа на своей станции по технологическим картам", "Заготовки", "Соблюдение санитарных норм"],
  "Кухонный работник": ["Мойка посуды и инвентаря", "Помощь поварам с заготовками", "Поддержание чистоты на кухне"],
  "Хостес": ["Встреча и рассадка гостей", "Ведение брони", "Ответы на звонки"],
  "Ресепшн": ["Заселение и выселение гостей", "Работа с бронями в системе", "Ответы на звонки и обращения гостей"],
  "Администратор": ["Контроль работы смены", "Решение вопросов гостей", "Отчётность по смене"],
  "Швейцар/Посыльный": ["Встреча гостей у входа", "Помощь с багажом", "Сопровождение до номера"],
  "Прачечная": ["Стирка и глажка белья", "Сортировка и учёт", "Работа с оборудованием"],
  "Технический персонал": ["Мелкий ремонт по заявкам", "Обход и проверка оборудования", "Устранение неисправностей"],
  "Менеджер смены": ["Организация работы смены", "Контроль стандартов обслуживания", "Отчётность"],
};

export function tasksFor(positionName: string): string {
  const lines = TASKS[positionName];
  return lines ? lines.join("\n") : "";
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/position-tasks.test.ts`
Expected: PASS, 3 теста

- [ ] **Step 5: Написать компонент**

```tsx
// app/_components/ShiftDescriptionField.tsx
"use client";

import { useState } from "react";
import { tasksFor } from "@/lib/data/position-tasks";

/**
 * Должность и описание в одном компоненте: выбор должности подставляет
 * типовые задачи. Тронутое руками описание не перезаписываем — подсказка не
 * должна стирать написанное.
 */
export function ShiftDescriptionField({
  positions,
}: {
  positions: { id: number; name: string }[];
}) {
  const [description, setDescription] = useState("");
  const [touched, setTouched] = useState(false);

  function pickPosition(name: string) {
    if (touched) return;
    setDescription(tasksFor(name));
  }

  return (
    <>
      <div>
        <label className="label">Должность</label>
        <select
          name="positionId"
          className="input"
          required
          onChange={(e) =>
            pickPosition(e.target.selectedOptions[0]?.text ?? "")
          }
        >
          {positions.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Описание</label>
        <textarea
          name="description"
          className="input min-h-[120px]"
          required
          placeholder="Что делать, требования к опыту, что предлагаете..."
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setTouched(true);
          }}
        />
      </div>
    </>
  );
}
```

- [ ] **Step 6: Подставить в форму создания**

В `app/hr/shifts/new/page.tsx` заменить блок с `<select name="positionId">` и блок с `<textarea name="description">` на `<ShiftDescriptionField positions={positions} />`, сохранив поле `headcount` рядом с должностью. Добавить импорт компонента.

- [ ] **Step 7: Проверить типы и собрать**

Run: `npx tsc --noEmit && npm run build`
Expected: без ошибок

- [ ] **Step 8: Коммит**

```bash
git add lib/data/position-tasks.ts app/_components/ShiftDescriptionField.tsx app/hr/shifts/new/page.tsx tests/domain/position-tasks.test.ts
git commit -m "Описание смены предзаполняется задачами по должности"
```

---

### Task 10: Кнопка «Повторить смену»

**Files:**
- Modify: `app/hr/shifts/new/page.tsx` (чтение параметра `from`)
- Modify: `app/hr/shifts/[id]/page.tsx` (кнопка)
- Test: `tests/domain/repeat-shift.test.ts`

**Interfaces:**
- Consumes: ничего
- Produces: `export function repeatDefaults(shift: {...}): {...}` в `lib/domain/repeat-shift.ts` — поля для предзаполнения формы, без дат

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/repeat-shift.test.ts
import { describe, it, expect } from "vitest";
import { repeatDefaults } from "@/lib/domain/repeat-shift";

const shift = {
  positionId: 3,
  title: "Официант на банкет",
  description: "Банкет на 40 человек",
  payment: 4500,
  paymentNote: "+ чай",
  address: "Клин, отель",
  headcount: 2,
  kind: "HOURLY",
  workHoursPerDay: null,
  city: "Клин",
  metro: null,
  requireMedBook: true,
  requireWorkPermit: false,
  autoHire: true,
  autoHireWindowMin: 720,
  paysTravel: true,
  providesMeal: false,
  providesLodging: false,
};

describe("repeatDefaults", () => {
  it("переносит всё, кроме дат и счётчиков", () => {
    const d = repeatDefaults(shift);
    expect(d.title).toBe("Официант на банкет");
    expect(d.headcount).toBe(2);
    expect(d.requireMedBook).toBe(true);
    expect(d.autoHireWindowMin).toBe(720);
    expect(d.paysTravel).toBe(true);
  });

  it("даты не переносит — их заказчик выбирает заново", () => {
    const d = repeatDefaults(shift) as Record<string, unknown>;
    expect(d.shiftStart).toBeUndefined();
    expect(d.shiftEnd).toBeUndefined();
    expect(d.hiredCount).toBeUndefined();
    expect(d.status).toBeUndefined();
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/repeat-shift.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/repeat-shift"`

- [ ] **Step 3: Написать модуль**

```ts
// lib/domain/repeat-shift.ts
export interface RepeatSource {
  positionId: number;
  title: string;
  description: string;
  payment: number;
  paymentNote: string | null;
  address: string;
  headcount: number;
  kind: string;
  workHoursPerDay: number | null;
  city: string | null;
  metro: string | null;
  requireMedBook: boolean;
  requireWorkPermit: boolean;
  autoHire: boolean;
  autoHireWindowMin: number;
  paysTravel: boolean;
  providesMeal: boolean;
  providesLodging: boolean;
}

/**
 * Поля для повторной публикации смены. Даты не переносим намеренно: одна
 * смена — одна дата и одно количество, потому что найм, отклик и закрытие
 * держатся на паре «смена и место». Повтор нужен как раз для другой даты.
 */
export function repeatDefaults(shift: RepeatSource): RepeatSource {
  return {
    positionId: shift.positionId,
    title: shift.title,
    description: shift.description,
    payment: shift.payment,
    paymentNote: shift.paymentNote,
    address: shift.address,
    headcount: shift.headcount,
    kind: shift.kind,
    workHoursPerDay: shift.workHoursPerDay,
    city: shift.city,
    metro: shift.metro,
    requireMedBook: shift.requireMedBook,
    requireWorkPermit: shift.requireWorkPermit,
    autoHire: shift.autoHire,
    autoHireWindowMin: shift.autoHireWindowMin,
    paysTravel: shift.paysTravel,
    providesMeal: shift.providesMeal,
    providesLodging: shift.providesLodging,
  };
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/repeat-shift.test.ts`
Expected: PASS, 2 теста

- [ ] **Step 5: Читать образец в форме создания**

В `app/hr/shifts/new/page.tsx` принять `searchParams` и, если есть `from`, прочитать ту смену владельца и подставить её значения в поля формы через `repeatDefaults`:

```tsx
export default async function NewShiftPage({
  searchParams,
}: {
  searchParams: { from?: string };
}) {
  // ... существующие проверки пользователя ...

  const source = searchParams.from
    ? await prisma.shift.findFirst({
        where: { id: searchParams.from, hrId: user.id },
      })
    : null;
  const defaults = source ? repeatDefaults(source) : null;
```

Подставить `defaults` в `defaultValue` полей заголовка, оплаты, адреса, количества, а также в `values` компонентов `ShiftPerksFields` и `ShiftRequirementsFields`. Поля дат остаются пустыми.

- [ ] **Step 6: Добавить кнопку на страницу смены**

В `app/hr/shifts/[id]/page.tsx`, рядом с кнопкой «Подобрать людей под эту смену»:

```tsx
            <Link href={`/hr/shifts/new?from=${shift.id}`} className="btn-secondary">
              Повторить
            </Link>
```

- [ ] **Step 7: Проверить типы и собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 8: Коммит**

```bash
git add lib/domain/repeat-shift.ts tests/domain/repeat-shift.test.ts app/hr/shifts/new/page.tsx "app/hr/shifts/[id]/page.tsx"
git commit -m "Кнопка «Повторить»: та же смена на другую дату"
```

---

### Task 11: Файлы к смене

**Files:**
- Modify: `prisma/schema.prisma` (новая модель `ShiftFile`, связь в `Shift`)
- Create: `prisma/migrations/20260921110000_shift_files/migration.sql`
- Create: `app/api/shift-files/route.ts`
- Modify: `app/hr/shifts/[id]/page.tsx` (загрузка)
- Modify: `app/shift/[id]/page.tsx` (показ)
- Test: `tests/domain/shift-files.test.ts`

**Interfaces:**
- Consumes: `UPLOADS_DIR` и отдача файлов из `app/uploads/[file]/route.ts`
- Produces: модель `ShiftFile` и `export function isAllowedShiftFile(filename: string): boolean` в `lib/domain/shift-files.ts`

- [ ] **Step 1: Написать падающий тест**

```ts
// tests/domain/shift-files.test.ts
import { describe, it, expect } from "vitest";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";

describe("isAllowedShiftFile", () => {
  it("пропускает pdf, документы и картинки", () => {
    for (const name of ["схема.pdf", "инструкция.docx", "как-найти.jpg", "вход.PNG"]) {
      expect(isAllowedShiftFile(name)).toBe(true);
    }
  });

  it("не пропускает исполняемое и архивы", () => {
    for (const name of ["вирус.exe", "скрипт.sh", "архив.zip", "без-расширения"]) {
      expect(isAllowedShiftFile(name)).toBe(false);
    }
  });
});
```

- [ ] **Step 2: Прогнать тест и убедиться, что он падает**

Run: `npx vitest run tests/domain/shift-files.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/domain/shift-files"`

- [ ] **Step 3: Написать проверку расширений**

```ts
// lib/domain/shift-files.ts

/**
 * Что можно приложить к смене: схема прохода, инструкция, фото входа.
 * Список разрешённого, а не запрещённого — новый опасный формат иначе
 * попадает внутрь сам собой.
 */
const ALLOWED = [".pdf", ".doc", ".docx", ".jpg", ".jpeg", ".png", ".heic", ".webp"];

export function isAllowedShiftFile(filename: string): boolean {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return false;
  return ALLOWED.includes(filename.slice(dot).toLowerCase());
}
```

- [ ] **Step 4: Прогнать тест и убедиться, что он проходит**

Run: `npx vitest run tests/domain/shift-files.test.ts`
Expected: PASS, 2 теста

- [ ] **Step 5: Добавить модель и миграцию**

В `prisma/schema.prisma`:

```prisma
model ShiftFile {
  id           String   @id @default(cuid())
  shiftId      String
  filename     String
  url          String
  uploadedById String?
  createdAt    DateTime @default(now())
  shift        Shift    @relation(fields: [shiftId], references: [id], onDelete: Cascade)

  @@index([shiftId])
}
```

В модель `Shift` добавить `files ShiftFile[]`.

```sql
-- prisma/migrations/20260921110000_shift_files/migration.sql
CREATE TABLE "ShiftFile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shiftId" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "uploadedById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShiftFile_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ShiftFile_shiftId_idx" ON "ShiftFile"("shiftId");
```

Run: `npx prisma migrate dev --name shift_files && npx prisma generate`

- [ ] **Step 6: Написать загрузку**

```ts
// app/api/shift-files/route.ts
import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";
import { appUrl } from "@/lib/app-url";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "HR") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const shiftId = String(form.get("shiftId") ?? "").trim();

  // Владение проверяем запросом, а не доверием к форме: обработчик вызывается
  // напрямую, разметка его не защищает.
  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, hrId: user.id },
  });
  if (!shift) {
    return NextResponse.json({ error: "Смена не найдена" }, { status: 404 });
  }

  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });

  if (!isAllowedShiftFile(file.name)) {
    return NextResponse.json(
      { error: "Такой тип файла загрузить нельзя" },
      { status: 400 },
    );
  }

  // Имя на диске случайное: исходное имя пользователя в путь не пускаем.
  const ext = path.extname(file.name) || "";
  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  const buf = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(uploadDir, safeName), buf);

  await prisma.shiftFile.create({
    data: {
      shiftId: shift.id,
      filename: file.name,
      url: `/uploads/${safeName}`,
      uploadedById: user.id,
    },
  });

  return NextResponse.redirect(appUrl(`/hr/shifts/${shift.id}`), 303);
}
```

- [ ] **Step 7: Показать файлы на обеих страницах**

Общий список — отдельным компонентом, чтобы разметка не разъехалась между двумя страницами:

```tsx
// app/_components/ShiftFileList.tsx
import { Paperclip } from "lucide-react";

/** Схема прохода и инструкции. Соискателю они нужны до смены, а не после найма. */
export function ShiftFileList({
  files,
}: {
  files: { id: string; filename: string; url: string }[];
}) {
  if (files.length === 0) return null;

  return (
    <div className="border-t border-ink-200/70 pt-6">
      <h2 className="section-title mb-3">Файлы</h2>
      <ul className="space-y-2">
        {files.map((f) => (
          <li key={f.id}>
            <a
              href={f.url}
              className="inline-flex items-center gap-2 text-sm text-ink-700 hover:text-ink-900 underline"
            >
              <Paperclip className="w-4 h-4 text-ink-400" />
              {f.filename}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

В `app/shift/[id]/page.tsx` добавить `files: true` в `include` запроса смены и вставить `<ShiftFileList files={shift.files} />` после блока «Описание».

В `app/hr/shifts/[id]/page.tsx` — то же самое плюс форма загрузки:

```tsx
        <form
          action="/api/shift-files"
          method="post"
          encType="multipart/form-data"
          className="flex flex-wrap items-center gap-3 mt-4"
        >
          <input type="hidden" name="shiftId" value={shift.id} />
          <input type="file" name="file" required className="text-sm" />
          <button className="btn-secondary">Приложить файл</button>
        </form>
```

- [ ] **Step 8: Проверить типы, прогнать всё, собрать**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: без ошибок

- [ ] **Step 9: Коммит**

```bash
git add prisma/schema.prisma prisma/migrations lib/domain/shift-files.ts app/api/shift-files app/_components/ShiftFileList.tsx "app/hr/shifts/[id]/page.tsx" "app/shift/[id]/page.tsx" tests/domain/shift-files.test.ts
git commit -m "Файлы к смене: схема прохода, инструкция, фото"
```

---

## Выкатка

Не выполнять без отдельной команды пользователя.

```bash
# Бэкап базы (WAL: обычный cp теряет последние транзакции)
ssh root@5.42.117.211 'sqlite3 /root/horecago-data/db/prod.db ".backup /root/horecago-data/backups/pre-deploy-shift-form.db"'

rsync -az --exclude node_modules --exclude .next \
  --exclude prisma/dev.db --exclude prisma/dev.db-journal \
  --exclude uploads --exclude .env \
  ./ root@5.42.117.211:/root/horecago/

# Миграции требуют остановленной службы: иначе SQLite отвечает «database is locked»
ssh root@5.42.117.211 'systemctl stop horecago && cd /root/horecago && npx prisma migrate deploy && npx prisma generate && npm run build && systemctl start horecago'

# Разделить позицию на проде
ssh root@5.42.117.211 'cd /root/horecago && npx tsx scripts/split-reception-admin.ts'
```
