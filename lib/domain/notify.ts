import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/app-url";
import { sendPushToUser } from "@/lib/push";

export type NotificationKind =
  | "HIRED"
  | "HIRE_RELEASED"
  | "SHIFT_CHANGED"
  | "NEW_APPLICATION"
  | "AUTO_HIRE_DONE"
  | "REVIEW_REQUESTED";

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

  const pushed = await sendPushToUser(userId, {
    title: input.title,
    body: input.body,
    url: input.url,
  });

  const { html, text } = renderEmail(input);
  const delivery = await sendEmail(user.email, input.title, html, text, input.kind);

  return { saved: true, emailed: delivery.ok, pushed };
}
