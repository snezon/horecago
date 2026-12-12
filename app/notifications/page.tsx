import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { listNotifications } from "@/lib/domain/notifications";
import { PushToggle } from "@/app/_components/PushToggle";
import { MessengerConnectCard } from "@/app/_components/MessengerConnectCard";
import { openNotification } from "./actions";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const items = await listNotifications(user.id);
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
