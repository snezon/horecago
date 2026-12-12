import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { HorecaShowcase } from "@/app/_components/HorecaShowcase";
import {
  buildFaqJsonLd,
  buildOrganizationJsonLd,
  buildSoftwareAppJsonLd,
  safeJsonLd,
} from "@/lib/seo";

export const dynamic = "force-dynamic";

const HOME_FAQ = [
  {
    question: "Что такое Horeca.tech и кому подходит платформа?",
    answer:
      "Horeca.tech — специализированная российская платформа (VMS) для отелей, ресторанов, банкетных и кейтеринговых площадок, а также для аккредитованных HR-агентств и свободных исполнителей (самозанятых НПД и ИП). Отели быстро закрывают сменную потребность, а исполнители выбирают свободные смены с автовыплатой по СБП.",
  },
  {
    question: "Как отель оплачивает смены самозанятых и какие документы получает бухгалтерия?",
    answer:
      "Отель пополняет кошелёк по безналичному счёту с QR-кодом Т-Банк Бизнеса. 90% суммы зачисляется в кошелёк на выплаты исполнителям (транзитные средства без НДС), 10% составляет единая агентская комиссия платформы (в т.ч. НДС 5%), на которую автоматически формируется УПД (статус 1, PDF и XML ФНС 5.03). По каждой выплаченной смене автоматически прикрепляется чек ФНС «Мой налог».",
  },
  {
    question: "Как быстро самозанятый исполнитель получает оплату за смену?",
    answer:
      "Сразу после того как супервайзер отеля подтверждает фактические часы и закрывает смену в разделе «Чекин», система автоматически отправляет выплату по СБП или на расчётный счёт через Jump.Finance, а чек НПД формируется автоматически.",
  },
  {
    question: "Можно ли вести на платформе и свои HR-агентства, и самозанятых одновременно?",
    answer:
      "Да. При публикации смены отель выбирает, показать её только аккредитованным HR-агентствам или одновременно агентствам и свободным самозанятым рядом. Для агентств поддерживается постоплата 14–30 дней, загрузка и автосверка УПД (XML/ZIP из Контур.Диадок) и табель для 1С.",
  },
];

export default async function Home({
  searchParams,
}: {
  searchParams?: { landing?: string };
}) {
  if (searchParams?.landing !== "1") {
    const user = await getCurrentUser();
    if (user) {
      if (user.role === "HR") redirect("/hr");
      if (user.role === "AGENCY") redirect("/agency/shifts");
      redirect("/feed");
    }
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildOrganizationJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildSoftwareAppJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildFaqJsonLd(HOME_FAQ)) }}
      />
      <HorecaShowcase />
    </>
  );
}
