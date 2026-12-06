/**
 * Подсказки похожих должностей для защиты от дублей (например, «носильщик» → «Швейцар/Посыльный» / «Грузчик / Разнорабочий»).
 */
const SYNONYM_GROUPS: string[][] = [
  ["грузчик", "носильщик", "беллбой", "портье", "швейцар", "посыльный", "багаж", "разнорабочий", "такелаж"],
  ["горничная", "уборка", "уборщица", "уборщик", "клинер", "клининг", "хаускипинг", "мойщик"],
  ["посудомойщик", "посудомойка", "стюард", "мойка", "котломойщик", "кухонный"],
  ["повар", "су-шеф", "сушеф", "кондитер", "пекарь", "заготовщик", "мангальщик", "пиццайоло", "сушист"],
  ["официант", "банкет", "раннер", "кейтеринг", "фуршет"],
  ["бармен", "бариста", "барбек", "сомелье"],
  ["хостес", "ресепшн", "администратор", "консьерж", "гардероб", "встреча"],
  ["водитель", "трансфер", "курьер", "экспедитор"],
  ["техник", "электрик", "сантехник", "инженер", "мастер", "монтажник", "технический"],
  ["спа", "массажист", "банщик", "косметолог"],
];

export function findSimilarPositions(
  query: string,
  positions: { id: number; name: string }[],
): { id: number; name: string }[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const matched = new Map<number, { id: number; name: string }>();

  // 1. Прямое частичное совпадение подстроки (или начало слова)
  const qPrefix = q.slice(0, Math.max(3, Math.min(5, q.length)));
  for (const p of positions) {
    const low = p.name.toLowerCase();
    if (low.includes(q) || q.includes(low) || (qPrefix.length >= 3 && low.includes(qPrefix))) {
      matched.set(p.id, p);
    }
  }

  // 2. Совпадение по группам синонимов HoReCa
  for (const group of SYNONYM_GROUPS) {
    const hitsQuery = group.some((kw) => q.includes(kw) || kw.includes(q));
    if (!hitsQuery) continue;
    for (const p of positions) {
      const low = p.name.toLowerCase();
      if (group.some((kw) => low.includes(kw))) {
        matched.set(p.id, p);
      }
    }
  }

  return Array.from(matched.values()).slice(0, 5);
}
