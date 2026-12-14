import { isMedBookExpired } from "@/lib/domain/med-book";

type AccessProfile = {
  hasMedBook: boolean;
  medBookExpiresAt: Date | null;
  isRussianCitizen: boolean | null;
  hasWorkPermit: boolean;
};

/**
 * Допуск работника глазами заказчика: медкнижка, гражданство и разрешение.
 * Это отметки со слов самого работника — площадка их не проверяет.
 *
 * Про допуск к работе показываем ровно одно состояние из четырёх, а не две
 * независимые галочки: серое «разрешение» рядом с гражданином РФ читалось как
 * «разрешения нет», хотя ему оно не нужно вовсе.
 *
 * Просроченная медкнижка показывается красной, а не исчезает: «была, но
 * истекла» и «нет вообще» — разные истории для того, кто ищет замену.
 */
export function AccessBadges({
  profile,
  className = "",
}: {
  profile: AccessProfile | null | undefined;
  className?: string;
}) {
  if (!profile) return null;

  const expired = isMedBookExpired(profile.medBookExpiresAt, new Date());
  const until = profile.medBookExpiresAt?.toLocaleDateString("ru-RU");

  const permit =
    profile.isRussianCitizen === true
      ? { text: "Гражданин РФ", className: "badge-success" }
      : profile.isRussianCitizen === false
        ? profile.hasWorkPermit
          ? { text: "Есть разрешение на работу", className: "badge-success" }
          : { text: "Разрешения на работу нет", className: "badge-muted" }
        : { text: "Гражданство не указано", className: "badge-muted" };

  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {profile.hasMedBook && (
        <span
          className={`${expired ? "badge-warning" : "badge-success"} whitespace-nowrap`}
          title="Со слов работника"
        >
          {expired
            ? `Медкнижка истекла ${until}`
            : until
              ? `Медкнижка до ${until}`
              : "Медкнижка есть"}
        </span>
      )}
      <span className={`${permit.className} whitespace-nowrap`} title="Со слов работника">
        {permit.text}
      </span>
    </div>
  );
}
