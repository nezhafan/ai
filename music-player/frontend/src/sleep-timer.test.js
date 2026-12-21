import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SLEEP_PRESETS,
  SLEEP_CUSTOM_MIN,
  SLEEP_CUSTOM_MAX,
  SLEEP_CUSTOM_STEP,
  normalizeSleepMinutes,
  formatCountdown,
} from './sleep-timer.js';

test('定时关闭预设为 15 / 30 / 60 分钟', () => {
  assert.deepEqual(SLEEP_PRESETS, [15, 30, 60]);
});

test('自定义时长每跳 10 分钟，最大 2 小时', () => {
  assert.equal(SLEEP_CUSTOM_STEP, 10);
  assert.equal(SLEEP_CUSTOM_MAX, 120);
  assert.equal(SLEEP_CUSTOM_MIN, 10);
  assert.equal(normalizeSleepMinutes(37), 40);
  assert.equal(normalizeSleepMinutes(120), 120);
  assert.equal(normalizeSleepMinutes(999), 120);
  assert.equal(normalizeSleepMinutes(1), 10);
  assert.equal(normalizeSleepMinutes('abc'), 10);
});

test('倒计时用 mm:ss 展示并向上取整', () => {
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(1), '00:01');
  assert.equal(formatCountdown(60000), '01:00');
  assert.equal(formatCountdown(119999), '02:00');
  assert.equal(formatCountdown(120 * 60000), '120:00');
});
