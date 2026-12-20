// До применения 0046 обе страницы должны показывать один и тот же текст.
// Меняем только прежнюю партнёрскую вставку в 10.6, сохраняя правки организатора в остальных пунктах.
export function regulationText(value: string | null | undefined): string {
  const text = value ?? '';
  const updated = text
    .replace(
      /(\*\*10\.6\. Разрешённые моды\.\*\* )Разрешён мод \*\*next\*\* — официальный партнёр SDS \([^)\r\n]+\)\. Его функции \([^)\r\n]+\)/i,
      '$1Функции разрешённых модов',
    )
    .replace(
      /(\*\*10\.6\. Allowed mods\.\*\* )The \*\*next\*\* mod is allowed — an official SDS partner \([^)\r\n]+\)\. Its features \([^)\r\n]+\)/i,
      '$1Features of approved mods',
    );
  if (updated === text) return text;
  return updated
    .replace('кроме модов из п. 10.6.', 'кроме разрешённых модов (п. 10.6).')
    .replace('except the mods listed in 10.6.', 'except for approved mods (see 10.6).');
}
