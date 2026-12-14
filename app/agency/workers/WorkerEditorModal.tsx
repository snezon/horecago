"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText, Mail, Paperclip, Trash2, Upload, UserPlus } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { SbStatusBadge, sbStateFromClearance } from "@/components/ui/StatusBadge";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { CitySelect } from "@/app/_components/CitySelect";
import { WorkerLookupBar } from "@/app/_components/WorkerLookupBar";
import { DocumentScannerButton } from "@/app/_components/DocumentScannerButton";
import { ResendVerification } from "@/app/_components/ResendVerification";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { formatRuPhone, nextRuPhoneValue } from "@/app/_components/PhoneInput";
import { formatPassportFull, isSyntheticEmail } from "@/lib/format";
import type { WorkerLookupResult } from "@/lib/domain/worker-lookup";
import type { ScannedDocumentFields } from "@/lib/domain/document-ocr";
import {
  addAgencyWorker,
  deleteAgencyWorkerDocument,
  removeAgencyWorker,
  updateAgencyWorker,
} from "./actions";
import { sendWorkerInvites } from "../actions";
import type { AgencyWorkerRow } from "./types";

interface Props {
  open: boolean;
  editingWorker: AgencyWorkerRow | null;
  positions: { id: number; name: string }[];
  canSendInvites: boolean;
  userEmail: string;
  hasSyntheticEmail: boolean;
  modalError?: string;
  onClearModalError: () => void;
  onClose: () => void;
  onSubmitting: () => void;
}

