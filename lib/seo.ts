export const SITE_URL = "https://horecago.tech";
export const SITE_NAME = "Horeca.tech";

export interface FaqEntry {
  question: string;
  answer: string;
}

export function buildOrganizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    alternateName: ["HorecaGo", "Horeca.tech", "horecago.tech"],
    url: SITE_URL,
    logo: `${SITE_URL}/icon-512.png`,
    email: "noreply@horecago.tech",
    description:
      "Российская VMS-платформа и маркетплейс сменного персонала для отелей и ресторанов (HoReCa): самозанятые НПД, ИП и аккредитованные HR-агентства, чекин, проверка СБ и медкнижек, автовыплаты по СБП, УПД ФНС 5.03 и табель 1С.",
    areaServed: {
      "@type": "Country",
      name: "Россия",
    },
    knowsAbout: [
      "Сменный персонал для отелей и ресторанов",
      "Привлечение самозанятых НПД в HoReCa",
      "Экстрастафф и аутсорсинг гостиничного персонала",
      "Автовыплаты самозанятым через Jump.Finance по СБП",
      "Электронный документооборот УПД ФНС 5.03 и табель 1С",
    ],
  };
}

export function buildSoftwareAppJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, iOS, Android",
    url: SITE_URL,
    inLanguage: "ru-RU",
    description:
      "VMS-система для управления сменным персоналом в отелях и ресторанах: заявки по грейдам, чекин, допуски СБ, автовыплаты самозанятым по СБП с чеками ФНС и сверка УПД 5.03.",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "RUB",
      description:
        "Бесплатное подключение и 0% при пополнении депозита; комиссия платформы 5% (включая эквайринг) удерживается при выплате исполнителям и HR-агентствам.",
    },
  };
}

export function buildFaqJsonLd(items: FaqEntry[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}

export function buildJobPostingJsonLd(params: {
  id: string;
  title: string;
  description: string;
  positionName: string;
  employerName: string;
  city: string | null;
  address: string;
  netPaymentRub: number;
  shiftStart: Date;
  shiftEnd: Date;
  createdAt: Date;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: `${params.title} (${params.positionName})`,
    description:
      params.description ||
      `Смена ${params.positionName} в ${params.employerName}. Официальная оплата на руки ${params.netPaymentRub} ₽ с автовыплатой по СБП и автоматическим чеком НПД.`,
    identifier: {
      "@type": "PropertyValue",
      name: SITE_NAME,
      value: params.id,
    },
    datePosted: params.createdAt.toISOString(),
    validThrough: params.shiftEnd.toISOString(),
    employmentType: "TEMPORARY",
    hiringOrganization: {
      "@type": "Organization",
      name: params.employerName,
      sameAs: SITE_URL,
    },
    jobLocation: {
      "@type": "Place",
      address: {
        "@type": "PostalAddress",
        addressLocality: params.city || "Россия",
        streetAddress: params.address,
        addressCountry: "RU",
      },
    },
    baseSalary:
      params.netPaymentRub > 0
        ? {
            "@type": "MonetaryAmount",
            currency: "RUB",
            value: {
              "@type": "QuantitativeValue",
              value: params.netPaymentRub,
              unitText: "DAY",
            },
          }
        : undefined,
    directApply: true,
    url: `${SITE_URL}/shift/${params.id}`,
  };
}

/** Безопасная сериализация JSON-LD для вставки в `<script type="application/ld+json">`. */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
