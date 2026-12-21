import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHIFT_STEP, adjustLyricsTiming, shiftTimedLines, formatShift, serializeLRC } from './lyrics-editor.js';

test('整体平移全部歌词且保留累计应用值', () => {
	assert.equal(SHIFT_STEP, 0.5);
	const got = shiftTimedLines([
		{ t: 1, text: '第一句' },
		{ t: 2.5, text: '第二句' },
	], 0.5);
	assert.deepEqual(got, {
		lines: [{ t: 1.5, text: '第一句' }, { t: 3, text: '第二句' }],
		applied: 0.5,
	});
});

test('向前平移不会让最早歌词早于 0 秒', () => {
	const got = shiftTimedLines([{ t: 0.1, text: '开场' }], -0.5);
	assert.ok(Math.abs(got.lines[0].t) < 1e-9);
	assert.equal(got.applied, -0.1);
});

test('快进时首句已位于 0 秒也不会阻止后续歌词提前', () => {
	const got = adjustLyricsTiming([
		{ t: 0, text: '前奏' },
		{ t: 1.5, text: '第一句' },
	], 0, 1);
	assert.deepEqual(got, {
		lines: [{ t: 0, text: '前奏' }, { t: 1, text: '第一句' }],
		offset: 0.5,
		changed: true,
	});
	assert.equal(formatShift(got.offset), '+0.5s');
});

test('减号调慢歌词时累计值显示为负，实际歌词时间戳延后', () => {
	const got = adjustLyricsTiming([{ t: 0.5, text: '第一句' }], 0, -1);
	assert.deepEqual(got, {
		lines: [{ t: 1, text: '第一句' }],
		offset: -0.5,
		changed: true,
	});
	assert.equal(formatShift(got.offset), '-0.5s');
});

test('所有歌词都已位于 0 秒时快进不产生虚假累计值', () => {
	const got = adjustLyricsTiming([{ t: 0, text: '开场' }], 0, 1);
	assert.deepEqual(got, {
		lines: [{ t: 0, text: '开场' }],
		offset: 0,
		changed: false,
	});
});

test('快进后再后退相同步数可以恢复原始歌词时间轴', () => {
	const base = [{ t: 0, text: '前奏' }, { t: 1.5, text: '第一句' }];
	const fast = adjustLyricsTiming(base, 0, 1);
	const restored = adjustLyricsTiming(base, fast.offset, -1);
	assert.deepEqual(restored, {
		lines: base,
		offset: 0,
		changed: true,
	});
});

test('累计偏移和 LRC 序列化格式稳定', () => {
	assert.equal(formatShift(0), '+0.0s');
	assert.equal(formatShift(-1.4000000000000001), '-1.4s');
	assert.equal(formatShift(0.4), '+0.4s');
	assert.equal(serializeLRC([
		{ t: 1.2, text: '第一句' },
		{ t: 65.7, text: '第二句' },
	]), '[00:01.20]第一句\n[01:05.70]第二句');
});
