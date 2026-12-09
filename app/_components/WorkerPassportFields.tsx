"use client";

import { useState } from "react";
import { DocumentScannerButton } from "@/app/_components/DocumentScannerButton";
import type { ScannedDocumentFields } from "@/lib/domain/document-ocr";

function formatPassport(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}

interface Props {
  defaultBirthDate?: string | null;
  defaultPassportSeries?: string | null;
  defaultPassportNumber?: string | null;
  defaultMedBookNumber?: string | null;
  defaultInn?: string | null;
}

export function WorkerPassportFields({
  defaultBirthDate = "",
  defaultPassportSeries = "",
  defaultPassportNumber = "",
  defaultMedBookNumber = "",
  defaultInn = "",
}: Props) {
  const [birthDate, setBirthDate] = useState(defaultBirthDate ?? "");
  const [passportFull, setPassportFull] = useState(() =>
    formatPassport(`${defaultPassportSeries ?? ""}${defaultPassportNumber ?? ""}`),
  );
  const [medBookNumber, setMedBookNumber] = useState(defaultMedBookNumber ?? "");
  const [inn, setInn] = useState(defaultInn ?? "");

  const passportDigits = passportFull.replace(/\D/g, "");
  const passportSeries = passportDigits.slice(0, 4);
  const passportNumber = passportDigits.slice(4, 10);

  const handleScan = (f: ScannedDocumentFields) => {
    if (f.birthDate) setBirthDate(f.birthDate);
    if (f.passportSeries || f.passportNumber) {
      setPassportFull(formatPassport(`${f.passportSeries ?? ""}${f.passportNumber ?? ""}`));
    }
    if (f.medBookNumber) setMedBookNumber(f.medBookNumber);
    if (f.inn) setInn(f.inn);

    if (typeof document !== "undefined") {
      if (f.fullName) {
        const nameInput = document.querySelector<HTMLInputElement>('input[name="name"]');
        if (nameInput && (!nameInput.value.trim() || nameInput.value.includes("|"))) {
          nameInput.value = f.fullName;
        }
      }
      if (f.medBookExpiresAt) {
        const expInput = document.querySelector<HTMLInputElement>('input[name="medBookExpiresAt"]');
        if (expInput) expInput.value = f.medBookExpiresAt;
      }
      if (f.medBookNumber || f.medBookExpiresAt) {
        const cb = document.querySelector<HTMLInputElement>('input[name="hasMedBook"]');
        if (cb) cb.checked = true;
      }
      if (f.homeAddress) {
        const addrInput = document.querySelector<HTMLInputElement>('input[name="homeAddress"]');
        if (addrInput) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(addrInput, f.homeAddress);
          addrInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
  };

  return (
    <div className="space-y-3">
      <DocumentScannerButton onScanned={handleScan} compact />

      <input type="hidden" name="passportSeries" value={passportSeries} />
      <input type="hidden" name="passportNumber" value={passportNumber} />

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="label">Паспорт (серия и номер)</label>
          <input
            inputMode="numeric"
            maxLength={11}
            className="input"
            value={passportFull}
            onChange={(e) => setPassportFull(formatPassport(e.target.value))}
            placeholder="4512 123456"
          />
        </div>
        <div>
          <label className="label">Дата рождения</label>
          <input
            name="birthDate"
            type="date"
            className="input"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
          />
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="label">ИНН (самозанятый / Jump)</label>
          <input
            name="inn"
            inputMode="numeric"
            maxLength={12}
            className="input"
            value={inn}
            onChange={(e) => setInn(e.target.value.replace(/\D/g, "").slice(0, 12))}
            placeholder="12 цифр (необязательно)"
          />
        </div>
        <div>
          <label className="label">№ медкнижки (ЛМК)</label>
          <input
            name="medBookNumber"
            className="input"
            value={medBookNumber}
            onChange={(e) => setMedBookNumber(e.target.value)}
            placeholder="Номер бланка"
          />
        </div>
      </div>
    </div>
  );
}
