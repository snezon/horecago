import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  MapPin,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { prisma } from "@/lib/db";
import { formatRub, shiftLabel } from "@/lib/datetime";
import { netRateForProvider } from "@/lib/domain/finance";
import { buildFaqJsonLd, safeJsonLd, type FaqEntry } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Подработка в отелях и ресторанах для самозанятых и ИП — свободные смены с автовыплатой",
  description:
    "Как найти официальную подработку на сменах в отелях и ресторанах (горничная, официант, повар, стюард, ресепшн): свободный график, календарь без накладок, автовыплата по СБП сразу после закрытия смены и автоматический чек НПД.",
  alternates: { canonical: "https://horecago.tech/for-workers" },
};

export const dynamic = "force-dynamic";

const WORKER_FAQ: FaqEntry[] = [
  {
    question: "Кто может брать смены на Horeca.tech?",
    answer:
      "Граждане со статусом самозанятого (плательщик НПД), ИП на НПД или ИП. Проверка статуса самозанятого в ФНС проходит автоматически по ИНН при заполнении профиля через Jump.Finance.",
  },
  {
    question: "Когда и куда приходят деньги за отработанную смену?",
    answer:
      "Сразу после того как супервайзер отеля подтверждает фактические часы и закрывает смену, система автоматически отправляет выплату через Jump.Finance по СБП (на телефон и выбранный банк) или на расчётный счёт ИП. Сумма, указанная в карточке смены, — это уже чистая сумма к получению на руки.",
  },
  {
    question: "Нужно ли самостоятельно выбивать чек в приложении «Мой налог»?",
    answer:
      "Нет. При выплате через Jump.Finance чек ФНС «Мой налог» формируется автоматически, а ссылка на готовый чек сразу появляется в вашем разделе «Финансы».",
  },
  {
    question: "Как работают грейды (Новичок, Опытный, Профи)?",
    answer:
      "В профиле вы указываете уровень опыта отдельно по каждой специальности: Новичок (до 1 года), Опытный (1–3 года) или Профи (свыше 3 лет). Например, можно быть Профи как официант и Новичком в хаускипинге. Вы видите все смены в ленте и можете откликаться на смены своего грейда и ниже.",
  },
  {
    question: "Обязательна ли медицинская книжка (ЛМК) для подработки в отеле или ресторане?",
    answer:
      "Требование зависит от конкретной смены и позиции (для кухни, официантов и хаускипинга медкнижка обычно обязательна). В каждой карточке смены заранее указаны требования, а скан ЛМК можно загрузить в профиль один раз.",
  },
  {
    question: "Можно ли совмещать подработку с основной работой или учёбой?",
    answer:
      "Да, вы сами выбираете удобные дни и разовые или многодневные смены. В разделе «Мои смены» работает календарь занятости, который автоматически защищает от случайного отклика на пересекающиеся по времени смены.",
  },
];

const SPECIALTIES = [
  {
    name: "Горничная / Хаускипинг",
    tasks: "Уборка номерного фонда, смена белья, комплектация мини-баров и зон общего пользования",
    medBook: "Как правило, да",
  },
  {
    name: "Официант / Банкетный официант",
    tasks: "Обслуживание завтраков «шведский стол», a la carte, банкетов и конференций",
    medBook: "Да (ЛМК)",
  },
  {
    name: "Повар / Помощник повара",
    tasks: "Заготовки, холодный и горячий цех, линия раздачи и банкетная кухня",
    medBook: "Да (ЛМК)",
  },
  {
    name: "Стюард / Посудомойщик",
    tasks: "Мойка кухонного инвентаря и посуды, поддержание чистоты на кухне и в служебных зонах",
    medBook: "Да (ЛМК)",
  },
  {
    name: "Грузчик / Подсобный рабочий",
    tasks: "Монтаж и демонтаж банкетных залов, разгрузка поставок, перемещение мебели",
    medBook: "Зависит от объекта",
  },
  {
    name: "Администратор / Ресепшн / Хостес",
    tasks: "Встреча гостей, регистрация, помощь в лобби и на мероприятиях отеля",
    medBook: "Зависит от объекта",
  },
];

