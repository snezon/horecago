import nodemailer, { Transporter } from "nodemailer";
import { prisma } from "@/lib/db";

let cached: Transporter | null = null;

function getTransport(): Transporter | null {
  if (cached) return cached;
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const parsedPort = Number(process.env.SMTP_PORT?.trim());
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 465;
  const rawSecure = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = rawSecure ? rawSecure === "true" : port === 465;
  cached = nodemailer.createTransport({
    host,
    port,
    secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: {
      user: process.env.SMTP_USER!,
      pass: process.env.SMTP_PASS!,
    },
  });
  return cached;
}

/**
 * Отправка письма.
 *
 * Ответ релея `250` означает лишь приём в очередь, а не доставку: настоящий
 * отказ приходит позже отдельным письмом. Поэтому каждое отправленное письмо
 * записывается в EmailDelivery — иначе связать пришедший отчёт о недоставке
 * будет не с чем.
 */
export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  text?: string,
  kind = "other",
): Promise<{ ok: boolean; error?: string; deliveryId?: string }> {
  const transport = getTransport();
  const rawFrom = (process.env.SMTP_FROM ?? "noreply@horecago.tech").trim();
  const from = rawFrom.includes("<") ? rawFrom : `Horeca.tech <${rawFrom}>`;
  if (!transport) {
    if (process.env.NODE_ENV === "production") {
      console.error("SMTP_HOST не задан в production — письмо не отправлено:", to);
      return { ok: false, error: "SMTP not configured" };
    }
    console.log("\n=== EMAIL (dev, no SMTP) ===");
    console.log(`From: ${from}`);
    console.log(`To: ${to}`);
    console.log(`Subject: ${subject}`);
    console.log(text ?? html);
    console.log("============================\n");
    return { ok: true };
  }
  try {
    const info = await transport.sendMail({ from, to, subject, html, text });
    const messageId = info.messageId;
    if (!messageId) return { ok: true };

    const delivery = await prisma.emailDelivery
      .create({
        data: { messageId, email: to.toLowerCase().trim(), kind },
      })
      .catch((err) => {
        console.error("Не удалось записать EmailDelivery:", err);
        return null;
      });
    return { ok: true, deliveryId: delivery?.id };
  } catch (e) {
    console.error("Не удалось отправить письмо:", to, e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
