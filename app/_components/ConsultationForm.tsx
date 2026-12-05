"use client";

import { useState, type FormEvent } from "react";
import { Check, ArrowRight } from "lucide-react";

const VOLUME_OPTIONS = [
  "До 200 смен / мес",
  "200 – 600 смен / мес",
  "600 – 1 500 смен / мес",
  "Сеть отелей / ресторанов (1 500+)",
];

export function ConsultationForm() {
  const [name, setName] = useState("");
  const [hotel, setHotel] = useState("");
  const [contact, setContact] = useState("");
  const [volume, setVolume] = useState(VOLUME_OPTIONS[1]);
  const [comment, setComment] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/consultation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, hotel, contact, volume, comment, website }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || "Не удалось отправить заявку. Попробуйте ещё раз.");
      } else {
        setSent(true);
        setName("");
        setHotel("");
        setContact("");
        setComment("");
      }
    } catch {
      setError("Ошибка соединения. Проверьте интернет и попробуйте снова.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      id="consultation"
      className="rounded-[28px] bg-[#F4F4F5] px-6 py-10 sm:px-10 sm:py-12 lg:px-12"
    >
      <div className="grid lg:grid-cols-[1fr,1.1fr] gap-8 lg:gap-12 items-center">
        {/* Левая колонка: смысл и что будет на консультации */}
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-3xl sm:text-[36px] font-medium tracking-[-0.025em] text-[#111111] leading-[1.15]">
              Консультация по внедрению
            </h2>
            <p className="text-[15px] font-light text-[#555555] leading-relaxed max-w-md">
              Покажем платформу на сценариях отелей, ресторанов и HR-агентств, настроим
              подразделения, интеграцию с 1С и Диадок 5.03 — запуск занимает 1–2 дня.
            </p>
          </div>

          <ul className="space-y-3 text-sm font-light text-[#333333]">
            {[
              "Прозрачность смен, фактических часов и истории работы каждого сотрудника",
              "Контроль чистоты документов (медкнижки, паспорта, допуски СБ) и автоотчёты",
              "Интеграция с 1С, УПД 5.03 для Диадока и единое окно заявок для HR-агентств",
            ].map((point) => (
              <li key={point} className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#EEF2FF] text-[#4F46E5] shrink-0">
                  <Check className="w-3 h-3 stroke-[2.5]" />
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Правая колонка: белая форма заявки */}
        <div className="rounded-[22px] bg-white p-6 sm:p-7 shadow-[0_12px_36px_rgba(0,0,0,0.06)]">
          {sent ? (
            <div className="py-8 text-center space-y-4">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#A3D133] text-[#1A2E05]">
                <Check className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-medium text-[#111111]">Заявка отправлена</h3>
                <p className="text-sm font-light text-[#555555] max-w-xs mx-auto">
                  Мы получили ваш запрос и свяжемся в ближайшее время, чтобы согласовать удобный слот.
                </p>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setSent(false)}
                  className="text-xs font-medium text-[#4F46E5] hover:underline"
                >
                  Отправить ещё одну заявку
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Honeypot */}
              <input
                type="text"
                name="website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                className="hidden"
                aria-hidden="true"
              />

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="consult-name" className="block text-xs font-medium text-black/65 mb-1.5">
                    Ваше имя *
                  </label>
                  <input
                    id="consult-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Анна Соколова"
                    className="input !py-2.5 !text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="consult-hotel" className="block text-xs font-medium text-black/65 mb-1.5">
                    Компания (отель, ресторан или агентство)
                  </label>
                  <input
                    id="consult-hotel"
                    type="text"
                    value={hotel}
                    onChange={(e) => setHotel(e.target.value)}
                    placeholder="Название компании"
                    className="input !py-2.5 !text-sm"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="consult-contact" className="block text-xs font-medium text-black/65 mb-1.5">
                    Телефон или Telegram *
                  </label>
                  <input
                    id="consult-contact"
                    type="text"
                    required
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                    placeholder="+7 999 000-00-00 / @nik"
                    className="input !py-2.5 !text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="consult-volume" className="block text-xs font-medium text-black/65 mb-1.5">
                    Объём смен
                  </label>
                  <select
                    id="consult-volume"
                    value={volume}
                    onChange={(e) => setVolume(e.target.value)}
                    className="input !py-2.5 !text-sm"
                  >
                    {VOLUME_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="consult-comment" className="block text-xs font-medium text-black/65 mb-1.5">
                  Комментарий (опционально)
                </label>
                <textarea
                  id="consult-comment"
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Какие задачи хочется закрыть в первую очередь?"
                  className="input !py-2.5 !text-sm resize-none"
                />
              </div>

              {error && (
                <div className="rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#BE123C]">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-3 px-6 text-sm font-medium hover:bg-[#2A2A2A] transition-all disabled:opacity-50 active:scale-[0.99]"
              >
                {submitting ? "Отправляем…" : "Запросить консультацию"}
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>

              <p className="text-[11px] font-light text-black/40 text-center">
                Заявка уйдёт напрямую команде внедрения Horeca.tech — без спама и холодных звонков.
              </p>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
