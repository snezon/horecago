import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCode2,
  ShieldCheck,
  Wallet,
  Clock,
} from "lucide-react";
import { buildFaqJsonLd, safeJsonLd, type FaqEntry } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Сменный персонал для отелей и ресторанов: самозанятые НПД и HR-агентства",
  description:
    "Как отелю и ресторану официально привлекать сменный персонал (экстрастафф) в России: самозанятые НПД с автовыплатами по СБП и чеками ФНС, сверка УПД 5.03 с HR-агентствами, контроль СБ и выгрузка табеля в 1С.",
  alternates: { canonical: "https://horecago.tech/for-hotels" },
};

const HOTEL_FAQ: FaqEntry[] = [
  {
    question: "Как легально оформлять самозанятых на смены в отель без риска переквалификации?",
    answer:
      "Для снижения налоговых рисков самозанятые привлекаются на разовые или пиковые смены (экстрастафф) через агентскую платформу с проверкой актуального статуса НПД в ФНС до выхода на смену и автоматическим формированием официального чека «Мой налог» по каждой закрытой смене. В Horeca.tech проверка статуса НПД и выпуск чеков выполняются автоматически через Jump.Finance.",
  },
  {
    question: "Как устроена оплата и какие закрывающие документы получает бухгалтерия отеля?",
    answer:
      "По самозанятым отель пополняет кошелёк по безналичному счёту с QR-кодом (форма Т-Банк Бизнеса): 90% суммы зачисляется в кошелёк как транзитные средства на выплаты исполнителям (без НДС), а 10% — единое агентское вознаграждение платформы (включая НДС 5%), на которое после пополнения сразу формируется УПД (статус 1, PDF и XML ФНС 5.03). По каждой закрытой смене прикрепляется чек ФНС НПД. По HR-агентствам расчёты идут с отсрочкой 14–30 дней и сверкой УПД XML/ZIP из Контур.Диадок.",
  },
  {
    question: "Как быстро можно закрыть срочную потребность (экстрастафф) на банкет или пиковую загрузку?",
    answer:
      "Заявки, опубликованные менее чем за 72 часа до старта, автоматически помечаются как срочный экстрастафф и мгновенно отправляются аккредитованным HR-агентствам отеля и свободным проверенным исполнителям рядом по геолокации и требуемому грейду (Новичок, Опытный или Профи).",
  },
  {
    question: "Что делать, если сотрудник вышел на смену и ушёл раньше положенного времени?",
    answer:
      "В разделе «Чекин» супервайзер может закрыть смену как на полные плановые часы, так и по фактическому времени ухода (кнопка «Закрыть по факту» или ручной ввод времени). Сумма к выплате исполнителю и в табель 1С пересчитывается пропорционально подтверждённым часам.",
  },
  {
    question: "Как проверяются паспорта и медкнижки кандидатов перед выходом на объект?",
    answer:
      "Служба безопасности (СБ) отеля получает отдельный доступ к разделу «Допуски» с журналом аудита по 152-ФЗ: видит сканы паспорта и ЛМК, контролирует срок действия медкнижки и выставляет статус допуска или чёрного списка до начала смены.",
  },
  {
    question: "Поддерживается ли выгрузка табеля в 1С и сверка УПД с Контур.Диадок?",
    answer:
      "Да. Подтверждённые супервайзерами часы группируются по подразделениям (ЦФО: Хаускипинг, F&B, Кухня, Ресепшн и др.) и выгружаются в 1С, а входящие XML или ZIP-архивы УПД от HR-агентств из Диадока автоматически сверяются с фактическим табелем отеля.",
  },
];

