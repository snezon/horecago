import { ImapFlow } from "imapflow";

export interface RawMessage {
  uid: number;
  source: string;
}

function config() {
  const smtpHost = process.env.SMTP_HOST?.trim() || "";
  const host =
    process.env.IMAP_HOST?.trim() ||
    smtpHost.replace(/^smtp\./, "imap.");
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) return null;
  const parsedPort = Number(process.env.IMAP_PORT?.trim());
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 993;
  return { host, port, user, pass };
}

/**
 * Забирает непрочитанные письма из ящика отправителя и помечает их
 * прочитанными.
 *
 * Читать ящик приходится потому, что другого источника нет: вебхуков об
 * отказах Timeweb не даёт, а порт 25 наружу с VPS закрыт.
 *
 * Пометка прочитанным идёт после обработки, но без неё даже неразобранные
 * отчёты остались бы навсегда: один непонятный файл засорял бы журнал каждую
 * минуту до скончания века.
 */
const MAX_UNSEEN_BATCH = 50;

export async function fetchUnseen(
  handle: (message: RawMessage) => Promise<void>,
): Promise<number> {
  const conf = config();
  if (!conf) return 0;

  const client = new ImapFlow({
    host: conf.host,
    port: conf.port,
    secure: true,
    auth: { user: conf.user, pass: conf.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    logger: false,
  });

  let seen = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      // Сначала вычитываем пачку (до MAX_UNSEEN_BATCH), и только потом обрабатываем:
      // imapflow не даёт выполнять другие команды, пока идёт перебор результатов fetch.
      const messages: RawMessage[] = [];
      for await (const message of client.fetch({ seen: false }, { source: true, uid: true })) {
        messages.push({
          uid: message.uid,
          source: message.source?.toString("utf-8") ?? "",
        });
        if (messages.length >= MAX_UNSEEN_BATCH) break;
      }

      for (const message of messages) {
        try {
          await handle(message);
        } catch (e) {
          console.error("[imap] Отчёт о недоставке не разобран:", {
            uid: message.uid,
            error: e instanceof Error ? e.message : String(e),
          });
        }
        await client.messageFlagsAdd({ uid: String(message.uid) }, ["\\Seen"], { uid: true });
        seen += 1;
      }
    } finally {
      lock.release();
    }
  } catch (e) {
    // Недоступный ящик не должен ронять ни крон, ни экран входа.
    console.error("[imap] IMAP недоступен:", {
      host: conf.host,
      port: conf.port,
      error: e instanceof Error ? e.message : String(e),
    });
  } finally {
    await client.logout().catch(() => undefined);
  }

  return seen;
}
