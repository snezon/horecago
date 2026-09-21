import { Lock } from "lucide-react";
import { ResendVerification } from "./ResendVerification";

/**
 * Почему контакты закрыты. Объяснение, а не глухой замок: человек должен
 * понимать, что делать, а не гадать, сломалось ли что-то.
 */
export function ContactsLocked() {
  return (
    <div className="rounded-lg bg-ink-50 border border-ink-200/70 p-3 text-sm">
      <div className="inline-flex items-center gap-1.5 text-ink-900 font-medium mb-1">
        <Lock className="w-4 h-4 text-ink-400" /> Контакты скрыты
      </div>
      <p className="text-ink-600 mb-2">
        Телефон и почта откроются, когда вы подтвердите свою почту — так мы
        бережём личные данные людей от поддельных работодателей.
      </p>
      <ResendVerification compact />
    </div>
  );
}
