import { regulationText } from './regulation';

describe('Регламент до обновления настроек', () => {
  it('убирает прежнюю ссылку и сохраняет ограничение во время заезда', () => {
    const text = [
      'Запрещены моды, кроме модов из п. 10.6.',
      '**10.6. Разрешённые моды.** Разрешён мод **NeXT** — официальный партнёр SDS (сервер: https://discord.gg/example). Его функции (телепорт) можно использовать только вне заезда.',
      '## 11. Следующий раздел',
    ].join('\r\n');
    const clean = regulationText(text);
    expect(clean).toBe([
      'Запрещены моды, кроме разрешённых модов (п. 10.6).',
      '**10.6. Разрешённые моды.** Функции разрешённых модов можно использовать только вне заезда.',
      '## 11. Следующий раздел',
    ].join('\r\n'));
    expect(regulationText(clean)).toBe(clean);
  });

  it('сохраняет посторонние ссылки и обычное слово next в английском тексте', () => {
    const text = '**10.6. Allowed mods.** The **NeXT** mod is allowed — an official SDS partner (server: https://discord.gg/example). Its features (teleport) may only be used outside a run.\nNext round: https://example.com';
    expect(regulationText(text)).toBe('**10.6. Allowed mods.** Features of approved mods may only be used outside a run.\nNext round: https://example.com');
  });

  it('не переписывает изменённый вручную регламент и поддерживает отсутствие перевода', () => {
    const text = '**10.6. Разрешённые моды.** Уточняйте список на брифинге.';
    expect(regulationText(text)).toBe(text);
    expect(regulationText(null)).toBe('');
  });
});
