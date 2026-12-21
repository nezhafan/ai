// 双语歌词常常共用同一个时间戳（原文一句 + 译文一句）；
// 也有些歌词按行交替，原文与译文的时间相差不到一两秒。
// 同组歌词应一起高亮，并贴得更紧。

const GROUP_EPSILON = 0.001;
const PAIR_WINDOW = 1.5;

const KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
const HAN_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_RE = /[A-Za-z\u00c0-\u024f]/;

function scriptShape(text) {
  const value = String(text == null ? '' : text);
  if (KANA_RE.test(value)) return 'kana';
  if (HANGUL_RE.test(value)) return 'hangul';
  const han = HAN_RE.test(value);
  const latin = LATIN_RE.test(value);
  if (han && !latin) return 'han';
  if (latin && !han) return 'latin';
  return 'other';
}

// 一行只有汉字（中文译文），另一行是假名 / 谚文 / 拉丁字母原文，才认作双语对。
function isBilingualPair(a, b) {
  const sa = scriptShape(a && a.text);
  const sb = scriptShape(b && b.text);
  if (sa === sb) return false;
  if (sa === 'han') return sb === 'kana' || sb === 'hangul' || sb === 'latin';
  if (sb === 'han') return sa === 'kana' || sa === 'hangul' || sa === 'latin';
  return false;
}

function sameTimeRange(lines, index) {
  const t = lines[index].t;
  let start = index;
  let end = index;
  while (start > 0 && Math.abs(lines[start - 1].t - t) < GROUP_EPSILON) start -= 1;
  while (end + 1 < lines.length && Math.abs(lines[end + 1].t - t) < GROUP_EPSILON) end += 1;
  return [start, end];
}

export function lyricGroupRange(lines, index) {
  if (!lines.length || index < 0 || index >= lines.length) return [index, index];

  const same = sameTimeRange(lines, index);
  if (same[1] > same[0]) return same;

  // 时间戳不同的双语行：取相邻且时间最近、文字体系互补的那一行。
  let best = null;
  for (const j of [index - 1, index + 1]) {
    if (j < 0 || j >= lines.length) continue;
    const candidateSame = sameTimeRange(lines, j);
    if (candidateSame[1] > candidateSame[0]) continue;
    if (!isBilingualPair(lines[index], lines[j])) continue;
    const gap = Math.abs(lines[j].t - lines[index].t);
    if (gap > PAIR_WINDOW) continue;
    if (!best || gap < best.gap) best = { j, gap };
  }
  if (best) return [Math.min(index, best.j), Math.max(index, best.j)];
  return [index, index];
}

// lyricGroupStarts 返回每一行所属双语组的起始下标；不属于双语组的行是 -1。
export function lyricGroupStarts(lines) {
  const starts = new Array(lines.length).fill(-1);
  for (let i = 0; i < lines.length; i++) {
    if (starts[i] !== -1) continue;
    const [start, end] = lyricGroupRange(lines, i);
    if (end > start) {
      for (let j = start; j <= end; j++) starts[j] = start;
    }
  }
  return starts;
}
