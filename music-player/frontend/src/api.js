// 与后端约定的纯函数：所有参数都放进 base64url 路径段。
// Android 的资源处理器会丢掉 query string，所以这里绝不使用 ?a=b 形式。

export const b64 = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const fmt = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const audioURL = (path) => `/audio/${b64(path)}`;
export const trackURL = (path) => `/api/track/${b64(path)}`;
export const tracksURL = (folder) => `/api/tracks/${b64(folder)}`;
export const openURL = (path) => `/api/open/${b64(path)}`;
export const removeFolderURL = (path) => `/api/remove-folder/${b64(path)}`;
export const scanURL = (folder) => `/api/scan/${b64(folder)}`;
export const coverURL = (path) => `/api/cover/${b64(path)}`;
export const lyricsDeleteURL = (path) => `/api/lyrics-delete/${b64(path)}`;
export const lyricsSaveURL = ({ path, text }) =>
  `/api/lyrics-save/${b64(JSON.stringify({ path, text }))}`;

export const lyricsURL = ({ path, duration }) =>
  `/api/lyrics/${b64(JSON.stringify({ path, duration: Math.round(duration || 0) }))}`;

export const saveURL = ({ folder, track, pos, volume, mode }) =>
  `/api/save/${b64(JSON.stringify({ folder, track, pos: Math.floor(pos || 0), volume, mode }))}`;

export const api = async (path, options) => {
  const res = await fetch(path, options);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
};
