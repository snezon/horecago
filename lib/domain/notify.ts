import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email";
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
  | "AGENCY_INVITE"
  | "JOIN_REQUEST"
  | "JOIN_APPROVED"
  | "MONTHLY_REPORT"
  | "SHIFT_REMINDER"
  | "MORNING_DIGEST"
  | "SHIFT_UNDERSTAFFED"
  | "SECURITY_PENDING"
  | "SECURITY_REJECTED"
  | "MEDBOOK_EXPIRING"
  | "FORGOT_CHECKOUT"
  | "WORKER_NO_SHOW";

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body: string;
  url: string;
  buttonText?: string;
  skipEmail?: boolean;
}

function isSyntheticEmail(email: string): boolean {
  return (
    email.endsWith("@miniapp.horecago.local") ||
    email.endsWith("@agency.horecago.local") ||
    email.endsWith("@horecago.local")
  );
}

function renderEmail(input: NotificationInput): { html: string; text: string } {
  const link = appUrl(input.url).toString();
  const paragraphs = input.body
    .split("\n")
    .filter(Boolean)
    .map((line) => `<p>${line}</p>`)
    .join("");
  return {
    html: `<p>Здравствуйте!</p>${paragraphs}<p><a href="${link}">Открыть в Horeca.tech</a></p>`,
    text: `${input.body}\n\n${link}`,
  };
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

  await prisma.notification.create({
    data: {
      userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      url: input.url,
    },
  });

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
