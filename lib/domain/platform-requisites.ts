import fs from "fs";
import path from "path";
import QRCode from "qrcode";

/**
 * Банковские реквизиты платформы (отдельный расчётный счёт для расчётов с самозанятыми).
 * Читаются из переменных окружения с безопасными дефолтами ИП Иванова С.И. (АО «ТБанк»).
 */
export interface PlatformBankRequisites {
  legalName: string;
  shortName: string;
  signerName: string;
  inn: string;
  ogrnip: string;
  ogrnipDate: string;
  address: string;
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
    signerName: process.env.PLATFORM_SIGNER_NAME?.trim() || "Иванова С. И.",
    inn: process.env.PLATFORM_INN?.trim() || "310259579703",
    ogrnip: process.env.PLATFORM_OGRNIP?.trim() || "315313000011285",
    ogrnipDate: process.env.PLATFORM_OGRNIP_DATE?.trim() || "30.09.2015",
    address:
      process.env.PLATFORM_ADDRESS?.trim() ||
      "Белгородская обл., Белгородский р-н, пгт Октябрьский",
    accountNumber:
      process.env.TBANK_ACCOUNT_NUMBER?.trim() || "40802810500004754635",
    bankName: process.env.PLATFORM_BANK_NAME?.trim() || "АО «ТБанк»",
    bik: process.env.PLATFORM_BANK_BIK?.trim() || "044525974",
    corrAccount:
      process.env.PLATFORM_BANK_CORR_ACCOUNT?.trim() || "30101810145250000974",
  };
}

let cachedSignatureAssets: { signatureDataUri: string | null; fioDataUri: string | null } | null = null;

/**
 * Читает PNG-факсимиле подписи и рукописного ФИО ИП из `public/assets/` в data URI
 * для мгновенной печати / экспорта PDF без внешних запросов.
 */
export function getPlatformSignatureAssets(): {
  signatureDataUri: string | null;
  fioDataUri: string | null;
} {
  if (cachedSignatureAssets) return cachedSignatureAssets;
  const readPng = (fileName: string): string | null => {
    try {
      const fullPath = path.join(process.cwd(), "public", "assets", fileName);
      const buf = fs.readFileSync(fullPath);
      return `data:image/png;base64,${buf.toString("base64")}`;
    } catch {
      return null;
    }
  };
  cachedSignatureAssets = {
    signatureDataUri: readPng("platform-signature.png"),
    fioDataUri: readPng("platform-fio.png"),
  };
  return cachedSignatureAssets;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanQrValue(s: string): string {
  return s.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Формирует строку платёжного QR-кода по российскому стандарту ГОСТ Р 56042-2014 (ST00012) —
 * точно такой же формат используется в счетах Т-Банк Бизнеса (сканируется в Т-Бизнесе,
 * СберБизнесе, Альфа-Бизнесе, ВТБ, Точке и других российских банках).
 */
export function buildGostPaymentQrPayload(params: {
  req: PlatformBankRequisites;
  amountRub: number;
  purpose: string;
  payerInn?: string | null;
}): string {
  const kopecks = Math.max(0, Math.round(params.amountRub * 100));
  const parts = [
    "ST00012",
    `Name=${cleanQrValue(params.req.legalName)}`,
    `PersonalAcc=${cleanQrValue(params.req.accountNumber)}`,
    `BankName=${cleanQrValue(params.req.bankName)}`,
    `BIC=${cleanQrValue(params.req.bik)}`,
    `CorrespAcc=${cleanQrValue(params.req.corrAccount)}`,
    `PayeeINN=${cleanQrValue(params.req.inn)}`,
  ];
  if (kopecks > 0) {
    parts.push(`Sum=${kopecks}`);
  }
  const cleanPurpose = cleanQrValue(params.purpose).slice(0, 210);
  if (cleanPurpose) {
    parts.push(`Purpose=${cleanPurpose}`);
  }
  const payerInnDigits = (params.payerInn ?? "").replace(/\D/g, "");
  if (payerInnDigits.length === 10 || payerInnDigits.length === 12) {
    parts.push(`PayerINN=${payerInnDigits}`);
  }
  return parts.join("|");
}

/**
 * Генерирует чёткий векторный SVG QR-код для встраивания в печатный счёт (PDF / print).
 */
export async function generatePaymentQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 1,
    width: 148,
    color: { dark: "#111111", light: "#FFFFFF" },
  });
}

/**
 * Шапка счёта по форме Т-Банк Бизнеса:
 * слева — стандартный образец заполнения платёжного поручения,
 * справа — платёжный QR-код (ГОСТ Р 56042-2014) для мгновенной оплаты в приложении банка.
 */
export async function renderTbankInvoiceHeaderHtml(params: {
  req: PlatformBankRequisites;
  amountRub: number;
  purpose: string;
  payerInn?: string | null;
}): Promise<string> {
  const qrPayload = buildGostPaymentQrPayload(params);
  const qrSvg = await generatePaymentQrSvg(qrPayload);
  const { req } = params;

  return `<div style="display:flex;gap:16px;align-items:stretch;margin-bottom:20px;">
    <table style="flex:1;margin:0;font-size:12px;border-collapse:collapse;">
      <tbody>
        <tr>
          <td colspan="2" rowspan="2" style="vertical-align:top;padding:7px 9px;border:1px solid #111;">
            <div style="font-size:10px;color:#666;margin-bottom:3px;">Банк получателя</div>
            <b>${escHtml(req.bankName)}</b>
          </td>
          <td style="width:62px;color:#555;padding:7px 9px;border:1px solid #111;">БИК</td>
          <td style="width:175px;font-variant-numeric:tabular-nums;padding:7px 9px;border:1px solid #111;"><b>${escHtml(req.bik)}</b></td>
        </tr>
        <tr>
          <td style="color:#555;padding:7px 9px;border:1px solid #111;">Сч. №</td>
          <td style="font-variant-numeric:tabular-nums;padding:7px 9px;border:1px solid #111;">${escHtml(req.corrAccount)}</td>
        </tr>
        <tr>
          <td style="width:155px;padding:7px 9px;border:1px solid #111;">ИНН <b>${escHtml(req.inn)}</b></td>
          <td style="padding:7px 9px;border:1px solid #111;">ОГРНИП ${escHtml(req.ogrnip)}</td>
          <td rowspan="2" style="vertical-align:top;color:#555;padding:7px 9px;border:1px solid #111;">Сч. №</td>
          <td rowspan="2" style="vertical-align:top;font-variant-numeric:tabular-nums;padding:7px 9px;border:1px solid #111;"><b>${escHtml(req.accountNumber)}</b></td>
        </tr>
        <tr>
          <td colspan="2" style="vertical-align:top;padding:7px 9px;border:1px solid #111;">
            <div style="font-size:10px;color:#666;margin-bottom:3px;">Получатель</div>
            <b>${escHtml(req.legalName)}</b>
          </td>
        </tr>
      </tbody>
    </table>

    <div style="width:168px;flex-shrink:0;border:1px solid #111;border-radius:8px;padding:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:#fff;">
      <div style="width:136px;height:136px;display:flex;align-items:center;justify-content:center;">${qrSvg}</div>
      <div style="font-size:10px;color:#444;line-height:1.25;margin-top:4px;">
        Оплата по QR в Т-Бизнесе и других банках
      </div>
    </div>
  </div>`;
}
