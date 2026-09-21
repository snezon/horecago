import { Paperclip } from "lucide-react";

/** Схема прохода и инструкции. Соискателю они нужны до смены, а не после найма. */
export function ShiftFileList({
  files,
}: {
  files: { id: string; filename: string; url: string }[];
}) {
  if (files.length === 0) return null;

  return (
    <div className="border-t border-ink-200/70 pt-6">
      <h2 className="section-title mb-3">Файлы</h2>
      <ul className="space-y-2">
        {files.map((f) => (
          <li key={f.id}>
            <a
              href={f.url}
              className="inline-flex items-center gap-2 text-sm text-ink-700 hover:text-ink-900 underline"
            >
              <Paperclip className="w-4 h-4 text-ink-400" />
              {f.filename}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
