"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { MessageCircle, X, Check, Send, Paperclip, FileText } from "lucide-react";

const CATEGORIES = [
  { id: "question", label: "Вопрос" },
  { id: "idea", label: "Идея" },
  { id: "bug", label: "Ошибка" },
] as const;

type CategoryId = (typeof CATEGORIES)[number]["id"];

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 МБ

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function SupportWidget({ userName }: { userName: string }) {
  const pathname = usePathname();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<CategoryId>("question");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function openModal() {
    setError(null);
    setSent(false);
    setOpen(true);
  }

  function attachFile(next: File | null) {
    setError(null);
    if (!next) {
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (next.size > MAX_FILE_BYTES) {
      setError("Файл больше 10 МБ — выберите файл поменьше.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(next);
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    attachFile(e.target.files?.[0] ?? null);
  }

  // Удобная вставка скриншота прямо по Cmd+V / Ctrl+V
  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const pasted = item.getAsFile();
        if (pasted) {
          attachFile(pasted);
          break;
        }
      }
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (message.trim().length < 3 && !file) {
      setError("Напишите сообщение или прикрепите файл.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("category", category);
      fd.set("message", message.trim());
      fd.set("pagePath", pathname || "/");
      if (file) {
        fd.set("file", file, file.name || "screenshot.png");
      }

      const res = await fetch("/api/feedback", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || "Не удалось отправить сообщение.");
      } else {
        setSent(true);
        setMessage("");
        attachFile(null);
      }
    } catch {
      setError("Ошибка сети. Попробуйте ещё раз.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-full text-[13px] font-normal text-black/60 hover:text-[#111111] hover:bg-black/[0.05] transition-colors whitespace-nowrap shrink-0"
        title="Написать в поддержку или предложить идею"
        aria-label="Поддержка"
      >
        <MessageCircle className="w-3.5 h-3.5 text-[#5250F7]" />
        <span className="hidden sm:inline">Поддержка</span>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-modal-title"
          >
            <div
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="support-modal-title"
                    className="text-xl font-medium tracking-[-0.02em] text-[#111111]"
                  >
                    Поддержка и идеи
                  </h2>
                  <p className="text-xs font-light text-black/55 mt-1">
                    Сообщение сразу уйдёт команде Horeca.tech в Telegram.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {sent ? (
                <div className="py-6 text-center space-y-3">
                  <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-[#A3D133] text-[#1A2E05]">
                    <Check className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-base font-medium text-[#111111]">Спасибо, получили!</div>
                    <p className="text-xs font-light text-black/55">
                      Мы уже видим ваше сообщение и скоро ответим.
                    </p>
                  </div>
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-6 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                    >
                      Готово
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="flex items-center gap-4 border-b border-black/[0.08]">
                    {CATEGORIES.map((c) => {
                      const active = category === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setCategory(c.id)}
                          className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
                            active
                              ? "border-[#111111] text-[#111111] font-medium"
                              : "border-transparent text-black/45 hover:text-[#111111] font-normal"
                          }`}
                        >
                          {c.label}
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label htmlFor="support-message" className="sr-only">
                      Сообщение
                    </label>
                    <textarea
                      id="support-message"
                      rows={4}
                      autoFocus
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      onPaste={handlePaste}
                      placeholder={
                        category === "bug"
                          ? "Что пошло не так? Можно вставить скриншот прямо через Cmd+V."
                          : category === "idea"
                            ? "Чего не хватает в работе? Любая мелочь полезна."
                            : "Напишите ваш вопрос — поможем разобраться."
                      }
                      className="input !text-sm resize-none"
                    />
                  </div>

                  {/* Прикрепление скриншота или файла */}
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.pdf,.xlsx,.xls,.csv,.xml,.doc,.docx,.txt"
                      onChange={handleFileChange}
                      className="hidden"
                    />

                    {file ? (
                      <div className="flex items-center justify-between gap-2.5 rounded-xl bg-[#F4F4F5] px-3 py-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {previewUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={previewUrl}
                              alt=""
                              className="w-9 h-9 rounded-lg object-cover shrink-0 border border-black/10"
                            />
                          ) : (
                            <span className="w-9 h-9 rounded-lg bg-white text-[#5250F7] inline-flex items-center justify-center shrink-0">
                              <FileText className="w-4 h-4" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#111111] truncate">
                              {file.name || "Скриншот"}
                            </div>
                            <div className="text-[11px] font-light text-black/45">
                              {formatBytes(file.size)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => attachFile(null)}
                          className="p-1 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.06] transition-colors shrink-0"
                          aria-label="Убрать файл"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 text-xs font-normal text-black/55 hover:text-[#111111] transition-colors"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-[#5250F7]" />
                        <span>Прикрепить скриншот или файл</span>
                        <span className="text-black/35 font-light">(до 10 МБ)</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-light text-black/45">
                    <span className="truncate">
                      {userName} · экран <code className="text-black/60">{pathname || "/"}</code>
                    </span>
                  </div>

                  {error && (
                    <div className="rounded-xl bg-[#FFF1F2] px-3.5 py-2 text-xs text-[#BE123C]">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 px-5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submitting ? "Отправляем…" : "Отправить"}
                  </button>
                </form>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
