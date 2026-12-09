import Link from "next/link";
import { Lock } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { isSyntheticEmail } from "@/lib/format";
import { ResendVerification } from "./ResendVerification";

/**
 * Почему контакты закрыты. Объяснение, а не глухой замок: человек должен
 * понимать, что делать, а не гадать, сломалось ли что-то.
 */
export async function ContactsLocked() {
  const user = await getCurrentUser();
  const isSynthetic = isSyntheticEmail(user?.email);

  return (
    <div className="rounded-lg bg-ink-50 border border-ink-200/70 p-3 text-sm">
      <div className="inline-flex items-center gap-1.5 text-ink-900 font-medium mb-1">
        <Lock className="w-4 h-4 text-ink-400" /> Контакты скрыты
      </div>
      {isSynthetic ? (
        <>
          <p className="text-ink-600 mb-2">
            Укажите и подтвердите рабочую почту в профиле — так мы бережём личные
            данные исполнителей от неподтверждённых аккаунтов.
          </p>
          <Link
            href="/profile#email-section"
            className="inline-flex items-center rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
          >
            Указать рабочую почту
          </Link>
        </>
      ) : (
        <>
          <p className="text-ink-600 mb-2">
            Телефон и почта откроются, когда вы подтвердите свою почту — так мы
            бережём личные данные людей от поддельных работодателей.
          </p>
          <ResendVerification compact />
        </>
      )}
    </div>
  );
}
