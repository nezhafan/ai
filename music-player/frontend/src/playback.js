// 播放模式的纯逻辑：切换顺序、下一首 / 上一首的走向、随机抽歌。不依赖 DOM，便于单测。

export const MODES = ['order', 'loop', 'one', 'shuffle'];

export const MODE_NAMES = {
  order: '顺序播放',
  loop: '列表循环',
  one: '单曲循环',
  shuffle: '列表随机',
};

export const LAST_TRACK_HINT = '已经是最后一首了';

// 正在播放该歌手的歌单时，右侧虚拟目录已说明状态，不再显示重复的列表操作行。
export function artistPlayButtonLabel(active) {
  return active ? '' : '播放该列表';
}

// nextMode 按 顺序 → 循环 → 单曲 → 随机 循环切换；未知模式回到顺序。
export function nextMode(mode) {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length];
}

// advance 决定"下一首"该做什么（随机播放不走这里，见 pickShuffle）：
//   { action: 'play', index }  切到 index（单曲循环自动重播时 index 不变）
//   { action: 'hint', message } 顺序播放已在最后一首且是手动点的：只提示，不切歌
//   { action: 'stop' }          顺序播放自动播完最后一首：停在结尾，不提示
//   { action: 'none' }          没有歌
// manual 表示用户点了"下一曲"；自动播完时为 false。
export function advance(mode, index, length, manual) {
  if (length <= 0) return { action: 'none' };
  if (mode === 'one' && !manual) return { action: 'play', index };
  if (mode === 'order' && index >= length - 1) {
    return manual ? { action: 'hint', message: LAST_TRACK_HINT } : { action: 'stop' };
  }
  return { action: 'play', index: (index + 1) % length };
}

// retreat 回到上一首；第一首再点回到最后一首。空列表返回 -1。
export function retreat(index, length) {
  if (length <= 0) return -1;
  return (index - 1 + length) % length;
}

const pickAt = (candidates, rand) => candidates[Math.min(candidates.length - 1, Math.floor(rand() * candidates.length))];

// pickShuffle 是"洗牌袋"：一轮之内每首歌只播一次，播完重新洗牌。
//   tracks       当前文件夹里的歌（每次切歌都会重新扫描，所以可能多出来或少掉）
//   played       本轮已播过的路径集合
//   currentPath  正在播的歌的路径（可能刚被删掉，不在 tracks 里）
//   rand         随机数来源，测试时可以换成固定值
// 返回 { index, reset }：reset 为 true 表示这一抽开启了新一轮，调用方要清空 played。
// 正在播的那首不会出现在候选里，所以重新洗牌后不会立刻重播它。
export function pickShuffle(tracks, played, currentPath, rand = Math.random) {
  if (!tracks.length) return { index: -1, reset: false };

  const current = tracks.findIndex((t) => t.path === currentPath);
  const unplayed = [];
  for (let i = 0; i < tracks.length; i++) {
    if (i !== current && !played.has(tracks[i].path)) unplayed.push(i);
  }
  if (unplayed.length) return { index: pickAt(unplayed, rand), reset: false };

  const fresh = [];
  for (let i = 0; i < tracks.length; i++) {
    if (i !== current) fresh.push(i);
  }
  if (!fresh.length) return { index: current, reset: true };
  return { index: pickAt(fresh, rand), reset: true };
}
