// 歌词时间轴的纯逻辑：整体平移、累计偏移展示和 LRC 序列化。

export const SHIFT_STEP = 0.5;

const EPSILON = 1e-9;

// requested 是歌词时间戳的变化量：正数让歌词延后，负数让歌词提前。
// 最早歌词会被限制在 0 秒；即使首句已经位于 0 秒，后续歌词仍可继续提前。
export function shiftTimedLines(lines, requested) {
  if (!lines.length) return { lines: [], applied: 0 };
  const last = Math.max(...lines.map((line) => line.t));
  const delta = requested < 0 ? Math.max(requested, -last) : requested;
  if (Math.abs(delta) < EPSILON) return { lines: [...lines], applied: 0 };
  const shifted = lines.map((line) => ({ ...line, t: Math.max(0, line.t + delta) }));
  if (shifted.every((line, i) => Math.abs(line.t - lines[i].t) < EPSILON)) {
    return { lines: [...lines], applied: 0 };
  }
  return {
    lines: shifted,
    applied: delta,
  };
}

// direction：+1 为右侧加号（歌词快进），-1 为左侧减号（歌词调慢）。
// offset 是界面累计显示的进度，与实际时间戳变化方向相反。
// 每次都从进入调节模式时的原始歌词重新计算，确保快进/后退可以精确抵消。
export function adjustLyricsTiming(baseLines, currentOffset, direction, step = SHIFT_STEP) {
  const nextOffset = currentOffset + direction * step;
  const currentLines = shiftTimedLines(baseLines, -currentOffset).lines;
  const nextLines = shiftTimedLines(baseLines, -nextOffset).lines;
  const changed = nextLines.some(
    (line, i) => Math.abs(line.t - currentLines[i].t) >= EPSILON,
  );
  const normalizedOffset = Math.abs(nextOffset) < EPSILON ? 0 : nextOffset;
  return {
    lines: changed ? nextLines : currentLines,
    offset: changed ? normalizedOffset : currentOffset,
    changed,
  };
}

export function formatShift(offset) {
  const value = Math.abs(offset) < EPSILON ? 0 : offset;
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}s`;
}

export function serializeLRC(lines) {
  return lines.map((line) => {
    const hundredths = Math.max(0, Math.round(line.t * 100));
    const minutes = Math.floor(hundredths / 6000);
    const seconds = Math.floor((hundredths % 6000) / 100);
    const fraction = hundredths % 100;
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(fraction).padStart(2, '0')}]${line.text}`;
  }).join('\n');
}
