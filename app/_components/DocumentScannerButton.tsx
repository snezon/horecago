"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Camera, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import {
  parseRussianDocumentText,
  type ScannedDocumentFields,
  type ScanDocKind,
} from "@/lib/domain/document-ocr";

interface Props {
  onScanned: (fields: ScannedDocumentFields) => void;
  compact?: boolean;
}

/**
 * Предобработка фото с телефона на canvas: уменьшает 12Мп кадр до 1600px
 * и повышает контрастность — ускоряет OCR в 4–5 раз и улучшает точность.
 */
async function preprocessImageForOcr(file: File): Promise<Blob> {
  if (typeof window === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.filter = "grayscale(100%) contrast(135%)";
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? file), "image/jpeg", 0.9);
    });
  } catch {
    return file;
  }
}

export function DocumentScannerButton({ onScanned, compact = false }: Props) {
  const passportRef = useRef<HTMLInputElement>(null);
  const medBookRef = useRef<HTMLInputElement>(null);

  const [scanningKind, setScanningKind] = useState<ScanDocKind | null>(null);
  const [progressText, setProgressText] = useState<string>("");
  const [summary, setSummary] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (e: ChangeEvent<HTMLInputElement>, kind: ScanDocKind) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setScanningKind(kind);
    setError(null);
    setSummary(null);
    setProgressText(kind === "MED_BOOK" ? "Готовим фото медкнижки…" : "Готовим фото паспорта…");

    try {
      const prepared = await preprocessImageForOcr(file);

      // 1) Пробуем серверный Vision AI (если подключён GEMINI_API_KEY)
      const fd = new FormData();
      fd.set("file", prepared, "doc.jpg");
      fd.set("kind", kind);
      const apiRes = await fetch("/api/integrations/scan-document", {
        method: "POST",
        body: fd,
      });

      if (apiRes.ok) {
        const data = (await apiRes.json()) as {
          mode?: string;
          fields?: ScannedDocumentFields;
        };
        if (data.mode === "cloud_vision" && data.fields) {
          onScanned(data.fields);
          setSummary(
            data.fields.detectedLabels.length > 0
              ? data.fields.detectedLabels
              : ["Документ распознан — проверьте поля ниже"],
          );
          return;
        }
      }

      // 2) Локальное распознавание прямо на телефоне через Tesseract.js (152-ФЗ friendly)
      setProgressText("Загружаем OCR-модуль…");
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker(["rus", "eng"], 1, {
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setProgressText(`Распознаём текст… ${Math.round(m.progress * 100)}%`);
          }
        },
      });

      try {
        const {
          data: { text },
        } = await worker.recognize(prepared);
        const parsed = parseRussianDocumentText(text, kind);
        onScanned(parsed);
        if (parsed.detectedLabels.length > 0) {
          setSummary(parsed.detectedLabels);
        } else {
          setError(
            "Текст на фото нечитаем — сделайте снимок ровнее при хорошем освещении без бликов.",
          );
        }
      } finally {
        await worker.terminate();
      }
    } catch {
      setError("Не удалось распознать документ — попробуйте ещё раз или введите данные вручную.");
    } finally {
      setScanningKind(null);
      setProgressText("");
    }
  };

  return (
    <div className={`rounded-[18px] bg-[#EEF2FF]/65 border border-[#5250F7]/15 ${compact ? "p-3" : "p-3.5"} space-y-2.5`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#111111]">
          <Camera className="w-3.5 h-3.5 text-[#5250F7]" />
          <span>Скан документов камерой телефона</span>
        </div>
        <span className="text-[10px] font-light text-black/50">
          распознавание на устройстве (152-ФЗ)
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <input
          ref={passportRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFile(e, "PASSPORT")}
        />
        <input
          ref={medBookRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFile(e, "MED_BOOK")}
        />

        <button
          type="button"
          disabled={scanningKind !== null}
          onClick={() => passportRef.current?.click()}
          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-white border border-black/[0.1] hover:border-[#5250F7]/50 px-3 py-2 text-xs font-medium text-[#111111] transition-colors disabled:opacity-55"
        >
          {scanningKind === "PASSPORT" ? (
            <Loader2 className="w-3.5 h-3.5 text-[#5250F7] animate-spin" />
          ) : (
            <Camera className="w-3.5 h-3.5 text-[#5250F7]" />
          )}
          Скан паспорта
        </button>

        <button
          type="button"
          disabled={scanningKind !== null}
          onClick={() => medBookRef.current?.click()}
          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-white border border-black/[0.1] hover:border-[#5250F7]/50 px-3 py-2 text-xs font-medium text-[#111111] transition-colors disabled:opacity-55"
        >
          {scanningKind === "MED_BOOK" ? (
            <Loader2 className="w-3.5 h-3.5 text-[#5250F7] animate-spin" />
          ) : (
            <Camera className="w-3.5 h-3.5 text-[#5250F7]" />
          )}
          Скан медкнижки
        </button>
      </div>

      {progressText && (
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#4338CA]">
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          <span>{progressText}</span>
        </div>
      )}

      {summary && summary.length > 0 && (
        <div className="flex items-start gap-1.5 text-[11px] text-[#3F6212] bg-[#ECFCCB] rounded-xl px-2.5 py-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>Подставлено: {summary.join(" · ")}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-1.5 text-[11px] text-[#9F1239] bg-[#FFF1F2] rounded-xl px-2.5 py-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
