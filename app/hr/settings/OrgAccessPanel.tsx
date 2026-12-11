"use client";

import { useState } from "react";
import {
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Link2,
  Mail,
  UserCheck,
  X,
  Trash2,
} from "lucide-react";
import {
  addTeamMember,
  regenerateJoinCodeAction,
  createOrgInviteAction,
  revokeOrgInviteAction,
  approveJoinRequestAction,
  rejectJoinRequestAction,
} from "./actions";
import { SubmitButton } from "@/app/_components/SubmitButton";

export interface JoinRequestItem {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  note: string | null;
  createdAtLabel: string;
}

export interface OrgInviteItem {
  id: string;
  token: string;
  roleLabel: string;
  department: string | null;
  usedCount: number;
  maxUses: number;
  expiresAtLabel: string;
}

interface Props {
  joinCode: string;
  appUrl: string;
  joinRequests: JoinRequestItem[];
  invites: OrgInviteItem[];
  rolePresets: { key: string; label: string }[];
  departments: string[];
}

type InviteTab = "email" | "link" | "code";

export function OrgAccessPanel({
  joinCode,
  appUrl,
  joinRequests,
  invites,
  rolePresets,
  departments,
}: Props) {
  const [tab, setTab] = useState<InviteTab>("email");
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
      <datalist id="hotel-departments-datalist">
        {departments.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>

      {/* Единый блок приглашения сотрудника с ОДНИМ главным действием */}
      <div className="rounded-[20px] bg-[#F4F4F5] p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap border-b border-black/[0.08]">
          <div className="flex items-center gap-5 overflow-x-auto">
            {(
              [
                { id: "email", label: "Пригласить по email", icon: Mail },
                { id: "link", label: "Ссылка (Telegram / MAX)", icon: Link2 },
                { id: "code", label: "Код организации", icon: KeyRound },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-xs sm:text-sm whitespace-nowrap -mb-px border-b-2 transition-colors ${
                    active
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {tab === "email" && (
          <form action={addTeamMember} className="space-y-3.5">
            <p className="text-xs font-light text-black/55">
              Сотрудник сразу попадёт в команду с выбранными правами и получит письмо со ссылкой для входа в кабинет.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Email сотрудника *
                </label>
                <input
                  name="email"
                  type="email"
                  required
                  placeholder="name@hotel.ru"
                  className="input !py-2 !text-sm !bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Имя и фамилия
                </label>
                <input
                  name="name"
                  placeholder="Снежана Иванова"
                  className="input !py-2 !text-sm !bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Роль и права доступа
                </label>
                <select
                  name="preset"
                  defaultValue="HR"
                  className="input !py-2 !text-sm !bg-white"
                >
                  {rolePresets.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Служба / подразделение (опц.)
                </label>
                <input
                  name="department"
                  list="hotel-departments-datalist"
                  placeholder="Например: Хаускипинг, Кухня, Банкеты"
                  className="input !py-2 !text-sm !bg-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
              <span className="text-[11px] font-light text-black/45">
                Права можно точечно изменить галочками в списке команды ниже.
              </span>
              <SubmitButton
                pendingLabel="Отправляем…"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs sm:text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60"
              >
                <Mail className="w-3.5 h-3.5" />
                Отправить приглашение
              </SubmitButton>
            </div>
          </form>
        )}

        {tab === "link" && (
          <form action={createOrgInviteAction} className="space-y-3.5">
            <p className="text-xs font-light text-black/55">
              Создайте ссылку для отправки в Telegram или MAX — она мгновенно добавит коллегу с выбранной ролью (действует 72 часа).
            </p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Роль и права доступа
                </label>
                <select
                  name="preset"
                  defaultValue="SUPERVISOR"
                  className="input !py-2 !text-sm !bg-white"
                >
                  {rolePresets.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Служба / подразделение (опц.)
                </label>
                <input
                  name="department"
                  list="hotel-departments-datalist"
                  placeholder="Хаускипинг, Кухня..."
                  className="input !py-2 !text-sm !bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-black/70 mb-1">
                  Количество активаций
                </label>
                <select name="maxUses" defaultValue="1" className="input !py-2 !text-sm !bg-white">
                  <option value="1">На 1 человека</option>
                  <option value="5">До 5 человек</option>
                  <option value="20">До 20 человек</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <SubmitButton
                pendingLabel="Создаём…"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs sm:text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60"
              >
                <Link2 className="w-3.5 h-3.5" />
                Создать инвайт-ссылку
              </SubmitButton>
            </div>
          </form>
        )}

        {tab === "code" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-light text-black/55">
                Сотрудник вводит этот код при регистрации или в переключателе организаций — заявка придёт сюда на подтверждение.
              </p>
              <form action={regenerateJoinCodeAction} className="shrink-0">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-black/50 hover:text-[#111111] transition-colors"
                  title="Сгенерировать новый код (старый перестанет работать)"
                >
                  <RefreshCw className="w-3 h-3" />
                  Обновить код
                </button>
              </form>
            </div>
            <div className="flex items-center gap-2 max-w-md">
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
        )}
      </div>

      {/* Активные инвайт-ссылки */}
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
                          <Copy className="w-3 h-3" /> Копировать
                        </>
                      )}
                    </button>
                    <form action={revokeOrgInviteAction}>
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

      {/* Входящие заявки по коду организации */}
      {joinRequests.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] overflow-hidden">
          <div className="bg-[#FEF3C7] px-4 py-2.5 text-xs font-medium text-[#92400E] flex items-center justify-between">
            <span>Заявки на вступление по коду организации</span>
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
                  <form action={approveJoinRequestAction} className="flex items-center gap-2">
                    <input type="hidden" name="requestId" value={req.id} />
                    <select name="preset" defaultValue="SUPERVISOR" className="input !py-1.5 !text-xs !w-auto">
                      {rolePresets.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Принять
                    </button>
                  </form>
                  <form action={rejectJoinRequestAction}>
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
