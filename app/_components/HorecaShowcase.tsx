"use client";

import Link from "next/link";
import { ConsultationForm } from "./ConsultationForm";
import { MapPin, ArrowUp, FileText, Sparkles, Check } from "lucide-react";

export function HorecaShowcase() {
  return (
    <div className="max-w-[1220px] mx-auto px-5 sm:px-8 space-y-20 pb-20">
      {/* Лёгкий, воздушный верхний заголовок для всей отрасли HoReCa */}
      <section className="pt-10 sm:pt-14 text-center max-w-3xl mx-auto space-y-6">
        <h1 className="text-4xl sm:text-[52px] font-medium tracking-[-0.03em] text-[#111111] leading-[1.08]">
          Посменный персонал для отелей и ресторанов
        </h1>
        <p className="text-lg sm:text-xl font-light text-[#555555] max-w-2xl mx-auto leading-relaxed">
          Прозрачный учёт смен, чистота сотрудников по документам, автоотчёты и интеграция с
          Диадок и 1С — в единой системе для заказчиков и HR-агентств.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2 flex-wrap">
          <Link
            href="/login"
            className="inline-flex items-center justify-center px-8 py-3.5 rounded-full bg-[#111111] text-white text-[15px] font-medium hover:bg-[#2A2A2A] transition-all active:scale-[0.98]"
          >
            Войти
          </Link>
          <Link
            href="#consultation"
            className="inline-flex items-center justify-center px-8 py-3.5 rounded-full bg-[#F4F4F5] text-[#111111] text-[15px] font-medium hover:bg-[#E9E9EC] transition-all"
          >
            Запросить внедрение
          </Link>
        </div>
      </section>

      {/* Ряд 1: 3 фирменные монолитные карточки #F4F4F5 */}
      <section id="modules" className="grid lg:grid-cols-3 gap-6 items-stretch">
        {/* Карточка 1: Планирование и прозрачность смен */}
        <MonolithCard
          title="Планирование смен"
          desc="Прозрачный график смен по подразделениям и грейдам. Понятные условия для заказчиков и подключённых HR-партнёров."
          href="/login"
        >
          <div className="relative h-[250px] w-full flex items-center justify-center select-none">
            <div className="absolute left-2 top-3 w-[138px] bg-white rounded-2xl p-3.5 shadow-[0_12px_30px_rgba(0,0,0,0.07)] transition-transform duration-300 group-hover:-translate-y-1">
              <div className="flex justify-end mb-2">
                <span className="w-6 h-6 rounded-full bg-[#3F3DF5] text-white text-[10px] flex items-center justify-center font-semibold">
                  1
                </span>
              </div>
              <div className="text-[10px] text-black/45 font-medium">#1</div>
              <div className="text-sm font-semibold text-[#111] leading-tight mt-0.5">
                Запрос смены
              </div>
              <div className="mt-5 text-[10px] text-black/40 border-b border-black/10 pb-1">
                Ресторан · Повар
              </div>
            </div>

            <div className="absolute left-[88px] top-[52px] w-[144px] bg-gradient-to-br from-[#4B49F7] to-[#2F2CE0] text-white rounded-2xl p-3.5 shadow-[0_16px_36px_rgba(63,61,245,0.32)] transition-transform duration-300 group-hover:-translate-y-2 z-10">
              <div className="flex justify-end mb-2">
                <span className="w-6 h-6 rounded-full bg-white text-[#3F3DF5] flex items-center justify-center">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="text-[10px] text-white/70">#2</div>
              <div className="text-sm font-semibold leading-tight mt-0.5">
                Подбор людей
              </div>
              <div className="text-[10px] text-white/75 mt-3 mb-1.5">HR-партнёры в работе</div>
              <div className="h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div className="h-full w-3/4 rounded-full bg-[#B7E835]" />
              </div>
            </div>

            <div className="absolute right-2 bottom-2 w-[148px] bg-gradient-to-br from-[#E4E3FF] to-[#C8C6FF] rounded-2xl p-3.5 shadow-[0_14px_30px_rgba(79,70,229,0.16)] transition-transform duration-300 group-hover:translate-y-1 z-20">
              <div className="text-[10px] text-[#3730A3] font-medium">#3</div>
              <div className="text-sm font-semibold text-[#111] leading-tight mt-0.5">
                График закрыт
              </div>
              <div className="text-[10px] text-black/55 mt-0.5">Все допуски проверены</div>
              <div className="mt-3 bg-white/80 rounded-xl p-2 text-center space-y-1.5">
                <div className="text-[10px] font-medium text-[#111]">Пн – Вс · 14 смен</div>
                <div className="inline-block px-3 py-0.5 rounded-full bg-[#111] text-white text-[10px] font-medium">
                  Подтвердить
                </div>
              </div>
            </div>
          </div>
        </MonolithCard>

        {/* Карточка 2: Чекин и история смен */}
        <MonolithCard
          title="История смен и чекин"
          desc="Фиксация прихода и ухода на объекте, фактические часы, оценки супервайзеров и полная история выходов по каждому сотруднику."
          href="/login"
        >
          <div className="relative h-[250px] w-full rounded-2xl bg-[#EEF2FA] overflow-hidden shadow-[0_10px_30px_rgba(0,0,0,0.06)] transition-transform duration-300 group-hover:-translate-y-1">
            <div
              className="absolute inset-0 opacity-60"
              style={{
                backgroundImage:
                  "linear-gradient(to right, #FFFFFF 2px, transparent 2px), linear-gradient(to bottom, #FFFFFF 2px, transparent 2px)",
                backgroundSize: "34px 34px",
              }}
            />

            <div className="relative z-10 m-3 inline-flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-lg shadow-sm text-[10px] text-black/70">
              <MapPin className="w-3 h-3 text-[#4F46E5]" />
              <span><b>Объект</b> · геозона 150 м</span>
            </div>

            <div className="absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 w-32 h-32 rounded-full bg-[#6366F1]/12 border border-[#6366F1]/40 flex items-center justify-center">
              <div className="w-8 h-8 rounded-full bg-[#4F46E5] text-white flex items-center justify-center shadow-md">
                <MapPin className="w-4 h-4" />
              </div>
            </div>

            <div className="absolute right-8 top-14 w-5 h-5 rounded-full bg-[#A3D133] border-2 border-white shadow-sm" />

            <div className="absolute bottom-3 left-3 right-3 bg-white rounded-xl p-3 shadow-[0_8px_24px_rgba(0,0,0,0.09)] text-left space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#111]">
                <span className="w-4 h-4 rounded-full bg-[#ECFCCB] text-[#3F6212] inline-flex items-center justify-center text-[10px]">
                  ✓
                </span>
                Смена подтверждена в табель
              </div>
              <div className="text-[10px] font-light text-black/60 leading-snug">
                Мария Козлова · 11 ч факт · оценка ★ 5.0. Данные сразу учтены в истории и отчёте.
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <span className="px-2 py-0.5 rounded bg-[#ECFCCB] text-[#3F6212] text-[9px] font-medium">
                  11 ч подтверждено
                </span>
                <span className="px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] text-[9px] font-medium">
                  В историю смен
                </span>
              </div>
            </div>
          </div>
        </MonolithCard>

        {/* Карточка 3: Чистота сотрудников по документам */}
        <MonolithCard
          title="Документы и допуск СБ"
          desc="Чистота персонала по документам: паспорта, сроки действия медкнижек, ИНН и единая карточка допуска по каждому сотруднику."
          href="/login"
        >
          <div className="w-full bg-white rounded-2xl p-4 shadow-[0_12px_32px_rgba(0,0,0,0.07)] text-left transition-transform duration-300 group-hover:-translate-y-1">
            <div className="flex items-center justify-between mb-3 pb-2 border-b border-black/[0.06]">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111]">
                <FileText className="w-3.5 h-3.5 text-black/50" />
                Реестр допусков
              </span>
              <span className="text-[10px] text-[#4F46E5] font-medium">Автоконтроль сроков</span>
            </div>

            <div className="grid grid-cols-[1.3fr,1fr,0.9fr,0.9fr] text-[9px] text-black/40 pb-1.5">
              <span>Сотрудник</span>
              <span>Статус СБ</span>
              <span className="text-center">Паспорт</span>
              <span className="text-center">Медкнижка</span>
            </div>

            <div className="divide-y divide-black/[0.05] text-[10px]">
              {[
                { name: "Иван Смирнов", st: "Допущен", dot: "bg-[#84CC16]", d1: "ok", d2: "ok" },
                { name: "Мария Козлова", st: "Допущен", dot: "bg-[#84CC16]", d1: "ok", d2: "exp" },
                { name: "Артём Новиков", st: "Проверка", dot: "bg-[#F59E0B]", d1: "warn", d2: "ok" },
                { name: "Ольга Петрова", st: "Допущен", dot: "bg-[#84CC16]", d1: "ok", d2: "ok" },
              ].map((r) => (
                <div key={r.name} className="py-2 grid grid-cols-[1.3fr,1fr,0.9fr,0.9fr] items-center gap-1">
                  <span className="font-medium text-[#111] truncate">{r.name}</span>
                  <span className="inline-flex items-center gap-1 text-[9px] text-black/65 truncate">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${r.dot}`} />
                    {r.st}
                  </span>
                  <div className="flex justify-center">
                    <DocPill state={r.d1} />
                  </div>
                  <div className="flex justify-center">
                    <DocPill state={r.d2} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </MonolithCard>
      </section>

      {/* Ряд 2: Интеграции, автоотчёты и контур для HR-агентств */}
      <section id="operations" className="grid lg:grid-cols-3 gap-6 items-stretch">
        {/* Карточка 4: Интеграции с Диадок и 1С */}
        <MonolithCard
          title="Диадок и 1С"
          desc="Закрытие периода без ручной сверки в таблицах. Авторасчёт часов по подразделениям, реестр для 1С и готовый УПД 5.03 в Диадок."
          href="/login"
        >
          <div className="w-full bg-white rounded-2xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.07)] text-left transition-transform duration-300 group-hover:-translate-y-1">
            <div className="bg-[#5250F7] text-white px-3.5 py-2 grid grid-cols-[1.5fr,0.7fr,0.9fr] text-[10px] font-medium">
              <span>Подразделение</span>
              <span className="text-right">Часы</span>
              <span className="text-right">Итого с НДС</span>
            </div>
            <div className="divide-y divide-black/[0.05] text-[11px] px-3.5">
              {[
                { dept: "Ресторан · Зал", h: "154 ч", sum: "127 758 ₽" },
                { dept: "Кухня и мойка", h: "132 ч", sum: "109 507 ₽" },
                { dept: "Хаускипинг", h: "168 ч", sum: "139 372 ₽" },
                { dept: "Служба банкетов", h: "44 ч", sum: "36 502 ₽" },
              ].map((row) => (
                <div key={row.dept} className="py-2.5 grid grid-cols-[1.5fr,0.7fr,0.9fr] items-center">
                  <span className="font-medium text-[#111] truncate">{row.dept}</span>
                  <span className="text-right text-black/55 tabular-nums">{row.h}</span>
                  <span className="text-right font-semibold text-[#111] tabular-nums">{row.sum}</span>
                </div>
              ))}
            </div>
          </div>
        </MonolithCard>

        {/* Карточка 5: Автоотчёты и прозрачность */}
        <MonolithCard
          title="Автоотчёты и прозрачность"
          desc="Мгновенная сводка по подразделениям, фактическим часам, бюджету и сверка входящих УПД без потери дней на переписки."
          href="/login"
        >
          <div className="w-full space-y-3 text-left transition-transform duration-300 group-hover:-translate-y-1">
            <div className="bg-white rounded-2xl p-4 shadow-[0_10px_28px_rgba(0,0,0,0.06)] space-y-3">
              <div className="text-xs text-[#111] leading-relaxed">
                Сводный автоотчёт по закрытым сменам и загрузке подразделений за месяц
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#3F6212] bg-[#ECFCCB] px-2.5 py-0.5 rounded-full">
                  498 ч · 100% подтверждено
                </span>
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#4F46E5] text-white text-[10px] font-medium">
                  Отчёт <ArrowUp className="w-3 h-3" />
                </span>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 shadow-[0_10px_28px_rgba(0,0,0,0.06)] space-y-3">
              <div className="text-xs text-[#111] leading-relaxed">
                Автосверка входящего УПД 5.03 из Диадока с табелем заказчика
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#3F6212]">
                  <Check className="w-3.5 h-3.5" /> Расхождений нет
                </span>
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#4F46E5] text-white text-[10px] font-medium">
                  Сверить <ArrowUp className="w-3 h-3" />
                </span>
              </div>
            </div>
          </div>
        </MonolithCard>

        {/* Карточка 6: Для HR-агентств (дружелюбная, партнёрская формулировка) */}
        <MonolithCard
          title="Для HR-агентств"
          desc="Заявки на сменный персонал от заказчиков — отелей и ресторанов. База сотрудников, прозрачные начисления и быстрое закрытие УПД."
          href="/register?role=AGENCY"
        >
          <div className="w-full bg-white rounded-2xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.07)] text-left transition-transform duration-300 group-hover:-translate-y-1">
            <div className="bg-[#5250F7] text-white px-3.5 py-2 grid grid-cols-[1.5fr,0.7fr,0.75fr] text-[10px] font-medium">
              <span>Заказчик</span>
              <span className="text-center">Смена</span>
              <span className="text-right">Статус</span>
            </div>
            <div className="divide-y divide-black/[0.05] text-[11px] px-3.5">
              {[
                { name: "Отель · Банкеты", need: "4 чел", status: "Открыта", ok: true },
                { name: "Ресторан · Зал", need: "2 чел", status: "Открыта", ok: true },
                { name: "Отель · Хаускипинг", need: "5 чел", status: "Набор", ok: true },
                { name: "Кейтеринг · Кухня", need: "3 чел", status: "УПД готов", ok: false },
              ].map((req) => (
                <div key={req.name} className="py-2.5 grid grid-cols-[1.5fr,0.7fr,0.75fr] items-center">
                  <span className="font-medium text-[#111] truncate">{req.name}</span>
                  <span className="text-center text-black/55 tabular-nums">{req.need}</span>
                  <span className="text-right">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        req.ok
                          ? "bg-[#EEF2FF] text-[#4338CA]"
                          : "bg-[#ECFCCB] text-[#3F6212]"
                      }`}
                    >
                      {req.status}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </MonolithCard>
      </section>

      {/* Форма заявки на консультацию по внедрению (уходит в Telegram) */}
      <ConsultationForm />
    </div>
  );
}

function MonolithCard({
  title,
  desc,
  href,
  children,
}: {
  title: string;
  desc: string;
  href: string;
  children: React.ReactNode;
}) {
  return (
    <div className="group rounded-[28px] bg-[#F4F4F5] px-6 sm:px-7 pt-9 pb-7 flex flex-col justify-between items-center text-center transition-colors duration-200 hover:bg-[#EFEFF2]">
      <div className="space-y-4 mb-8">
        <h2 className="text-2xl font-medium tracking-[-0.02em] text-[#111111]">{title}</h2>
        <p className="text-[15px] font-light text-[#555555] leading-relaxed max-w-[300px] mx-auto">
          {desc}
        </p>
        <div className="pt-2">
          <Link
            href={href}
            className="inline-flex items-center justify-center px-7 py-2.5 rounded-full bg-[#111111] text-white text-sm font-medium hover:bg-[#2A2A2A] transition-all active:scale-[0.98]"
          >
            Открыть
          </Link>
        </div>
      </div>

      <div className="w-full">{children}</div>
    </div>
  );
}

function DocPill({ state }: { state: string }) {
  if (state === "ok") {
    return (
      <span className="inline-flex items-center justify-center w-12 h-5 rounded bg-[#A3D133] text-white text-[9px] font-semibold">
        ОК
      </span>
    );
  }
  if (state === "exp") {
    return (
      <span className="inline-flex items-center justify-center px-1.5 h-5 rounded bg-[#FBCFE8] text-[#9D174D] text-[8px] font-medium">
        Истекает
      </span>
    );
  }
  if (state === "warn") {
    return (
      <span className="inline-flex items-center justify-center w-12 h-5 rounded bg-[#F59E0B] text-white text-[9px] font-semibold">
        Проверка
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center w-12 h-5 rounded border border-dashed border-black/15 text-black/30 text-[10px]">
      +
    </span>
  );
}
