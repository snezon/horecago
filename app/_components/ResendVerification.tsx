/**
 * Кнопка повторной отправки подтверждения. Обычная форма, а не запрос из
 * браузера: она работает и без скриптов, и переживает перезагрузку страницы.
 */
export function ResendVerification({ compact }: { compact?: boolean }) {
  return (
    <form action="/api/auth/resend" method="post">
      <button className={compact ? "btn-secondary !py-1 !px-2 text-xs" : "btn-secondary"}>
        Отправить письмо ещё раз
      </button>
    </form>
  );
}
