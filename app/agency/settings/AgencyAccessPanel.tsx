"use client";

import { useState } from "react";
import {
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Link2,
  UserCheck,
  X,
  Trash2,
} from "lucide-react";
import {
  regenerateAgencyJoinCode,
  createAgencyOrgInvite,
  revokeAgencyOrgInvite,
  approveAgencyJoinRequest,
  rejectAgencyJoinRequest,
} from "./actions";

export interface AgencyJoinRequestItem {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  note: string | null;
  createdAtLabel: string;
}

export interface AgencyOrgInviteItem {
  id: string;
  token: string;
  roleLabel: string;
  department: string | null;
  usedCount: number;
  maxUses: number;
  expiresAtLabel: string;
}

export function AgencyAccessPanel({
  joinCode,
  appUrl,
  joinRequests,
  invites,
}: {
  joinCode: string;
  appUrl: string;
  joinRequests: AgencyJoinRequestItem[];
  invites: AgencyOrgInviteItem[];
}) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  const copyText = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-[20px] bg-[#F4F4F5] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-sm font-medium text-[#111111]">
              <KeyRound className="w-4 h-4 text-[#5250F7]" />
              Код агентства
            </div>
            <form action={regenerateAgencyJoinCode}>
              <button
                type="submit"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-black/50 hover:text-[#111111] transition-colors"
                title="Сгенерировать новый код (старый перестанет работать)"
              >
                <RefreshCw className="w-3 h-3" />
                Обновить
              </button>
            </form>
          </div>

          <p className="text-xs font-light text-black/55 leading-relaxed">
            Коллеги-рекрутеры вводят этот код при регистрации или в переключателе организаций — заявка придёт сюда на подтверждение.
          </p>

          <div className="flex items-center gap-2">
            <div className="flex-1 rounded-xl bg-white border border-black/[0.08] px-3.5 py-2.5 text-base font-mono font-semibold tracking-wider text-[#111111]">
              {joinCode}
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(joinCode, () => {
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1800);
                })
              }
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors shrink-0"
            >
              {copiedCode ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#A3D133]" />
                  Скопирован
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Копировать
                </>
              )}
            </button>
          </div>
        </div>

        <form
          action={createAgencyOrgInvite}
          className="rounded-[20px] bg-[#F4F4F5] p-4 sm:p-5 space-y-3"
        >
          <div className="inline-flex items-center gap-1.5 text-sm font-medium text-[#111111]">
            <Link2 className="w-4 h-4 text-[#5250F7]" />
            Инвайт-ссылка для менеджеров
          </div>
          <p className="text-xs font-light text-black/55 leading-relaxed">
            Мгновенно добавляет коллегу в кабинет вашего HR-агентства — действует 72 часа.
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            <select name="role" defaultValue="MANAGER" className="input !py-2 !text-xs !bg-white">
              <option value="MANAGER">Менеджер / рекрутер</option>
              <option value="ADMIN">Администратор (управление командой)</option>
            </select>
            <input
              name="department"
              placeholder="Направление (опц.)"
              className="input !py-2 !text-xs !bg-white"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <select name="maxUses" defaultValue="1" className="input !py-1.5 !text-xs !bg-white !w-auto">
              <option value="1">На 1 человека</option>
              <option value="5">До 5 человек</option>
              <option value="20">До 20 человек</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              Создать ссылку
            </button>
          </div>
        </form>
      </div>

      {invites.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] overflow-hidden">
          <div className="bg-[#5250F7] px-4 py-2.5 text-[11px] font-medium text-white flex items-center justify-between">
            <span>Активные ссылки-приглашения</span>
            <span>{invites.length}</span>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {invites.map((inv) => {
              const fullUrl = `${appUrl.replace(/\/+$/, "")}/join/${inv.token}`;
              const isCopied = copiedInviteId === inv.id;
              return (
                <div
                  key={inv.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#111111]">
                      {inv.roleLabel}
                      {inv.department ? ` · ${inv.department}` : ""}
                    </div>
                    <div className="text-[11px] font-light text-black/50 truncate">
                      {fullUrl} · использовано {inv.usedCount}/{inv.maxUses} · до {inv.expiresAtLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        copyText(fullUrl, () => {
                          setCopiedInviteId(inv.id);
                          setTimeout(() => setCopiedInviteId(null), 1800);
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-black/15 px-3 py-1.5 text-[11px] font-medium text-[#111111] hover:bg-[#F4F4F5]"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3 h-3 text-[#3F6212]" /> Скопировано
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Ссылка
                        </>
                      )}
                    </button>
                    <form action={revokeAgencyOrgInvite}>
                      <input type="hidden" name="id" value={inv.id} />
                      <button
                        type="submit"
                        className="p-1.5 rounded-full text-black/40 hover:text-[#BE123C] hover:bg-[#FFF1F2]"
                        title="Отозвать ссылку"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {joinRequests.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] overflow-hidden">
          <div className="bg-[#FEF3C7] px-4 py-2.5 text-xs font-medium text-[#92400E] flex items-center justify-between">
            <span>Заявки на вступление по коду агентства</span>
            <span>{joinRequests.length}</span>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {joinRequests.map((req) => (
              <div
                key={req.id}
                className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#111111]">{req.userName}</div>
                  <div className="text-xs font-light text-black/55">
                    {req.userEmail}
                    {req.note ? ` · ${req.note}` : ""} · {req.createdAtLabel}
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <form action={approveAgencyJoinRequest} className="flex items-center gap-2">
                    <input type="hidden" name="requestId" value={req.id} />
                    <select name="role" defaultValue="MANAGER" className="input !py-1.5 !text-xs !w-auto">
                      <option value="MANAGER">Менеджер</option>
                      <option value="ADMIN">Администратор</option>
                    </select>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Принять
                    </button>
                  </form>
                  <form action={rejectAgencyJoinRequest}>
                    <input type="hidden" name="requestId" value={req.id} />
                    <button
                      type="submit"
                      className="p-1.5 rounded-full border border-black/15 text-black/50 hover:text-[#BE123C] hover:border-[#FBCFE8]"
                      title="Отклонить"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
