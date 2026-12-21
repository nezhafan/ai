import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RATE_MIN,
  RATE_MAX,
  RATE_STEP,
  LOOP_MIN,
  LOOP_MAX,
  normalizeRate,
  formatRate,
  normalizeLoopCount,
  consumeTrackLoop,
} from './track-options.js';

test('此歌变速在 0.5x 到 2.0x 之间，步进 0.1', () => {
  assert.equal(RATE_MIN, 0.5);
  assert.equal(RATE_MAX, 2);
  assert.equal(RATE_STEP, 0.1);
  assert.equal(normalizeRate(1.23), 1.2);
  assert.equal(normalizeRate(0), 0.5);
  assert.equal(normalizeRate(9), 2);
  assert.equal(normalizeRate(1.05), 1.1);
  assert.equal(formatRate(1), '1.0x');
  assert.equal(formatRate(1.24), '1.2x');
});

test('此歌循环次数为 0-5 的整数', () => {
  assert.equal(LOOP_MIN, 0);
  assert.equal(LOOP_MAX, 5);
  assert.equal(normalizeLoopCount(3.4), 3);
  assert.equal(normalizeLoopCount(-1), 0);
  assert.equal(normalizeLoopCount(99), 5);
});

test('此歌循环：播放结束后有剩余次数就重播并消耗一次', () => {
  assert.deepEqual(consumeTrackLoop(0), { repeat: false, remaining: 0 });
  assert.deepEqual(consumeTrackLoop(1), { repeat: true, remaining: 0 });
  assert.deepEqual(consumeTrackLoop(2), { repeat: true, remaining: 1 });
});
