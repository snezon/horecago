import { ImapFlow } from "imapflow";

export interface RawMessage {
  uid: number;
  source: string;
}

function config() {
  const host =
    process.env.IMAP_HOST ??
    (process.env.SMTP_HOST ?? "").replace(/^smtp\./, "imap.");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  return { host, port: Number(process.env.IMAP_PORT ?? 993), user, pass };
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
    logger: false,
  });

  let seen = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      // Сначала вычитываем всё, и только потом обрабатываем: imapflow не даёт
      // выполнять другие команды, пока идёт перебор результатов fetch, —
      // пометка «прочитано» прямо в цикле заводит соединение в тупик.
      const messages: RawMessage[] = [];
      for await (const message of client.fetch({ seen: false }, { source: true, uid: true })) {
        messages.push({
          uid: message.uid,
          source: message.source?.toString("utf-8") ?? "",
        });
      }

      for (const message of messages) {
        try {
          await handle(message);
        } catch (e) {
          console.error("Отчёт о недоставке не разобран:", message.uid, e);
        }
        await client.messageFlagsAdd({ uid: String(message.uid) }, ["\\Seen"], { uid: true });
        seen += 1;
      }
    } finally {
      lock.release();
    }
  } catch (e) {
    // Недоступный ящик не должен ронять ни крон, ни экран входа.
    console.error("IMAP недоступен:", e);
  } finally {
    await client.logout().catch(() => undefined);
  }

  return seen;
}
