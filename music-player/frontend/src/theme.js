// 亮暗主题的纯逻辑。默认暗色，未知值也回退到暗色。

export const THEMES = ['dark', 'light'];
export const THEME_STORAGE_KEY = 'local-player-theme';

export function normalizeTheme(value) {
  return THEMES.includes(value) ? value : 'dark';
}

export function nextTheme(value) {
  return normalizeTheme(value) === 'dark' ? 'light' : 'dark';
}
