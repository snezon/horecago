import Link from "next/link";
import { Building2, CheckCircle2, AlertTriangle } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { acceptOrgInviteAction, openMemberOrgAction } from "./actions";
import { JoinAuthForm } from "./JoinAuthForm";

export const dynamic = "force-dynamic";

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Владелец",
  ADMIN: "Администратор",
  MANAGER: "Менеджер / HR",
  SUPERVISOR: "Супервайзер смены",
};

export default async function JoinOrgInvitePage({
  params,
  searchParams,
}: {
  params: { token: string };
  searchParams: { error?: string };
}) {
  const user = await getCurrentUser();
  const invite = await prisma.orgInvite.findUnique({
    where: { token: params.token },
    include: { org: true },
  });

  const existingMembership =
    user && invite
      ? await prisma.membership.findUnique({
          where: { userId_orgId: { userId: user.id, orgId: invite.orgId } },
          select: { role: true },
        })
      : null;

  const isExpired = invite ? invite.expiresAt < new Date() : false;
  const isExhausted = invite ? invite.usedCount >= invite.maxUses : false;
  // M-8: если текущий пользователь уже состоит в этой организации, не показываем «Ссылка использована»
  const isInvalid = !invite || (!existingMembership && (isExpired || isExhausted));

  return (
    <div className="max-w-md mx-auto py-8 sm:py-14">
      <div className="rounded-[28px] bg-white border border-black/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.05)] p-7 sm:p-8 space-y-6">
        <div className="w-11 h-11 rounded-2xl bg-[#EEF2FF] text-[#4338CA] flex items-center justify-center">
          <Building2 className="w-5 h-5" />
        </div>

        {isInvalid ? (
          <div className="space-y-4">
            <h1 className="text-2xl font-medium tracking-[-0.02em] text-[#111111]">
              Приглашение недействительно
            </h1>
            <p className="text-sm font-light text-black/55 leading-relaxed">
              {!invite
                ? "Ссылка не найдена или была отозвана."
                : isExpired
                  ? "Срок действия ссылки истёк — попросите руководителя создать новую."
                  : "Эта ссылка уже была использована."}
            </p>
            <Link
              href={user ? "/" : "/login"}
              className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              {user ? "На главную" : "Войти в аккаунт"}
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[#5250F7]">
                {invite.org.type === "AGENCY" ? "HR-агентство" : "Отель / ресторан"}
              </p>
              <h1 className="text-2xl font-medium tracking-[-0.02em] text-[#111111]">
                Приглашение в {invite.org.name}
              </h1>
              <p className="text-sm font-light text-black/55 leading-relaxed">
                Роль: <span className="font-medium text-[#111111]">{ROLE_LABELS[invite.role] ?? invite.role}</span>
                {invite.department ? ` · ${invite.department}` : ""}
              </p>
            </div>

            {searchParams.error && (
              <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-xs text-[#9F1239] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{searchParams.error}</span>
              </div>
            )}

            {existingMembership && invite ? (
              <form action={openMemberOrgAction} className="space-y-4">
                <input type="hidden" name="orgId" value={invite.orgId} />
                <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-xs text-[#3F6212] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Вы уже состоите в команде «{invite.org.name}».</span>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Открыть кабинет
                </button>
              </form>
            ) : user ? (
              <form action={acceptOrgInviteAction} className="space-y-4">
                <input type="hidden" name="token" value={invite.token} />
                <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-xs text-black/65">
                  Вы вошли как <span className="font-medium text-[#111111]">{user.name || user.email}</span>.
                  После подтверждения организация сразу появится в переключателе в шапке.
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#111111] text-white py-3 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Присоединиться к команде
                </button>
              </form>
            ) : (
              <JoinAuthForm token={invite.token} orgName={invite.org.name} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
