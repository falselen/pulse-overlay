// Темы оформления виджета. Цвета применяются как CSS-переменные.

export const BUILTIN_THEMES = [
  {
    id: 'graphite',
    name: 'Графит',
    desc: 'Базовый тёмно-серый',
    colors: {
      bg: '#2b2d33',
      bg2: '#1d1f24',
      text: '#eaecf0',
      muted: '#98a0ab',
      accent: '#7aa2f7',
      accent2: '#a78bfa',
      track: 'rgba(255, 255, 255, 0.09)',
      border: 'rgba(255, 255, 255, 0.08)',
    },
  },
  {
    id: 'smoke',
    name: 'Дым',
    desc: 'Нейтральный серый',
    colors: {
      bg: '#333438',
      bg2: '#242529',
      text: '#eceef1',
      muted: '#a3a8b0',
      accent: '#9aa4b2',
      accent2: '#c3cad4',
      track: 'rgba(255, 255, 255, 0.1)',
      border: 'rgba(255, 255, 255, 0.09)',
    },
  },
  {
    id: 'midnight',
    name: 'Полночь',
    desc: 'Синий с холодным свечением',
    colors: {
      bg: '#1f2940',
      bg2: '#141b2c',
      text: '#e6ebf7',
      muted: '#8e9ab5',
      accent: '#5aa9ff',
      accent2: '#8b5cf6',
      track: 'rgba(255, 255, 255, 0.09)',
      border: 'rgba(120, 160, 255, 0.16)',
    },
  },
  {
    id: 'ember',
    name: 'Уголь',
    desc: 'Тёплый графит с янтарным акцентом',
    colors: {
      bg: '#2e2724',
      bg2: '#201b19',
      text: '#f3ece7',
      muted: '#b0a297',
      accent: '#ff9a5c',
      accent2: '#ffd166',
      track: 'rgba(255, 255, 255, 0.09)',
      border: 'rgba(255, 170, 120, 0.14)',
    },
  },
  {
    id: 'forest',
    name: 'Хвоя',
    desc: 'Тёмно-зелёный, спокойный',
    colors: {
      bg: '#20302a',
      bg2: '#16221d',
      text: '#e7f1ec',
      muted: '#93a89e',
      accent: '#5dd39e',
      accent2: '#9be15d',
      track: 'rgba(255, 255, 255, 0.09)',
      border: 'rgba(120, 220, 170, 0.14)',
    },
  },
  {
    id: 'light',
    name: 'Светлая',
    desc: 'Светлый интерфейс',
    colors: {
      bg: '#ffffff',
      bg2: '#eef0f4',
      text: '#1c1f26',
      muted: '#667085',
      accent: '#3b82f6',
      accent2: '#7c3aed',
      track: 'rgba(15, 23, 42, 0.08)',
      border: 'rgba(15, 23, 42, 0.1)',
    },
  },
];

const COLOR_KEYS = ['bg', 'bg2', 'text', 'muted', 'accent', 'accent2', 'track', 'border'];

export const COLOR_LABELS = {
  bg: 'Фон (верх)',
  bg2: 'Фон (низ)',
  text: 'Текст',
  muted: 'Подписи',
  accent: 'Акцент',
  accent2: 'Второй акцент',
  track: 'Дорожка',
  border: 'Рамка',
};

export function allThemes(settings) {
  const custom = Object.entries(settings?.customThemes || {}).map(([id, theme]) => ({
    id,
    name: theme.name || 'Своя тема',
    desc: 'Пользовательская',
    custom: true,
    colors: theme.colors,
  }));
  return [...BUILTIN_THEMES, ...custom];
}

export function resolveTheme(settings) {
  const themes = allThemes(settings);
  return themes.find((t) => t.id === settings?.theme) || BUILTIN_THEMES[0];
}

export function applyTheme(element, theme) {
  if (!element || !theme?.colors) return;
  for (const key of COLOR_KEYS) {
    const value = theme.colors[key];
    if (typeof value === 'string') element.style.setProperty(`--${key}`, value);
  }
}

export { COLOR_KEYS };
