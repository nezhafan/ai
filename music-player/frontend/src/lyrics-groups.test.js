import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lyricGroupRange, lyricGroupStarts } from './lyrics-groups.js';

test('双语歌词同时间戳归为一组', () => {
  const lines = [
    { t: 0, text: '前奏' },
    { t: 10, text: '日本語の歌詞' },
    { t: 10, text: '中文翻译' },
    { t: 14, text: '日本語の歌詞2' },
    { t: 14, text: '中文翻译2' },
    { t: 14, text: '第三句' },
    { t: 18, text: '下一句' },
  ];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 0]);
  assert.deepEqual(lyricGroupRange(lines, 1), [1, 2]);
  assert.deepEqual(lyricGroupRange(lines, 2), [1, 2]);
  assert.deepEqual(lyricGroupRange(lines, 4), [3, 5]);
  assert.deepEqual(lyricGroupRange(lines, 6), [6, 6]);
});

test('时间相差极小的歌词也视为同一组', () => {
  const lines = [{ t: 1, text: 'a' }, { t: 1.0005, text: 'b' }, { t: 2, text: 'c' }];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 1]);
});

test('时间戳略有先后的原文与中文译文也归为一组', () => {
  const lines = [
    { t: 10, text: '白色花朵也枯萎了' },
    { t: 10.4, text: '音もなく枯れる' },
    { t: 14, text: '无人在意的时候枯萎了' },
    { t: 14.4, text: '風に乗り 風に乗り' },
    { t: 18, text: '下一句中文' },
  ];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 1]);
  assert.deepEqual(lyricGroupRange(lines, 1), [0, 1]);
  assert.deepEqual(lyricGroupRange(lines, 2), [2, 3]);
  assert.deepEqual(lyricGroupRange(lines, 3), [2, 3]);
  assert.deepEqual(lyricGroupRange(lines, 4), [4, 4]);
});

test('相邻普通中文歌词不会误判为双语组', () => {
  const lines = [
    { t: 10, text: '第一句中文' },
    { t: 10.5, text: '第二句中文' },
    { t: 12, text: '第三句中文' },
  ];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 0]);
  assert.deepEqual(lyricGroupRange(lines, 1), [1, 1]);
});

test('英文原文与中文译文相差不远时归为一组', () => {
  const lines = [
    { t: 5, text: 'White flowers wither' },
    { t: 5.6, text: '白色花朵枯萎了' },
    { t: 12, text: 'Another line' },
  ];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 1]);
  assert.deepEqual(lyricGroupRange(lines, 1), [0, 1]);
  assert.deepEqual(lyricGroupRange(lines, 2), [2, 2]);
});

test('时间相差太远的相邻行不算同一组', () => {
  const lines = [
    { t: 5, text: '白色花朵枯萎了' },
    { t: 8, text: '音もなく枯れる' },
  ];
  assert.deepEqual(lyricGroupRange(lines, 0), [0, 0]);
  assert.deepEqual(lyricGroupRange(lines, 1), [1, 1]);
});

test('lyricGroupStarts 标出整首歌词里每一个双语组的起始行', () => {
  const lines = [
    { t: 0, text: '♪' },
    { t: 1, text: 'Then he\'ll be a true love of mine' },
    { t: 1.4, text: '那么他就是我真爱的人' },
    { t: 5, text: 'Tell him to find me an acre of land' },
    { t: 5.4, text: '请他为我找一亩地' },
    { t: 9, text: '下一句' },
  ];
  assert.deepEqual(lyricGroupStarts(lines), [-1, 1, 1, 3, 3, -1]);
});

test('lyricGroupStarts 对同时间戳的双语组也生效', () => {
  const lines = [
    { t: 10, text: 'Japanese line' },
    { t: 10, text: '中文翻译' },
    { t: 14, text: '下一句中文' },
  ];
  assert.deepEqual(lyricGroupStarts(lines), [0, 0, -1]);
});
