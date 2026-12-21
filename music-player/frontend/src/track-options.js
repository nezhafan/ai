// 手机端「此歌变速 / 此歌循环」的纯逻辑。

export const RATE_MIN = 0.5;
export const RATE_MAX = 2;
export const RATE_STEP = 0.1;
export const LOOP_MIN = 0;
export const LOOP_MAX = 5;

export function normalizeRate(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  const stepped = Math.round(n / RATE_STEP) * RATE_STEP;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, Number(stepped.toFixed(1))));
}

export function formatRate(value) {
  return `${normalizeRate(value).toFixed(1)}x`;
}

export function normalizeLoopCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(LOOP_MAX, Math.max(LOOP_MIN, Math.round(n)));
}

// 当前歌曲播完时调用：剩余次数大于 0 就再播一遍，并消耗一次计数。
export function consumeTrackLoop(remaining) {
  const left = normalizeLoopCount(remaining);
  if (left <= 0) return { repeat: false, remaining: 0 };
  return { repeat: true, remaining: left - 1 };
}
