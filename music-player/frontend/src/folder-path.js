// 播放目录列表只展示「上级目录 / 当前目录」，不展示完整路径。

export function shortFolderPath(path) {
  const raw = String(path == null ? '' : path).trim();
  if (!raw) return '';
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return raw;
  if (parts.length === 1) return parts[0];
  return `${parts[parts.length - 2]} / ${parts[parts.length - 1]}`;
}
