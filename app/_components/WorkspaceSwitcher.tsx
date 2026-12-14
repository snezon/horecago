"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Building2,
  Briefcase,
  User,
  ChevronDown,
  Check,
  Plus,
  X,
  Loader2,
  Clock,
  AlertCircle,
} from "lucide-react";
import type { PendingJoinSummary, WorkspaceOption } from "@/lib/domain/workspace";
import { CitySelect } from "@/app/_components/CitySelect";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";

interface Props {
  workspaces: WorkspaceOption[];
  pendingRequests: PendingJoinSummary[];
}

export function WorkspaceSwitcher({ workspaces, pendingRequests }: Props) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchErr, setSwitchErr] = useState<string | null>(null);
  const [orgType, setOrgType] = useState<"CLIENT" | "AGENCY">("CLIENT");
  const [orgName, setOrgName] = useState("");
  const [orgCity, setOrgCity] = useState("Москва");
  const [orgAddress, setOrgAddress] = useState("");
  const [orgInn, setOrgInn] = useState("");
  const [createLoading, setCreateLoading] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joinNote, setJoinNote] = useState("");
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinErr, setJoinErr] = useState<string | null>(null);
  const [joinOkMsg, setJoinOkMsg] = useState<string | null>(null);

  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 68, left: 24 });

  const active = workspaces.find((w) => w.active) ?? workspaces[0];

  useEffect(() => {
    if (!menuOpen) return;
    const updatePos = () => {
      const rect = btnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const maxLeft = Math.max(12, window.innerWidth - 300);
      setMenuPos({
        top: rect.bottom + 8,
        left: Math.min(rect.left, maxLeft),
      });
    };
    updatePos();
    const onDocClick = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        btnRef.current &&
        !btnRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!createOpen && !joinOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreateOpen(false);
        setJoinOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createOpen, joinOpen]);

  const handleSwitch = async (orgId: string | null) => {
    if (switching !== null) return;
    const key = orgId ?? "PERSONAL";
    setSwitching(key);
    setSwitchErr(null);
    try {
      const res = await fetch("/api/workspace/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        redirectTo?: string;
        error?: string;
      };
      if (res.ok) {
        window.location.href = data.redirectTo || "/";
      } else {
        setSwitchErr(data.error || "Не удалось переключить организацию.");
      }
    } catch {
      setSwitchErr("Ошибка сети — попробуйте ещё раз.");
    } finally {
      setSwitching(null);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoinLoading(true);
    setJoinErr(null);
    setJoinOkMsg(null);
    try {
      const res = await fetch("/api/workspace/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: joinCode.trim(),
          note: joinNote.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        message?: string;
        error?: string;
        redirectTo?: string;
      };
      if (!res.ok || !data.ok) {
        setJoinErr(data.error || "Код организации не найден.");
        return;
      }
      if (data.status === "ALREADY_MEMBER" && data.redirectTo) {
        window.location.href = data.redirectTo;
        return;
      }
      setJoinOkMsg(data.message || "Заявка отправлена руководителю организации.");
      setJoinCode("");
      setJoinNote("");
      router.refresh();
    } catch {
      setJoinErr("Ошибка сети — попробуйте ещё раз.");
    } finally {
      setJoinLoading(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    setCreateLoading(true);
    setCreateErr(null);
    try {
      const res = await fetch("/api/workspace/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: orgType,
          name: orgName.trim(),
          city: orgCity.trim() || undefined,
          address: orgType === "CLIENT" ? orgAddress.trim() || undefined : undefined,
          inn: orgInn.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        redirectTo?: string;
      };
      if (!res.ok || !data.ok) {
        setCreateErr(data.error || "Не удалось создать организацию");
        return;
      }
      window.location.href = data.redirectTo || (orgType === "AGENCY" ? "/agency/shifts" : "/hr");
    } catch {
      setCreateErr("Ошибка сети — попробуйте ещё раз.");
    } finally {
      setCreateLoading(false);
    }
  };

  const iconFor = (type: WorkspaceOption["orgType"]) => {
    if (type === "CLIENT") return <Building2 className="w-3.5 h-3.5 text-[#5250F7] shrink-0" />;
    if (type === "AGENCY") return <Briefcase className="w-3.5 h-3.5 text-[#4338CA] shrink-0" />;
    return <User className="w-3.5 h-3.5 text-black/55 shrink-0" />;
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full bg-[#F4F4F5] hover:bg-black/[0.07] text-[#111111] text-[12px] font-medium transition-colors min-w-0 max-w-[164px] sm:max-w-[185px]"
        title="Переключить или создать организацию"
      >
        {active && iconFor(active.orgType)}
        <span className="truncate">{active?.name ?? "Организация"}</span>
        <ChevronDown className="w-3.5 h-3.5 text-black/45 shrink-0" />
      </button>

      {menuOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{ top: menuPos.top, left: menuPos.left }}
            className="fixed z-50 w-[275px] rounded-[22px] bg-white border border-black/[0.08] shadow-[0_18px_48px_rgba(0,0,0,0.14)] p-2 space-y-1"
          >
            <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-medium uppercase tracking-wider text-black/40">
              Ваши организации
            </div>

            <div className="space-y-0.5 max-h-60 overflow-y-auto">
              {workspaces.map((w) => {
                const key = w.orgId ?? "PERSONAL";
                const isBusy = switching === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={switching !== null}
                    onClick={() => {
                      if (w.active) {
                        setMenuOpen(false);
                        return;
                      }
                      handleSwitch(w.orgId);
                    }}
                    className={`w-full text-left flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-2xl transition-colors ${
                      w.active ? "bg-[#EEF2FF]/70" : "hover:bg-[#F4F4F5]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-xl bg-white border border-black/[0.06] flex items-center justify-center shrink-0">
                        {iconFor(w.orgType)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#111111] truncate">
                          {w.name}
                        </div>
                        <div className="text-[11px] font-light text-black/50 truncate">
                          {w.roleLabel}
                          {w.department ? ` · ${w.department}` : ""}
                        </div>
                      </div>
                    </div>
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#5250F7] animate-spin shrink-0" />
                    ) : w.active ? (
                      <Check className="w-3.5 h-3.5 text-[#5250F7] shrink-0" />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {pendingRequests.length > 0 && (
              <div className="pt-1.5 mt-1 border-t border-black/[0.06] space-y-1 px-2.5 pb-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-black/40">
                  Ожидают подтверждения
                </div>
                {pendingRequests.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center gap-1.5 text-[11px] text-black/60"
                  >
                    <Clock className="w-3 h-3 text-[#D97706] shrink-0" />
                    <span className="truncate">{r.orgName}</span>
                  </div>
                ))}
              </div>
            )}

            {switchErr && (
              <div className="mx-1 rounded-xl bg-[#FFF1F2] px-2.5 py-2 text-[11px] text-[#9F1239] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{switchErr}</span>
              </div>
            )}

            <div className="pt-1 mt-1 border-t border-black/[0.06] space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setJoinErr(null);
                  setJoinOkMsg(null);
                  setJoinOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-2xl text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
              >
                <Building2 className="w-3.5 h-3.5 shrink-0 text-[#4F46E5]" />
                Войти по коду организации
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setCreateErr(null);
                  setCreateOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-2xl text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                Создать организацию
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* Модалка создания новой организации */}
      {createOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setCreateOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">
                    Новая организация
                  </h2>
                  <p className="text-xs font-light text-black/55 mt-1 leading-relaxed">
                    Вы станете Владельцем: сможете добавить подразделения, пригласить команду и при необходимости передать владение другому сотруднику.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1.5">
                    Тип организации
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setOrgType("CLIENT")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-3 text-xs font-medium border transition-colors ${
                        orgType === "CLIENT"
                          ? "border-[#111111] bg-[#111111] text-white"
                          : "border-black/[0.08] bg-white text-black/65 hover:border-black/25"
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Отель / ресторан
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrgType("AGENCY")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-3 text-xs font-medium border transition-colors ${
                        orgType === "AGENCY"
                          ? "border-[#111111] bg-[#111111] text-white"
                          : "border-black/[0.08] bg-white text-black/65 hover:border-black/25"
                      }`}
                    >
                      <Briefcase className="w-3.5 h-3.5" />
                      HR-агентство
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1.5">
                    Название *
                  </label>
                  <input
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    required
                    minLength={2}
                    placeholder={
                      orgType === "CLIENT"
                        ? "Например: Отель Гранд Москва"
                        : "Например: Кадровое агентство Стафф"
                    }
                    className="input !text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Город
                    </label>
                    <CitySelect
                      name="city"
                      label={null}
                      value={orgCity}
                      onCityChange={setOrgCity}
                      placeholder="Москва"
                      inputClassName="input !text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      ИНН (опц.)
                    </label>
                    <input
                      value={orgInn}
                      onChange={(e) => setOrgInn(e.target.value)}
                      placeholder="7700000000"
                      className="input !text-sm"
                    />
                  </div>
                </div>

                {orgType === "CLIENT" && (
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Адрес объекта (опц.)
                    </label>
                    <AddressAutocomplete
                      name="address"
                      latName=""
                      lngName=""
                      city={orgCity}
                      value={orgAddress}
                      onSelectAddress={(item) => {
                        setOrgAddress(item.address);
                        if (item.city) setOrgCity(item.city);
                      }}
                      placeholder="Улица и дом — для подбора ближайших исполнителей"
                      inputClassName="input !text-sm"
                    />
                  </div>
                )}

                {createErr && (
                  <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{createErr}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={createLoading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60"
                >
                  {createLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Создать и открыть кабинет
                </button>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Модалка вступления в организацию по коду */}
      {joinOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setJoinOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">
                    Войти по коду организации
                  </h2>
                  <p className="text-xs font-light text-black/55 mt-1 leading-relaxed">
                    Попросите код в разделе «Настройки → Команда» у руководителя отеля или HR-агентства.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setJoinOpen(false)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleJoinSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1.5">
                    Код организации *
                  </label>
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    required
                    placeholder="Например: HORECA-4821"
                    className="input !text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1.5">
                    Подразделение / комментарий (опц.)
                  </label>
                  <input
                    value={joinNote}
                    onChange={(e) => setJoinNote(e.target.value)}
                    placeholder="Например: Хаускипинг, супервайзер"
                    className="input !text-sm"
                  />
                </div>

                {joinErr && (
                  <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{joinErr}</span>
                  </div>
                )}

                {joinOkMsg && (
                  <div className="rounded-2xl bg-[#ECFCCB] px-3.5 py-2.5 text-xs text-[#3F6212]">
                    {joinOkMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={joinLoading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60"
                >
                  {joinLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Отправить заявку
                </button>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