export default function ForHotelsPage() {
  return (
    <div className="max-w-[960px] mx-auto px-4 sm:px-6 pb-16 space-y-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildFaqJsonLd(HOTEL_FAQ)) }}
      />

      {/* Hero / прямой фактологический ответ */}
      <header className="space-y-4">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
          <Building2 className="w-3.5 h-3.5" />
          Руководство для отелей, ресторанов и банкетных служб
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111111]">
          Сменный персонал для отелей и ресторанов: как работать с самозанятыми и HR-агентствами официально
        </h1>
        <p className="text-base text-black/70 leading-relaxed">
          <b>Horeca.tech</b> — специализированная VMS-платформа (Vendor Management System) для
          индустрии гостеприимства. В одном контуре отель публикует смены по грейдам, проверяет
          кандидатов через службу безопасности, отмечает фактический приход и уход на объекте,
          автоматически рассчитывается с самозанятыми через Jump.Finance (с чеками ФНС НПД) и
          сверяет УПД 5.03 с HR-агентствами.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link href="/register?role=HR" className="btn-primary !px-6 !py-2.5 text-sm">
            Подключить отель бесплатно
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link href="/#consultation" className="btn-secondary !px-5 !py-2.5 text-sm">
            Запросить консультацию
          </Link>
        </div>
      </header>

      {/* Сравнительная таблица моделей привлечения */}
      <section className="card space-y-4">
        <h2 className="text-xl font-bold text-[#111111]">
          Сравнение способов закрытия смен в отеле и ресторане
        </h2>
        <p className="text-sm text-black/60">
          Оптимальная операционная модель для отеля — комбинировать базовый штат с гибким выводом
          самозанятых и аккредитованных HR-агентств под пиковые загрузки, банкеты и сезонность.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-black/50 border-b border-black/10">
                <th className="py-2.5 pr-4">Параметр</th>
                <th className="py-2.5 pr-4">Самозанятые / ИП в Horeca.tech</th>
                <th className="py-2.5 pr-4">HR-агентства в Horeca.tech</th>
                <th className="py-2.5">Обычные джоб-борды</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] text-black/80">
              <tr>
                <td className="py-3 pr-4 font-medium text-[#111111]">Скорость вывода</td>
                <td className="py-3 pr-4">От нескольких часов (экстрастафф &lt; 72 ч)</td>
                <td className="py-3 pr-4">1–3 дня под массовый вывод бригад</td>
                <td className="py-3">1–3 недели на подбор и оформление</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-[#111111]">Контроль прихода и часов</td>
                <td className="py-3 pr-4">Чекин и закрытие по факту супервайзером</td>
                <td className="py-3 pr-4">Единый чекин и табель по ЦФО</td>
                <td className="py-3">Нет (ручные таблицы Excel)</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-[#111111]">Проверка СБ и медкнижек</td>
                <td className="py-3 pr-4">Кабинет СБ «Допуски», аудит 152-ФЗ</td>
                <td className="py-3 pr-4">Загрузка сканов агентством + проверка СБ</td>
                <td className="py-3">Вручную в мессенджерах</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-[#111111]">Документы бухгалтерии</td>
                <td className="py-3 pr-4">Счёт с QR, УПД 5.03 (НДС 5%) на комиссию, чеки ФНС НПД</td>
                <td className="py-3 pr-4">Сверка УПД XML/ZIP из Диадок, табель 1С</td>
                <td className="py-3">Не формируются</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-[#111111]">Порядок оплаты</td>
                <td className="py-3 pr-4">Пополнение кошелька, автовыплата по СБП после чекаута</td>
                <td className="py-3 pr-4">Постоплата 14–30 дней / факторинг</td>
                <td className="py-3">Зарплата + ~30% страховых взносов</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Ключевые модули и финансовая схема */}
      <section className="grid sm:grid-cols-2 gap-4">
        <div className="card space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
            <Wallet className="w-4 h-4 text-[#4F46E5]" />
            Прозрачная модель 90 / 10 без доплат сверху
          </div>
          <p className="text-sm text-black/65 leading-relaxed">
            Отель оплачивает ровно указанную ставку смены. При пополнении кошелька по счёту с
            QR-кодом Т-Банк Бизнеса <b>90%</b> зачисляется на выплаты самозанятым (транзит без НДС),
            а <b>10%</b> составляет единая комиссия платформы (в т.ч. НДС 5%), закрываемая УПД.
            Банковскую комиссию за переводы по СБП платформа оплачивает из своей комиссии.
          </p>
        </div>

        <div className="card space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
            <FileCode2 className="w-4 h-4 text-[#4F46E5]" />
            УПД ФНС 5.03 (Диадок) и табель для 1С
          </div>
          <p className="text-sm text-black/65 leading-relaxed">
            После зачисления пополнения по выписке банка (автоматическая проверка каждую минуту)
            формируется готовый УПД в PDF и XML 5.03 (КНД 1115131). Входящие УПД от HR-агентств
            (XML или ZIP-архив) автоматически сверяются с подтверждёнными часами супервайзеров по
            подразделениям (ЦФО).
          </p>
        </div>

        <div className="card space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
            <Clock className="w-4 h-4 text-[#4F46E5]" />
            Чекин, досрочное закрытие и контроль переработок
          </div>
          <p className="text-sm text-black/65 leading-relaxed">
            При старте смены супервайзер и управляющий получают напоминание отметить приход.
            Смену можно закрыть на полные часы или по факту ухода — перед подтверждением система
            показывает точную сумму списания с кошелька отеля.
          </p>
        </div>

        <div className="card space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
            <ShieldCheck className="w-4 h-4 text-[#4F46E5]" />
            Грейды и ролевой доступ команды отеля
          </div>
          <p className="text-sm text-black/65 leading-relaxed">
            В одном аккаунте отеля работают Управляющий, HR, Супервайзеры конкретных служб
            (Хаускипинг, F&amp;B, Кухня) и Служба безопасности. Для каждой смены задаётся
            минимальный грейд: <b>Новичок (до 1 года)</b>, <b>Опытный (1–3 года)</b> или{" "}
            <b>Профи (3+ лет)</b>.
          </p>
        </div>
      </section>

      {/* Пошаговый запуск */}
      <section className="card space-y-4">
        <h2 className="text-xl font-bold text-[#111111]">Как подключить отель за 10 минут</h2>
        <ol className="space-y-2.5 text-sm text-black/75">
          {[
            "Зарегистрируйтесь как отель и заполните реквизиты компании (ИНН, КПП, адрес объекта и контакты для исполнителей).",
            "Пригласите команду по email или ссылке — раздайте права супервайзерам подразделений и службе безопасности.",
            "Опубликуйте первую смену: выберите специальность, грейд, ставку и кому показать заявку (агентствам и/или самозанятым).",
            "Пополните кошелёк по счёту с QR-кодом Т-Банка для автовыплат самозанятым (зачисление 1–5 минут, УПД формируется сразу).",
            "Отметьте приход и закройте смену в «Чекине» — исполнитель сразу получит выплату по СБП, а бухгалтерия увидит чек НПД и табель 1С.",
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
        <h2 className="text-xl font-bold text-[#111111]">Частые вопросы отелей и бухгалтерии</h2>
        <div className="space-y-3">
          {HOTEL_FAQ.map((item) => (
            <details key={item.question} className="card !p-5 group" open>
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
          <h2 className="text-lg font-bold text-[#111111]">Нужен сменный персонал в отель или ресторан?</h2>
          <p className="text-sm text-black/60 mt-1">
            Подключение бесплатное — комиссия удерживается только с фактически проведённых смен.
          </p>
        </div>
        <Link href="/register?role=HR" className="btn-primary !px-6 !py-2.5 text-sm shrink-0">
          Создать аккаунт отеля
        </Link>
      </div>
    </div>
  );
}
