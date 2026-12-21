// 手机端「定时关闭」的纯逻辑：它实际是到时间后暂停播放。

export const SLEEP_PRESETS = [15, 30, 60];
export const SLEEP_CUSTOM_MIN = 10;
export const SLEEP_CUSTOM_MAX = 120;
export const SLEEP_CUSTOM_STEP = 10;

// 自定义滑块每跳 10 分钟，最小时长 10 分钟，最大 2 小时（120 分钟）。
export function normalizeSleepMinutes(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return SLEEP_CUSTOM_MIN;
  const stepped = Math.round(n / SLEEP_CUSTOM_STEP) * SLEEP_CUSTOM_STEP;
  return Math.max(SLEEP_CUSTOM_MIN, Math.min(SLEEP_CUSTOM_MAX, stepped));
}

// 倒计时显示为 mm:ss（向上取整，剩 0.2 秒也显示 00:01）。
export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
