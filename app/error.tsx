"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[app/error]", error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full rounded-[24px] bg-white border border-black/[0.08] p-7 text-center space-y-4 shadow-[0_8px_28px_rgba(0,0,0,0.04)]">
        <h1 className="text-xl font-medium text-[#111111]">Произошла ошибка</h1>
        <p className="text-sm font-light text-black/60 leading-relaxed">
          Не удалось загрузить страницу. Попробуйте повторить действие или вернуться на главную.
        </p>
        {error.digest && (
          <p className="text-[11px] font-mono text-black/35">Код: {error.digest}</p>
        )}
        <div className="flex items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
          >
            Попробовать снова
          </button>
          <Link
            href="/"
            className="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
          >
            На главную
          </Link>
        </div>
      </div>
    </div>
  );
}
