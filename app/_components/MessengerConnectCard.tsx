import { MessageCircle, CheckCircle2, ExternalLink } from "lucide-react";
import { prisma } from "@/lib/db";
import { isSyntheticEmail } from "@/lib/format";
import { issueMessengerLinkToken } from "@/lib/domain/messenger-link";
import { unlinkMessengerAction } from "@/app/profile/actions";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { ResendVerification } from "@/app/_components/ResendVerification";

interface Props {
  userId: string;
  telegramId: string | null;
  telegramUsername: string | null;
  maxUserId: string | null;
  maxUsername: string | null;
}

/**
 * Карточка подключения и отвязки уведомлений в Telegram и MAX.
 * Для каждой платформы выдаётся отдельный одноразовый 15-минутный токен из БД
 * (только после подтверждения реальной почты — защита от pre-takeover C-1).
 */
export async function MessengerConnectCard({
  userId,
  telegramId,
  telegramUsername,
  maxUserId,
  maxUsername,
}: Props) {
  const [tgToken, maxToken, userRow] = await Promise.all([
    telegramId ? Promise.resolve(null) : issueMessengerLinkToken(userId, "telegram"),
    maxUserId ? Promise.resolve(null) : issueMessengerLinkToken(userId, "max"),
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
  ]);
  const isSynth = isSyntheticEmail(userRow?.email);
  const canUnlinkTelegram = !isSynth || Boolean(maxUserId);
  const canUnlinkMax = !isSynth || Boolean(telegramId);

  const tgBot = process.env.TELEGRAM_MINIAPP_BOT_USERNAME?.trim() || "horecagobot";
  const maxBot = process.env.MAX_BOT_USERNAME?.trim() || "id310259579703_1_bot";

  const tgUrl = tgToken ? `https://t.me/${tgBot}?start=link_${encodeURIComponent(tgToken)}` : null;
  const maxUrl = maxToken ? `https://max.ru/${maxBot}?start=link_${encodeURIComponent(maxToken)}` : null;
  const needsEmailVerification = (!telegramId && !tgToken) || (!maxUserId && !maxToken);

  return (
    <section className="rounded-[24px] bg-white border border-black/[0.08] p-5 sm:p-6 shadow-[0_8px_28px_rgba(0,0,0,0.04)] space-y-4">
      <div className="flex items-start gap-2.5">
        <MessageCircle className="w-5 h-5 text-[#5250F7] shrink-0 mt-0.5" />
        <div>
          <h2 className="text-lg font-medium text-[#111111]">
            Уведомления в Telegram и MAX
          </h2>
          <p className="text-xs font-light text-black/55 mt-0.5">
            Мгновенные сообщения об откликах, подтверждении на смену и ежемесячные отчёты прямо в мессенджер.
          </p>
        </div>
      </div>

      {needsEmailVerification && (
        <div className="rounded-2xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-black/70 flex flex-wrap items-center justify-between gap-2.5">
          <span>Подтвердите адрес электронной почты, чтобы подключить уведомления в Telegram и MAX.</span>
          <ResendVerification compact />
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        {/* Telegram */}
        <div className="rounded-[18px] bg-[#F4F4F5] p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="text-sm font-medium text-[#111111]">Telegram</div>
            {telegramId ? (
              <div className="inline-flex items-center gap-1 text-xs text-[#3F6212] mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Подключён{telegramUsername ? ` (@${telegramUsername})` : ""}
                </span>
              </div>
            ) : (
              <div className="text-xs font-light text-black/50 mt-0.5">Не подключён</div>
            )}
          </div>
          {!telegramId ? (
            tgUrl ? (
              <a
                href={tgUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white px-4 py-2 text-xs font-medium transition-colors shrink-0"
              >
                Подключить
                <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <span className="text-[11px] text-black/40 shrink-0">Ждёт email</span>
            )
          ) : canUnlinkTelegram ? (
            <ConfirmForm
              action={unlinkMessengerAction}
              hiddenFields={{ platform: "telegram" }}
              confirmMessage="Отвязать Telegram? Уведомления перестанут приходить туда."
              buttonLabel="Отвязать"
              pendingLabel="Отвязываем…"
              buttonClassName="rounded-full border border-black/15 bg-white hover:border-[#BE123C] hover:text-[#BE123C] px-3 py-1.5 text-[11px] font-medium text-black/65 transition-colors"
            />
          ) : (
            <span className="text-[11px] text-black/40 shrink-0" title="Укажите почту в профиле, чтобы можно было отвязать единственный способ входа">
              Основной вход
            </span>
          )}
        </div>

        {/* MAX */}
        <div className="rounded-[18px] bg-[#F4F4F5] p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="text-sm font-medium text-[#111111]">MAX</div>
            {maxUserId ? (
              <div className="inline-flex items-center gap-1 text-xs text-[#3F6212] mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Подключён{maxUsername ? ` (@${maxUsername})` : ""}
                </span>
              </div>
            ) : (
              <div className="text-xs font-light text-black/50 mt-0.5">Не подключён</div>
            )}
          </div>
          {!maxUserId ? (
            maxUrl ? (
              <a
                href={maxUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#5250F7] hover:bg-[#4338CA] text-white px-4 py-2 text-xs font-medium transition-colors shrink-0"
              >
                Подключить
                <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <span className="text-[11px] text-black/40 shrink-0">Ждёт email</span>
            )
          ) : canUnlinkMax ? (
            <ConfirmForm
              action={unlinkMessengerAction}
              hiddenFields={{ platform: "max" }}
              confirmMessage="Отвязать MAX? Уведомления перестанут приходить туда."
              buttonLabel="Отвязать"
              pendingLabel="Отвязываем…"
              buttonClassName="rounded-full border border-black/15 bg-white hover:border-[#BE123C] hover:text-[#BE123C] px-3 py-1.5 text-[11px] font-medium text-black/65 transition-colors"
            />
          ) : (
            <span className="text-[11px] text-black/40 shrink-0" title="Укажите почту в профиле, чтобы можно было отвязать единственный способ входа">
              Основной вход
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
