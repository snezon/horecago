import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { renderBrandedEmail } from "@/lib/email-template";
import { appUrl } from "@/lib/app-url";
import { sendPushToUser } from "@/lib/push";
import { sendMessengerNotification } from "@/lib/messenger-notify";

export type NotificationKind =
  | "HIRED"
  | "HIRE_RELEASED"
  | "SHIFT_CHANGED"
  | "NEW_APPLICATION"
  | "AUTO_HIRE_DONE"
  | "REVIEW_REQUESTED"
  | "SHIFT_INVITED"
  | "SHIFT_REQUESTED"
  | "SHIFT_PUBLISHED"
  | "NEW_SHIFT_VACANCY"
  | "AGENCY_INVITE"
  | "JOIN_REQUEST"
  | "JOIN_APPROVED"
  | "MONTHLY_REPORT"
  | "SHIFT_REMINDER"
  | "MORNING_DIGEST"
  | "SHIFT_UNDERSTAFFED"
  | "SECURITY_PENDING"
  | "SECURITY_REVISION"
  | "SECURITY_REJECTED"
  | "MEDBOOK_EXPIRING"
  | "FORGOT_CHECKOUT"
  | "CHECKIN_DUE"
  | "WORKER_NO_SHOW"
  | "PAYOUT_SENT";

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body: string;
  url: string;
  buttonText?: string;
  skipEmail?: boolean;
  /** Опциональный уникальный ключ идемпотентности (для кронов/алертов). */
  dedupeKey?: string;
}

function isSyntheticEmail(email: string): boolean {
  return (
    email.endsWith("@miniapp.horecago.local") ||
    email.endsWith("@agency.horecago.local") ||
    email.endsWith("@horecago.local")
  );
}

const KIND_BADGE: Partial<Record<NotificationKind, string>> = {
  HIRED: "Смена подтверждена",
  HIRE_RELEASED: "Изменение по смене",
  SHIFT_CHANGED: "Изменение смены",
  NEW_APPLICATION: "Новый отклик",
  AUTO_HIRE_DONE: "Автоподбор",
  REVIEW_REQUESTED: "Оценка смены",
  SHIFT_INVITED: "Приглашение на смену",
  SHIFT_REQUESTED: "Заявка супервайзера",
  CHECKIN_DUE: "Чекин персонала",
  SHIFT_PUBLISHED: "Смена опубликована",
  NEW_SHIFT_VACANCY: "Новая смена",
  AGENCY_INVITE: "Запрос от агентства",
  JOIN_REQUEST: "Заявка в команду",
  JOIN_APPROVED: "Доступ подтверждён",
  MONTHLY_REPORT: "Ежемесячный отчёт",
  SHIFT_REMINDER: "Напоминание о смене",
  MORNING_DIGEST: "Утренняя сводка",
  SHIFT_UNDERSTAFFED: "Срочный подбор",
  SECURITY_PENDING: "Проверка СБ",
  SECURITY_REJECTED: "Решение СБ",
  MEDBOOK_EXPIRING: "Срок медкнижки",
  FORGOT_CHECKOUT: "Чекин смены",
  WORKER_NO_SHOW: "Невыход на смену",
};

function renderEmail(input: NotificationInput): { html: string; text: string } {
  const link = appUrl(input.url).toString();
  const paragraphs = input.body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return renderBrandedEmail({
    badge: KIND_BADGE[input.kind] ?? "Уведомление",
    heading: input.title,
    paragraphs,
    ctaLabel: input.buttonText || "Открыть в Horeca.tech",
    ctaUrl: link,
    footnote:
      input.kind === "NEW_SHIFT_VACANCY"
        ? "Управлять рассылкой о новых сменах и подключить Telegram можно в разделе «Уведомления» в Horeca.tech."
        : "Вы можете также подключить мгновенные уведомления в Telegram или MAX в разделе «Уведомления» или «Профиль».",
  });
}

/**
 * Единственный способ уведомить человека: запись в разделе, Telegram, MAX, веб-пуш и письмо.
 *
 * Все каналы идут отсюда намеренно. Оставь мы отправку отдельного канала в обход
 * — через месяц пути разойдутся молча.
 *
 * Наружу не бросает никогда: уведомление сопровождает действие, а не заменяет его.
 */
export async function notify(
  userId: string,
  input: NotificationInput,
): Promise<{
  saved: boolean;
  emailed: boolean;
  pushed: number;
  telegram: boolean;
  max: boolean;
}> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { saved: false, emailed: false, pushed: 0, telegram: false, max: false };

  try {
    await prisma.notification.create({
      data: {
        userId,
        kind: input.kind,
        title: input.title,
        body: input.body,
        url: input.url,
        ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      },
    });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (input.dedupeKey && code === "P2002") {
      return { saved: false, emailed: false, pushed: 0, telegram: false, max: false };
    }
    throw err;
  }

  const [pushed, messenger] = await Promise.all([
    sendPushToUser(userId, {
      title: input.title,
      body: input.body,
      url: input.url,
    }),
    sendMessengerNotification(
      { telegramId: user.telegramId, maxUserId: user.maxUserId },
      {
        title: input.title,
        body: input.body,
        url: input.url,
        buttonText: input.buttonText,
      },
    ),
  ]);

  let emailed = false;
  if (!input.skipEmail && user.email && !isSyntheticEmail(user.email)) {
    const { html, text } = renderEmail(input);
    const delivery = await sendEmail(user.email, input.title, html, text, input.kind);
    emailed = delivery.ok;
  }

  return {
    saved: true,
    emailed,
    pushed,
    telegram: messenger.telegram,
    max: messenger.max,
  };
}
