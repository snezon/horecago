"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="ru">
      <body className="bg-white text-[#111111] font-sans antialiased">
        <div className="min-h-screen flex items-center justify-center px-4">
          <div className="max-w-md w-full rounded-[24px] border border-black/[0.08] p-7 text-center space-y-4">
            <h1 className="text-xl font-medium">Horeca.tech — временный сбой</h1>
            <p className="text-sm text-black/60">
              Обновите страницу или нажмите кнопку ниже. Если ошибка повторяется — напишите в
              поддержку.
            </p>
            {error.digest && (
              <p className="text-[11px] font-mono text-black/35">Код: {error.digest}</p>
            )}
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs font-medium hover:bg-[#2A2A2A]"
            >
              Обновить страницу
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
