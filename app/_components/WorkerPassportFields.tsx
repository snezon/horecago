"use client";

import { useState } from "react";
import { DocumentScannerButton } from "@/app/_components/DocumentScannerButton";
import type { ScannedDocumentFields } from "@/lib/domain/document-ocr";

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
  const [passportSeries, setPassportSeries] = useState(defaultPassportSeries ?? "");
  const [passportNumber, setPassportNumber] = useState(defaultPassportNumber ?? "");
  const [medBookNumber, setMedBookNumber] = useState(defaultMedBookNumber ?? "");
  const [inn, setInn] = useState(defaultInn ?? "");

  const handleScan = (f: ScannedDocumentFields) => {
    if (f.birthDate) setBirthDate(f.birthDate);
    if (f.passportSeries) setPassportSeries(f.passportSeries);
    if (f.passportNumber) setPassportNumber(f.passportNumber);
    if (f.medBookNumber) setMedBookNumber(f.medBookNumber);
    if (f.inn) setInn(f.inn);

    // Если в родительской форме есть поля name / medBookExpiresAt / hasMedBook — обновим их тоже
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
    }
  };

  return (
    <div className="space-y-3">
      <DocumentScannerButton onScanned={handleScan} compact />

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="label">ИНН (самозанятый / Jump)</label>
          <input
            name="inn"
            inputMode="numeric"
            maxLength={12}
            className="input"
            value={inn}
            onChange={(e) => setInn(e.target.value)}
            placeholder="12 цифр (необязательно)"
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

      <div className="grid grid-cols-3 gap-2.5">
        <div>
          <label className="label">Паспорт серия</label>
          <input
            name="passportSeries"
            inputMode="numeric"
            maxLength={4}
            className="input"
            value={passportSeries}
            onChange={(e) => setPassportSeries(e.target.value)}
            placeholder="4512"
          />
        </div>
        <div>
          <label className="label">Паспорт номер</label>
          <input
            name="passportNumber"
            inputMode="numeric"
            maxLength={6}
            className="input"
            value={passportNumber}
            onChange={(e) => setPassportNumber(e.target.value)}
            placeholder="123456"
          />
        </div>
        <div>
          <label className="label">№ медкнижки</label>
          <input
            name="medBookNumber"
            className="input"
            value={medBookNumber}
            onChange={(e) => setMedBookNumber(e.target.value)}
            placeholder="ЛМК"
          />
        </div>
      </div>
    </div>
  );
}
