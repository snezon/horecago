import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";

/**
 * Что осталось сделать после регистрации.
 *
 * Пароль здесь не для красоты: вход по ссылке ломается там, где живут
 * платящие — корпоративная почта режет письма со ссылками. Задав пароль
 * сразу после первого входа, человек больше от почты не зависит.
 */
export function WelcomeChecklist({
  hasPassword,
  needsPhoto,
  hasPhoto,
  nextHref,
  nextLabel,
}: {
  hasPassword: boolean;
  needsPhoto: boolean;
  hasPhoto: boolean;
  nextHref: string;
  nextLabel: string;
}) {
  const items = [
    { done: true, text: "Анкета заполнена" },
    ...(needsPhoto
      ? [{ done: hasPhoto, text: "Загрузите фото — без него отклик не отправится" }]
      : []),
    {
      done: hasPassword,
      text: "Задайте пароль, чтобы входить без письма",
    },
  ];
  const left = items.filter((i) => !i.done).length;

  return (
    <div className="card border-accent-300">
      <h2 className="section-title mb-1">Почти всё</h2>
      <p className="text-sm text-ink-500 mb-4">
        {left === 0
          ? "Всё готово — можно работать."
          : "Осталось пара шагов, они прямо на этой странице."}
      </p>
      <ul className="space-y-2 mb-4">
        {items.map((item) => (
          <li key={item.text} className="flex items-start gap-2 text-sm">
            {item.done ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
            ) : (
              <Circle className="w-4 h-4 text-ink-300 mt-0.5 shrink-0" />
            )}
            <span className={item.done ? "text-ink-500 line-through" : "text-ink-900"}>
              {item.text}
            </span>
          </li>
        ))}
      </ul>
      <Link href={nextHref} className={left === 0 ? "btn-primary" : "btn-secondary"}>
        {nextLabel}
      </Link>
    </div>
  );
}
