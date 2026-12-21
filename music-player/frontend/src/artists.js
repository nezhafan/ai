// 歌手标签的纯逻辑：把合唱标签拆成多个歌手，判断两个歌手名是否同一个人。

// 斜杠、顿号、分号直接拆；feat. / ft. / featuring 要求两侧有空格，避免拆错单词（如 "Defeat Mode"）。
// 乐队名里常见的 & 和逗号不拆（Simon & Garfunkel、Earth, Wind & Fire）。
const SEPARATORS = /\s+(?:feat\.?|ft\.?|featuring)\s+|\s*[/、;；／]\s*/i;

// splitArtists 返回去重、去空格后的歌手名数组；没有歌手时返回空数组。
export function splitArtists(tag) {
  if (!tag) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(tag).split(SEPARATORS)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// sameArtist 忽略大小写和首尾空格。
export function sameArtist(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

// artistPlaylistName 返回歌手临时歌单在播放目录位置显示的名称。
export function artistPlaylistName(artist) {
  const name = String(artist || '').trim();
  return name ? `${name}的歌单` : '';
}
