// Устанавливаем тему и скрываем заставку в OBS до первой отрисовки.
(() => {
  const root = document.documentElement;
  if (location.pathname.startsWith('/overlay')) root.dataset.overlay = '';
  try {
    const stored = localStorage.getItem('sds-theme');
    const theme = stored === 'light' ? 'legend' : stored;
    const colors = { noir: '#000000', bronze: '#000000', silver: '#000000', gold: '#000000', elite: '#07040d', legend: '#f1eee7' };
    if (Object.hasOwn(colors, theme)) {
      root.dataset.theme = theme;
      document.querySelector('meta[name=theme-color]').content = colors[theme];
    }
  } catch { /* Хранилище отключено, используем тему по умолчанию. */ }
})();