export function WorkerEditorModal({
  open,
  editingWorker,
  positions,
  canSendInvites,
  userEmail,
  hasSyntheticEmail,
  modalError,
  onClearModalError,
  onClose,
  onSubmitting,
}: Props) {
  const [addMode, setAddMode] = useState<"quick" | "invite">("quick");
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formInn, setFormInn] = useState("");
  const [formBirthDate, setFormBirthDate] = useState("");
  const [formCity, setFormCity] = useState("Москва");
  const [formHomeAddress, setFormHomeAddress] = useState("");
  const [formHomeLat, setFormHomeLat] = useState<number | null>(null);
  const [formHomeLng, setFormHomeLng] = useState<number | null>(null);
  const [formMetro, setFormMetro] = useState("");
  const [formPositionIds, setFormPositionIds] = useState<number[]>([]);
  const [formPassportFull, setFormPassportFull] = useState("");
  const [formMedBookNumber, setFormMedBookNumber] = useState("");
  const [formHasMedBook, setFormHasMedBook] = useState(true);
  const [formTaxStatus, setFormTaxStatus] = useState<"NPD" | "GPH_TK" | "IP" | "IP_NPD">("NPD");
  const [formNpdStatus, setFormNpdStatus] = useState("");
  const [formJumpId, setFormJumpId] = useState("");
  const [justScanned, setJustScanned] = useState<Record<string, boolean>>({});
  const [uploadDocKind, setUploadDocKind] = useState<"PASSPORT" | "MED_BOOK" | "OTHER">("PASSPORT");

  const editingWorkerId = editingWorker?.id ?? null;

  // Зависим только от `open` и стабильного `editingWorkerId`, чтобы при ошибке валидации
  // серверный ререндер с новой ссылкой на объект не сбрасывал введённые поля.
  useEffect(() => {
    if (!open) return;
    setAddMode("quick");
    setJustScanned({});
    if (editingWorker) {
      setFormName(editingWorker.name);
      setFormPhone(editingWorker.phone ? formatRuPhone(editingWorker.phone) : "");
      setFormEmail(isSyntheticEmail(editingWorker.email) ? "" : editingWorker.email);
      setFormInn(editingWorker.inn ?? "");
      setFormBirthDate(editingWorker.birthDate ?? "");
      setFormCity(editingWorker.city ?? "Москва");
      setFormHomeAddress(editingWorker.homeAddress ?? "");
      setFormHomeLat(editingWorker.homeLat ?? null);
      setFormHomeLng(editingWorker.homeLng ?? null);
      setFormMetro(editingWorker.metro ?? "");
      setFormPositionIds(
        editingWorker.skillIds.length > 0
          ? editingWorker.skillIds
          : editingWorker.primaryPositionId
            ? [editingWorker.primaryPositionId]
            : [],
      );
      setFormPassportFull(
        formatPassportFull(
          `${editingWorker.passportSeries ?? ""}${editingWorker.passportNumber ?? ""}`,
        ),
      );
      setFormMedBookNumber(editingWorker.medBookNumber ?? "");
      setFormHasMedBook(editingWorker.hasMedBook);
      setFormTaxStatus(editingWorker.taxStatus ?? "NPD");
      setFormNpdStatus(editingWorker.npdStatus ?? "");
      setFormJumpId("");
    } else {
      setFormName("");
      setFormPhone("");
      setFormEmail("");
      setFormInn("");
      setFormBirthDate("");
      setFormCity("Москва");
      setFormHomeAddress("");
      setFormHomeLat(null);
      setFormHomeLng(null);
      setFormMetro("");
      setFormPositionIds([]);
      setFormPassportFull("");
      setFormMedBookNumber("");
      setFormTaxStatus("NPD");
      setFormHasMedBook(true);
      setFormNpdStatus("");
      setFormJumpId("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingWorkerId]);

  const togglePositionId = (id: number) => {
    setFormPositionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const applyLookup = (res: WorkerLookupResult) => {
    const f = res.fields;
    if (f.name) setFormName(f.name);
    if (f.phone) setFormPhone(formatRuPhone(f.phone));
    if (f.inn) setFormInn(f.inn);
    if (f.birthDate) setFormBirthDate(f.birthDate);
    if (f.city) setFormCity(f.city);
    if (f.homeAddress) setFormHomeAddress(f.homeAddress);
    if (f.homeLat !== null) setFormHomeLat(f.homeLat);
    if (f.homeLng !== null) setFormHomeLng(f.homeLng);
    if (f.metro) setFormMetro(f.metro);
    if (f.positionId) {
      setFormPositionIds((prev) =>
        prev.includes(f.positionId!) ? prev : [...prev, f.positionId!],
      );
    }
    if (f.passportSeries || f.passportNumber) {
      setFormPassportFull(
        formatPassportFull(`${f.passportSeries ?? ""}${f.passportNumber ?? ""}`),
      );
    }
    if (f.medBookNumber) setFormMedBookNumber(f.medBookNumber);
    if (f.hasMedBook !== null) setFormHasMedBook(f.hasMedBook);
    if (f.npdStatus && f.npdStatus !== "UNKNOWN") setFormNpdStatus(f.npdStatus);
    if (f.jumpContractorId) setFormJumpId(f.jumpContractorId);
  };

  const applyScannedDoc = (f: ScannedDocumentFields) => {
    const filled: Record<string, boolean> = {};
    if (f.fullName) {
      setFormName(f.fullName);
      filled.name = true;
    }
    if (f.birthDate) {
      setFormBirthDate(f.birthDate);
      filled.birthDate = true;
    }
    if (f.passportSeries || f.passportNumber) {
      setFormPassportFull(
        formatPassportFull(`${f.passportSeries ?? ""}${f.passportNumber ?? ""}`),
      );
      filled.passport = true;
    }
    if (f.medBookNumber) {
      setFormMedBookNumber(f.medBookNumber);
      setFormHasMedBook(true);
      filled.medBook = true;
    }
    if (f.inn) {
      setFormInn(f.inn);
      filled.inn = true;
    }
    if (f.homeAddress) {
      setFormHomeAddress(f.homeAddress);
      filled.address = true;
    }
    setJustScanned(filled);
    setTimeout(() => setJustScanned({}), 4000);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      title={editingWorkerId ? "Редактировать сотрудника" : "Добавить сотрудника"}
      subtitle={
        editingWorkerId
          ? "Обновите контакты, должности, адрес проживания, паспорт, ИНН или медкнижку."
          : "Добавьте сотрудника в базу по фото паспорта/медкнижки или отправьте приглашение на email."
      }
    >
      {modalError && (
        <div className="rounded-2xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-[#111111] leading-relaxed">
          {modalError}
        </div>
      )}
      {!editingWorkerId && (
        <div className="flex items-center gap-5 border-b border-black/[0.08]">
          <button
            type="button"
            onClick={() => {
              onClearModalError();
              setAddMode("quick");
            }}
            className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
              addMode === "quick"
                ? "border-[#111111] text-[#111111] font-medium"
                : "border-transparent text-black/45 hover:text-[#111111]"
            }`}
          >
            Добавить в базу
          </button>
          <button
            type="button"
            onClick={() => {
              onClearModalError();
              setAddMode("invite");
            }}
            className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
              addMode === "invite"
                ? "border-[#111111] text-[#111111] font-medium"
                : "border-transparent text-black/45 hover:text-[#111111]"
            }`}
          >
            Пригласить по email
          </button>
        </div>
      )}

      {addMode === "quick" || editingWorkerId ? (
        <>
          <form
            action={editingWorkerId ? updateAgencyWorker : addAgencyWorker}
            onSubmit={onSubmitting}
            className="space-y-4"
          >
            {editingWorkerId && <input type="hidden" name="workerId" value={editingWorkerId} />}
            <input type="hidden" name="npdStatus" value={formNpdStatus} />
            <input type="hidden" name="jumpContractorId" value={formJumpId} />
            <input type="hidden" name="metro" value={formMetro} />
            <input type="hidden" name="positionsSubmitted" value="1" />
            {formPositionIds.map((pid) => (
              <input key={pid} type="hidden" name="positionIds" value={String(pid)} />
            ))}
            <input
              type="hidden"
              name="passportSeries"
              value={formPassportFull.replace(/\D/g, "").slice(0, 4)}
            />
            <input
              type="hidden"
              name="passportNumber"
              value={formPassportFull.replace(/\D/g, "").slice(4, 10)}
            />

            {editingWorker && (
              <div className="rounded-2xl bg-[#FAFAFB] border border-black/[0.07] p-3.5 space-y-2">
                <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                  Допуск СБ по отелям
                </div>
                {editingWorker.clearances.length === 0 ? (
                  <div className="text-xs font-light text-black/55">
                    Ещё не проходил проверку СБ. Статус появится автоматически после подачи на смену
                    в отель.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {editingWorker.clearances.map((c, idx) => (
                      <div
                        key={`${c.orgName}-${idx}`}
                        className="rounded-xl bg-white border border-black/[0.06] px-3 py-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#111111] truncate">
                            {c.orgName}
                          </span>
                          <SbStatusBadge
                            state={sbStateFromClearance(c.sbStatus, c.listStatus)}
                            size="xs"
                          />
                        </div>
                        {c.sbReason && (c.sbStatus === "REVISION" || c.sbStatus === "REJECTED") && (
                          <div className="text-[11px] text-black/65">
                            <span className="font-medium">Причина:</span> {c.sbReason}
                            {c.sbStatus === "REVISION" && (
                              <span className="text-black/45"> — исправьте и подайте повторно</span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <DocumentScannerButton onScanned={applyScannedDoc} />

            <div className="space-y-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                1. Паспорт и медкнижка
              </div>
              <div>
                <label className="block text-xs font-medium text-black/65 mb-1">ФИО *</label>
                <input
                  name="name"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Иванов Алексей Сергеевич"
                  className={`input !text-sm transition-all ${
                    justScanned.name ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                  }`}
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1">
                    Паспорт (серия и номер)
                  </label>
                  <input
                    inputMode="numeric"
                    maxLength={11}
                    value={formPassportFull}
                    onChange={(e) => setFormPassportFull(formatPassportFull(e.target.value))}
                    placeholder="4512 123456"
                    className={`input !text-sm transition-all ${
                      justScanned.passport ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1">
                    Дата рождения
                  </label>
                  <input
                    name="birthDate"
                    type="date"
                    value={formBirthDate}
                    onChange={(e) => setFormBirthDate(e.target.value)}
                    className={`input !text-sm transition-all ${
                      justScanned.birthDate ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                    }`}
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1">
                    № медкнижки (ЛМК)
                  </label>
                  <input
                    name="medBookNumber"
                    value={formMedBookNumber}
                    onChange={(e) => setFormMedBookNumber(e.target.value)}
                    placeholder="Номер бланка"
                    className={`input !text-sm transition-all ${
                      justScanned.medBook ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                    }`}
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-black/75 pb-2.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    name="hasMedBook"
                    checked={formHasMedBook}
                    onChange={(e) => setFormHasMedBook(e.target.checked)}
                  />
                  Медкнижка действует
                </label>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                  2. Тип оформления и ИНН
                </span>
                {formNpdStatus === "ACTIVE" && formTaxStatus !== "GPH_TK" && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#ECFCCB] text-[#3F6212]">
                    НПД активен
                  </span>
                )}
              </div>
              <input type="hidden" name="taxStatus" value={formTaxStatus} />
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { value: "NPD" as const, label: "Самозанятый (СЗ)" },
                    { value: "GPH_TK" as const, label: "ГПХ / ТК" },
                    { value: "IP" as const, label: "ИП" },
                  ]
                ).map((opt) => {
                  const active =
                    formTaxStatus === opt.value ||
                    (opt.value === "NPD" && formTaxStatus === "IP_NPD");
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setFormTaxStatus(opt.value)}
                      className={`rounded-xl px-3 py-2 text-xs font-medium border transition-colors ${
                        active
                          ? "bg-[#111111] text-white border-[#111111]"
                          : "bg-white text-black/70 border-black/15 hover:bg-[#F4F4F5]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <WorkerLookupBar
                inn={formInn}
                phone={formPhone}
                onInnChange={setFormInn}
                onLookupResult={applyLookup}
                innOnly
              />
            </div>

            <div className="space-y-3 pt-2 border-t border-black/[0.06]">
              <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                3. Контакты и проживание
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1">Телефон *</label>
                  <input
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    required
                    value={formPhone}
                    onChange={(e) => setFormPhone((prev) => nextRuPhoneValue(prev, e.target.value))}
                    placeholder="+7 (926) 000-00-00"
                    className="input !text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-black/65 mb-1">
                    Email (для письма и согласия ПДн)
                  </label>
                  <input
                    name="email"
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="ivan@example.com"
                    className="input !text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-black/65 mb-1">Город</label>
                <CitySelect
                  name="city"
                  label={null}
                  value={formCity}
                  onCityChange={setFormCity}
                  inputClassName="input !text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-black/65 mb-1">
                  Адрес места жительства (для подбора ближайших смен)
                </label>
                <AddressAutocomplete
                  city={formCity}
                  value={formHomeAddress}
                  lat={formHomeLat}
                  lng={formHomeLng}
                  onSelectAddress={(item) => {
                    setFormHomeAddress(item.address);
                    if (item.city) setFormCity(item.city);
                    if (item.metro) setFormMetro(item.metro);
                    setFormHomeLat(item.lat);
                    setFormHomeLng(item.lng);
                  }}
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-black/[0.06]">
              <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                4. Должности (можно выбрать несколько)
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 rounded-2xl bg-[#F4F4F5]/70 border border-black/[0.06]">
                {positions.map((p) => {
                  const active = formPositionIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePositionId(p.id)}
                      className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? "bg-[#111111] text-white border-[#111111]"
                          : "bg-white text-black/70 border-black/[0.1] hover:border-black/30"
                      }`}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <SubmitButton
              pendingLabel="Сохраняем…"
              className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55"
            >
              <UserPlus className="w-4 h-4" />
              {editingWorkerId ? "Сохранить изменения" : "Сохранить сотрудника"}
            </SubmitButton>
          </form>

          {editingWorker && editingWorkerId && (
            <div className="space-y-3 pt-3 border-t border-black/[0.08]">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-black/50">
                  <Paperclip className="w-3.5 h-3.5 text-[#5250F7]" />
                  <span>5. Сканы документов (для СБ отеля)</span>
                </div>
                <span className="text-[11px] text-black/45 tabular-nums">
                  {editingWorker.documents.length} файл(ов)
                </span>
              </div>

              {editingWorker.documents.length > 0 ? (
                <ul className="space-y-1.5">
                  {editingWorker.documents.map((doc) => {
                    const kindLabel =
                      doc.kind === "PASSPORT"
                        ? "Паспорт"
                        : doc.kind === "MED_BOOK"
                          ? "Медкнижка"
                          : "Документ";
                    return (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[#F4F4F5]/80 px-3 py-2 text-xs"
                      >
                        <a
                          href={doc.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 min-w-0 text-[#111111] hover:text-[#4F46E5] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 shrink-0 text-[#5250F7]" />
                          <span className="font-medium shrink-0">{kindLabel}</span>
                          <span className="text-black/55 truncate">{doc.filename}</span>
                          {doc.expiresAtLabel && (
                            <span className="text-[11px] text-black/45 shrink-0">
                              до {doc.expiresAtLabel}
                            </span>
                          )}
                        </a>
                        <ConfirmForm
                          action={deleteAgencyWorkerDocument}
                          hiddenFields={{ docId: doc.id }}
                          confirmMessage={`Удалить скан «${doc.filename}»?`}
                          onConfirmed={onSubmitting}
                          buttonLabel="Удалить"
                          pendingLabel="Удаляем…"
                          buttonClassName="text-[11px] text-black/45 hover:text-[#BE123C] shrink-0"
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-black/50">
                  Сканы ещё не прикреплены. Загрузите фото/PDF паспорта или медкнижки — они сразу появятся в очереди СБ отеля.
                </p>
              )}

              <form
                action="/api/documents"
                method="post"
                encType="multipart/form-data"
                onSubmit={onSubmitting}
                className="rounded-2xl bg-[#FAFAFC] border border-black/[0.07] p-3 space-y-2.5"
              >
                <input type="hidden" name="workerId" value={editingWorkerId} />
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-black/60 mb-1">
                      Тип документа
                    </label>
                    <select
                      name="kind"
                      value={uploadDocKind}
                      onChange={(e) =>
                        setUploadDocKind(e.target.value as "PASSPORT" | "MED_BOOK" | "OTHER")
                      }
                      className="input !text-xs !py-2"
                    >
                      <option value="PASSPORT">Паспорт</option>
                      <option value="MED_BOOK">Медкнижка (ЛМК)</option>
                      <option value="OTHER">Другой документ</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-black/60 mb-1">
                      Срок действия{uploadDocKind === "MED_BOOK" ? " *" : " (опц.)"}
                    </label>
                    <input
                      name="expiresAt"
                      type="date"
                      required={uploadDocKind === "MED_BOOK"}
                      className="input !text-xs !py-2"
                    />
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    name="file"
                    type="file"
                    accept="image/*,.pdf"
                    required
                    className="block w-full text-xs text-black/65 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-medium file:bg-[#111111] file:text-white hover:file:bg-[#2A2A2A] cursor-pointer"
                  />
                  <SubmitButton
                    pendingLabel="Загружаем…"
                    className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#5250F7] hover:bg-[#4338CA] text-white px-4 py-2 text-xs font-medium transition-colors shrink-0 disabled:opacity-55"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Загрузить скан
                  </SubmitButton>
                </div>
              </form>
            </div>
          )}

          {editingWorkerId && (
            <ConfirmForm
              action={removeAgencyWorker}
              confirmMessage={`Удалить сотрудника «${formName || "сотрудника"}» из базы агентства?`}
              hiddenFields={{ workerId: editingWorkerId }}
              onConfirmed={onSubmitting}
              formClassName="pt-2 border-t border-black/[0.06]"
              buttonClassName="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[#BE123C]/25 text-[#BE123C] hover:bg-[#FFF1F2] py-2 text-xs font-medium transition-colors"
              buttonLabel={
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  Удалить сотрудника из базы
                </>
              }
              pendingLabel="Удаляем…"
            />
          )}
        </>
      ) : !canSendInvites ? (
        <div className="rounded-2xl bg-[#F4F4F5] p-4 space-y-3 text-sm">
          <div className="font-medium text-[#111111]">
            Сначала подтвердите почту агентства
          </div>
          {hasSyntheticEmail ? (
            <>
              <p className="text-xs font-light text-black/65 leading-relaxed">
                Чтобы отправлять приглашения сотрудникам по email, укажите и подтвердите рабочую
                электронную почту в разделе «Профиль».
              </p>
              <Link
                href="/profile#email-section"
                className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
              >
                Указать рабочую почту
              </Link>
            </>
          ) : (
            <>
              <p className="text-xs font-light text-black/65 leading-relaxed">
                Мы отправляем письма сотрудникам только с подтверждённых аккаунтов. Перейдите по
                ссылке из письма, отправленного на <b className="font-medium text-[#111111]">{userEmail}</b>,
                или запросите письмо ещё раз.
              </p>
              <ResendVerification compact />
            </>
          )}
        </div>
      ) : (
        <form action={sendWorkerInvites} onSubmit={onSubmitting} className="space-y-4">
          <div className="rounded-2xl bg-[#EEF2FF]/70 border border-[#4F46E5]/15 px-3.5 py-3 text-xs text-[#111111] leading-relaxed">
            Отправьте приглашение — сотрудник самостоятельно заполнит ФИО, телефон, должности,
            паспорт, медкнижку и подтвердит согласие на работу с вашим агентством (152-ФЗ).
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Email-адреса сотрудников (по одному в строке)
            </label>
            <textarea
              name="emails"
              rows={5}
              required
              placeholder={"ivan@example.com\nmaria@example.com"}
              className="input !text-sm resize-none"
            />
          </div>
          <SubmitButton
            pendingLabel="Отправляем…"
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55"
          >
            <Mail className="w-4 h-4" />
            Отправить приглашения
          </SubmitButton>
        </form>
      )}
    </Modal>
  );
}
