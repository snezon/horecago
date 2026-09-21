/**
 * Причина отказа человеческими словами.
 *
 * Сырую строку чужого сервера всё равно показываем рядом — именно её клиент
 * понесёт своему системному администратору, — но сама по себе она ничего не
 * объясняет тому, кто просто ждал письмо.
 *
 * Для временных отказов (4.x) возвращаем null: письмо ещё в пути.
 */
export function explainBounce(code: string, diagnostic: string): string | null {
  if (!code.startsWith("5")) return null;

  const text = diagnostic.toLowerCase();
  const says = (...words: string[]) => words.some((w) => text.includes(w));

  if (code.startsWith("5.7") || says("blocked", "security", "policy", "spam", "reject")) {
    if (!says("unknown", "does not exist", "no such user")) {
      return "Почтовый сервер получателя заблокировал письмо по своим правилам безопасности. Так часто настроена корпоративная почта.";
    }
  }

  if (code === "5.1.1" || says("unknown user", "user unknown", "does not exist", "no such user", "recipient address rejected")) {
    return "Такого адреса не существует — проверьте написание.";
  }

  if (code === "5.2.2" || says("quota", "mailbox full", "over quota")) {
    return "Ящик получателя переполнен.";
  }

  return "Почтовый сервер получателя отклонил письмо.";
}
