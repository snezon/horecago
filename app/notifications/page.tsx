import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listNotifications } from "@/lib/domain/notifications";
import { PushToggle } from "@/app/_components/PushToggle";
import { MessengerConnectCard } from "@/app/_components/MessengerConnectCard";
import { openNotification, toggleNewShiftAlerts } from "./actions";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [items, workerProfile] = await Promise.all([
    listNotifications(user.id),
    user.role === "WORKER"
      ? prisma.workerProfile.findUnique({
          where: { userId: user.id },
          select: { notifyNewShifts: true, isLookingForWork: true },
        })
      : Promise.resolve(null),
  ]);
  const publicKey =
    process.env.VAPID_PUBLIC_KEY?.trim() ||
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ||
    "";

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10 space-y-6">
      <h1 className="text-3xl font-bold">Уведомления</h1>

      <MessengerConnectCard
        userId={user.id}
        telegramId={user.telegramId}
        telegramUsername={user.telegramUsername}
        maxUserId={user.maxUserId}
        maxUsername={user.maxUsername}
      />

      {user.role === "WORKER" && workerProfile && (
        <div className="rounded-[20px] bg-[#F4F4F5] px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-sm font-medium text-[#111111]">
              Новые подходящие смены (Email и Telegram)
            </div>
            <p className="text-xs text-black/55">
              {workerProfile.notifyNewShifts
                ? "Включено — присылаем новые смены по вашему городу, специальности и свободным датам (не более 5 в сутки)."
                : "Отключено — уведомления о новых сменах не приходят. Подтверждения и сообщения по вашим заявкам продолжают работать."}
            </p>
            {!workerProfile.isLookingForWork && workerProfile.notifyNewShifts && (
              <p className="text-xs text-black/55 pt-1">
                Сейчас в{" "}
                <Link href="/profile" className="underline text-[#111111]">
                  Профиле
                </Link>{" "}
                выключен статус «Ищу смены» — включите его, чтобы получать рассылку.
              </p>
            )}
          </div>
          <form action={toggleNewShiftAlerts}>
            <input
              type="hidden"
              name="enabled"
              value={workerProfile.notifyNewShifts ? "false" : "true"}
            />
            <button
              type="submit"
              className={
                workerProfile.notifyNewShifts
                  ? "rounded-full border border-black/[0.12] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-black/[0.04] transition-colors whitespace-nowrap"
                  : "rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
              }
            >
              {workerProfile.notifyNewShifts ? "Поставить на паузу" : "Включить рассылку"}
            </button>
          </form>
        </div>
      )}

      {publicKey ? (
        <div className="card">
          <PushToggle publicKey={publicKey} />
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-[20px] bg-[#F4F4F5] text-center py-12 px-6 space-y-3">
          <p className="text-sm font-medium text-[#111111]">Новых уведомлений пока нет</p>
          <p className="text-xs font-light text-black/55">
            Здесь появятся отклики, подтверждения на смены, статусы СБ и ежемесячные отчёты.
          </p>
          <Link
            href={user.role === "HR" ? "/hr" : user.role === "AGENCY" ? "/agency/shifts" : "/feed"}
            className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
          >
            Открыть смены
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id}>
              <form action={openNotification}>
                <input type="hidden" name="id" value={n.id} />
                <input type="hidden" name="url" value={n.url} />
                <button
                  className={`card-interactive w-full text-left ${n.readAt ? "" : "border-accent-400"}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-semibold text-ink-900">{n.title}</div>
                    {!n.readAt && <span className="badge-warning shrink-0">новое</span>}
                  </div>
                  <div className="text-sm text-ink-600 whitespace-pre-wrap mt-1">
                    {n.body}
                  </div>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
