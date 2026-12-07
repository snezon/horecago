import { z } from "zod";
import { NextResponse } from "next/server";
import { normalizePhone } from "@/lib/format";
import { normalizeDigits } from "@/lib/domain/verification";
import { parseLocalDateInput } from "@/lib/datetime";

/** Строка телефона (нормализованная до +7..., минимум 7 символов). */
export const phoneSchema = z
  .string()
  .transform((v) => normalizePhone(v))
  .refine((v) => v.length >= 7, { message: "Некорректный номер телефона" });

/** Необязательный email (пустая строка → null). */
export const optionalEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(160)
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
    message: "Некорректный email",
  });

/** Дата в формате YYYY-MM-DD (пустая → null, невалидная → ошибка). */
export const optionalYmdDateSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || parseLocalDateInput(v) !== null, {
    message: "Некорректная дата (ожидается ГГГГ-ММ-ДД)",
  });

/** Конечное целое число в заданном диапазоне (защита от NaN / Infinity). */
export function boundedIntSchema(min: number, max: number, fallback: number) {
  return z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === null || v === undefined || String(v).trim() === "") return fallback;
      const n = Number(String(v).replace(",", "."));
      if (!Number.isFinite(n)) return fallback;
      return Math.min(max, Math.max(min, Math.round(n)));
    });
}

/** Схема карточки сотрудника HR-агентства (создание и редактирование). */
export const agencyWorkerFormSchema = z.object({
  name: z.string().trim().min(2, "Укажите ФИО").max(120),
  phone: phoneSchema,
  email: optionalEmailSchema.default(""),
  city: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || "Москва"),
  homeAddress: z
    .string()
    .trim()
    .max(200)
    .transform((v) => v || null),
  metro: z
    .string()
    .trim()
    .max(120)
    .transform((v) => v || null),
  birthDate: optionalYmdDateSchema.default(""),
  inn: z
    .string()
    .transform((v) => normalizeDigits(v, 12) || null),
  passportSeries: z
    .string()
    .transform((v) => normalizeDigits(v, 4) || null),
  passportNumber: z
    .string()
    .transform((v) => normalizeDigits(v, 6) || null),
  medBookNumber: z
    .string()
    .trim()
    .max(40)
    .transform((v) => v || null),
  hasMedBook: z.boolean(),
  jumpContractorId: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || null),
  npdStatus: z
    .string()
    .trim()
    .transform((v) => (v === "ACTIVE" || v === "INACTIVE" ? v : null)),
});

/** Безопасный разбор JSON тела в Route Handler (возвращает 400 вместо 500 при битом JSON). */
export async function safeParseJson<T = Record<string, unknown>>(
  req: Request,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  try {
    const data = (await req.json()) as T;
    if (data === null || typeof data !== "object") {
      return {
        ok: false,
        response: NextResponse.json({ error: "Некорректное тело запроса" }, { status: 400 }),
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }),
    };
  }
}

/** Безопасный разбор FormData в Route Handler (возвращает 400 вместо 500 при битом multipart). */
export async function safeParseFormData(
  req: Request,
): Promise<{ ok: true; formData: FormData } | { ok: false; response: NextResponse }> {
  try {
    const formData = await req.formData();
    return { ok: true, formData };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Некорректные данные формы" }, { status: 400 }),
    };
  }
}
