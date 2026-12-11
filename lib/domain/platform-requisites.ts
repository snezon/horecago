/**
 * Банковские реквизиты платформы Horeca.tech (отдельный расчётный счёт для агентских расчётов).
 * Читаются из переменных окружения с безопасными дефолтами ИП Иванова С.И. (АО «ТБанк»).
 */
export interface PlatformBankRequisites {
  legalName: string;
  shortName: string;
  inn: string;
  ogrnip: string;
  accountNumber: string;
  bankName: string;
  bik: string;
  corrAccount: string;
}

export function getPlatformBankRequisites(): PlatformBankRequisites {
  return {
    legalName:
      process.env.PLATFORM_LEGAL_NAME?.trim() ||
      "ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ ИВАНОВА СНЕЖАНА ИГОРЕВНА",
    shortName:
      process.env.PLATFORM_SHORT_NAME?.trim() || "ИП Иванова Снежана Игоревна",
    inn: process.env.PLATFORM_INN?.trim() || "310259579703",
    ogrnip: process.env.PLATFORM_OGRNIP?.trim() || "315313000011285",
    accountNumber:
      process.env.TBANK_ACCOUNT_NUMBER?.trim() || "40802810500004754635",
    bankName: process.env.PLATFORM_BANK_NAME?.trim() || "АО «ТБанк»",
    bik: process.env.PLATFORM_BANK_BIK?.trim() || "044525974",
    corrAccount:
      process.env.PLATFORM_BANK_CORR_ACCOUNT?.trim() || "30101810145250000974",
  };
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Стандартный российский блок «Образец заполнения платёжного поручения»
 * для печатных B2B-счетов отелей (1С / клиент-банк).
 */
export function renderBankRequisitesTableHtml(req: PlatformBankRequisites): string {
  return `<table style="margin-top:0;margin-bottom:18px;font-size:12px;">
    <tbody>
      <tr>
        <td colspan="2" rowspan="2" style="vertical-align:top;">
          <div style="font-size:10px;color:#666;margin-bottom:3px;">Банк получателя</div>
          <b>${escHtml(req.bankName)}</b>
        </td>
        <td style="width:70px;color:#555;">БИК</td>
        <td style="width:185px;font-variant-numeric:tabular-nums;"><b>${escHtml(req.bik)}</b></td>
      </tr>
      <tr>
        <td style="color:#555;">Сч. №</td>
        <td style="font-variant-numeric:tabular-nums;">${escHtml(req.corrAccount)}</td>
      </tr>
      <tr>
        <td style="width:170px;">ИНН <b>${escHtml(req.inn)}</b></td>
        <td>ОГРНИП ${escHtml(req.ogrnip)}</td>
        <td rowspan="2" style="vertical-align:top;color:#555;">Сч. №</td>
        <td rowspan="2" style="vertical-align:top;font-variant-numeric:tabular-nums;"><b>${escHtml(req.accountNumber)}</b></td>
      </tr>
      <tr>
        <td colspan="2" style="vertical-align:top;">
          <div style="font-size:10px;color:#666;margin-bottom:3px;">Получатель</div>
          <b>${escHtml(req.legalName)}</b>
        </td>
      </tr>
    </tbody>
  </table>`;
}