export default async function ForWorkersPage() {
  const now = new Date();
  const sampleShifts = await prisma.shift
    .findMany({
      where: {
        status: "OPEN",
        visibility: "PUBLIC",
        shiftEnd: { gt: now },
      },
      include: {
        position: { select: { name: true } },
        org: { select: { name: true } },
      },
      orderBy: { shiftStart: "asc" },
      take: 6,
    })
    .catch(() => []);

  return (
    <div className="max-w-[960px] mx-auto px-4 sm:px-6 pb-16 space-y-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildFaqJsonLd(WORKER_FAQ)) }}
      />

      {/* Hero / прямой фактологический ответ */}
      <header className="space-y-4">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
          <Sparkles className="w-3.5 h-3.5" />
          Для самозанятых (НПД) и ИП · Свободный график
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111111]">
          Свободная подработка в отелях и ресторанах с автовыплатой по СБП
        </h1>
        <p className="text-base text-black/70 leading-relaxed">
          На <b>Horeca.tech</b> самозанятые и ИП выбирают разовые или многодневные смены в
          проверенных отелях и ресторанах без привязки к графику. В карточке смены сразу указана{" "}
          <b>чистая сумма на руки</b>, а после закрытия смены супервайзером деньги приходят
          автоматически по СБП через Jump.Finance вместе с чеком ФНС «Мой налог».
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link href="/feed" className="btn-primary !px-6 !py-2.5 text-sm">
            Смотреть открытые смены
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link href="/register?role=WORKER" className="btn-secondary !px-5 !py-2.5 text-sm">
            Зарегистрироваться исполнителем
          </Link>
        </div>
      </header>

      {/* Ключевые преимущества по фактам */}
      <section className="grid sm:grid-cols-3 gap-4">
        <div className="card space-y-2">
          <Wallet className="w-5 h-5 text-[#4F46E5]" />
          <h2 className="font-semibold text-[#111111] text-sm">Автовыплата по СБП и чек НПД</h2>
          <p className="text-xs text-black/65 leading-relaxed">
            Деньги уходят автоматически после закрытия смены супервайзером на ваш телефон по СБП или
            р/с ИП. Чек в «Мой налог» формируется сам.
          </p>
        </div>
        <div className="card space-y-2">
          <Calendar className="w-5 h-5 text-[#4F46E5]" />
          <h2 className="font-semibold text-[#111111] text-sm">Свободный график и календарь</h2>
          <p className="text-xs text-black/65 leading-relaxed">
            Выходите когда удобно: разовые почасовые смены или несколько дней подряд. Раздел «Мои
            смены» следит, чтобы смены не пересекались по времени.
          </p>
        </div>
        <div className="card space-y-2">
          <ShieldCheck className="w-5 h-5 text-[#4F46E5]" />
          <h2 className="font-semibold text-[#111111] text-sm">Прозрачные условия и грейды</h2>
          <p className="text-xs text-black/65 leading-relaxed">
            Сразу видны адрес объекта, требования по медкнижке, грейд (Новичок / Опытный / Профи) и
            точная чистая оплата на руки без скрытых удержаний.
          </p>
        </div>
      </section>

      {/* Таблица специальностей */}
      <section className="card space-y-4">
        <h2 className="text-xl font-bold text-[#111111]">
          Востребованные специальности на сменах в HoReCa
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-black/50 border-b border-black/10">
                <th className="py-2.5 pr-4">Специальность</th>
                <th className="py-2.5 pr-4">Типовые задачи на смене</th>
                <th className="py-2.5">Медкнижка (ЛМК)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] text-black/80">
              {SPECIALTIES.map((sp) => (
                <tr key={sp.name}>
                  <td className="py-3 pr-4 font-medium text-[#111111] whitespace-nowrap">
                    {sp.name}
                  </td>
                  <td className="py-3 pr-4">{sp.tasks}</td>
                  <td className="py-3 whitespace-nowrap text-black/65">{sp.medBook}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Живой блок открытых смен из БД */}
      {sampleShifts.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-xl font-bold text-[#111111]">Актуальные открытые смены сейчас</h2>
            <Link href="/feed" className="text-sm font-medium text-[#4F46E5] hover:underline">
              Все смены в ленте →
            </Link>
          </div>
          <div className="grid sm:grid-cols-2 gap-3.5">
            {sampleShifts.map((s) => (
              <Link
                key={s.id}
                href={`/shift/${s.id}`}
                className="card-interactive block space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="badge-neutral">{s.position.name}</span>
                  <span className="font-bold text-[#111111] tabular-nums">
                    {formatRub(netRateForProvider(s.payment))} ₽
                  </span>
                </div>
                <div className="font-semibold text-[#111111]">{s.title}</div>
                <div className="text-xs text-black/60 space-y-0.5">
                  <div>{shiftLabel(s.shiftStart, s.shiftEnd)}</div>
                  <div className="flex items-center gap-1">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {[s.org?.name, s.city || s.address].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Пошаговый чеклист */}
      <section className="card space-y-4">
        <h2 className="text-xl font-bold text-[#111111]">Как выйти на первую смену</h2>
        <ol className="space-y-2.5 text-sm text-black/75">
          {[
            "Зарегистрируйтесь как исполнитель и заполните профиль: ФИО как в паспорте, ИНН (НПД или ИП), специальности с грейдами и реквизиты СБП.",
            "Пройдите автоматическую проверку статуса НПД в Jump.Finance (занимает несколько секунд после сохранения профиля).",
            "Загрузите фото и документы (паспорт, медкнижку при наличии), чтобы служба безопасности отеля быстро одобрила выход.",
            "Откликнитесь на подходящую смену в разделе «Поиск смен» — после подтверждения она появится в «Моих сменах» с адресом и контактом отеля.",
            "Отработайте смену: после закрытия смены супервайзером деньги автоматически поступят по СБП, а чек НПД сохранится в разделе «Финансы».",
          ].map((step, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#3F6212] shrink-0 mt-0.5" />
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* FAQ */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold text-[#111111]">Частые вопросы исполнителей</h2>
        <div className="space-y-3">
          {WORKER_FAQ.map((item) => (
            <details key={item.question} className="card !p-5" open>
              <summary className="font-semibold text-[#111111] cursor-pointer list-none">
                {item.question}
              </summary>
              <p className="text-sm text-black/70 leading-relaxed mt-2.5">{item.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <div className="rounded-3xl bg-[#F4F4F5] p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#111111]">Готовы выбрать удобную смену?</h2>
          <p className="text-sm text-black/60 mt-1">
            Посмотрите доступные смены в отелях и ресторанах рядом прямо сейчас.
          </p>
        </div>
        <Link href="/feed" className="btn-primary !px-6 !py-2.5 text-sm shrink-0">
          Открыть поиск смен
        </Link>
      </div>
    </div>
  );
}
