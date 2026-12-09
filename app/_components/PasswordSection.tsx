import { savePassword, dropPassword, requestPasswordReset } from "@/app/profile/password-actions";

const MESSAGES: Record<string, { text: string; bad?: boolean }> = {
  ok: { text: "Пароль сохранён" },
  removed: { text: "Пароль удалён — вход по ссылке из письма" },
  reset_sent: { text: "Ссылка для сброса пароля отправлена на вашу почту (действует 30 минут)" },
  reset_ready: { text: "Старый пароль сброшен — теперь вы можете задать новый пароль ниже" },
  reset_failed: { text: "Не удалось отправить письмо для сброса пароля. Попробуйте позже.", bad: true },
  reset_need_email: { text: "Сначала привяжите реальную почту в разделе выше", bad: true },
  rate_limited: { text: "Слишком много запросов. Подождите пару минут.", bad: true },
  too_short: { text: "Пароль должен быть не короче 8 символов", bad: true },
  wrong_current: { text: "Текущий пароль неверный", bad: true },
  not_found: { text: "Не удалось сохранить пароль", bad: true },
};

/**
 * Пароль — дополнение к ссылке: он нужен тем, у кого корпоративная почта
 * режет письма со ссылками. Ссылка продолжает работать всегда.
 */
export function PasswordSection({
  hasPassword,
  status,
  returnTo,
}: {
  hasPassword: boolean;
  status?: string;
  returnTo?: "/profile" | "/agency/settings";
}) {
  const message = status ? MESSAGES[status] : undefined;

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="section-title">Пароль</h2>
        <p className="text-sm text-ink-500 mt-1">
          {hasPassword
            ? "Вы входите по паролю. Ссылка из письма тоже работает."
            : "Задайте пароль, чтобы входить без письма. Ссылка продолжит работать."}
        </p>
      </div>

      {message && (
        <p className={`text-sm ${message.bad ? "text-red-600" : "text-emerald-600"}`}>
          {message.text}
        </p>
      )}

      <form action={savePassword} className="space-y-3">
        {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
        {hasPassword && (
          <div>
            <label className="label">Текущий пароль</label>
            <input
              type="password"
              name="current"
              className="input"
              required
              autoComplete="current-password"
            />
          </div>
        )}
        <div>
          <label className="label">
            {hasPassword ? "Новый пароль" : "Придумайте пароль"}
          </label>
          <input
            type="password"
            name="next"
            className="input"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="Не короче 8 символов"
          />
        </div>
        <button className="btn-primary">
          {hasPassword ? "Сменить пароль" : "Задать пароль"}
        </button>
      </form>

      {hasPassword && (
        <div className="space-y-3 pt-3 border-t border-ink-200/70">
          <form
            action={dropPassword}
            className="flex flex-wrap items-end gap-3"
          >
            {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
            <div className="flex-1 min-w-[200px]">
              <label className="label">Удалить пароль</label>
              <input
                type="password"
                name="current"
                className="input"
                required
                placeholder="Текущий пароль"
                autoComplete="current-password"
              />
            </div>
            <button className="btn-secondary">Удалить</button>
          </form>

          <form action={requestPasswordReset} className="flex items-center justify-between gap-3 flex-wrap pt-1">
            {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
            <span className="text-xs text-ink-500">
              Забыли текущий пароль? Отправим одноразовую ссылку для сброса на вашу почту.
            </span>
            <button type="submit" className="text-xs font-medium text-ink-700 hover:text-ink-900 underline underline-offset-2">
              Сбросить пароль по почте
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
