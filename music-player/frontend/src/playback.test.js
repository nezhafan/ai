import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODES, MODE_NAMES, LAST_TRACK_HINT, nextMode, advance, retreat, pickShuffle } from './playback.js';
import * as playback from './playback.js';

test('播放模式按 顺序 → 循环 → 单曲 → 随机 循环切换，未知模式回到顺序', () => {
  assert.deepEqual(MODES, ['order', 'loop', 'one', 'shuffle']);
  assert.equal(nextMode('order'), 'loop');
  assert.equal(nextMode('loop'), 'one');
  assert.equal(nextMode('one'), 'shuffle');
  assert.equal(nextMode('shuffle'), 'order');
  assert.equal(nextMode('bogus'), 'order');
  assert.deepEqual(Object.keys(MODE_NAMES), MODES);
  assert.equal(MODE_NAMES.shuffle, '列表随机');
});

test('顺序播放：中间的歌，手动和自动都播下一首', () => {
  assert.deepEqual(advance('order', 2, 5, true), { action: 'play', index: 3 });
  assert.deepEqual(advance('order', 2, 5, false), { action: 'play', index: 3 });
});

test('顺序播放：最后一首手动点下一曲 → 只提示，不切歌', () => {
  assert.deepEqual(advance('order', 4, 5, true), { action: 'hint', message: LAST_TRACK_HINT });
  assert.equal(LAST_TRACK_HINT, '已经是最后一首了');
});

test('顺序播放：最后一首自动播完 → 停在结尾，不提示', () => {
  assert.deepEqual(advance('order', 4, 5, false), { action: 'stop' });
  assert.deepEqual(advance('order', 0, 1, false), { action: 'stop' });
  assert.deepEqual(advance('order', 0, 1, true), { action: 'hint', message: LAST_TRACK_HINT });
});

test('列表循环：最后一首之后回到第一首，不提示', () => {
  assert.deepEqual(advance('loop', 4, 5, true), { action: 'play', index: 0 });
  assert.deepEqual(advance('loop', 4, 5, false), { action: 'play', index: 0 });
});

test('单曲循环：自动播完重播本首，手动点下一曲切到下一首', () => {
  assert.deepEqual(advance('one', 2, 5, false), { action: 'play', index: 2 });
  assert.deepEqual(advance('one', 2, 5, true), { action: 'play', index: 3 });
  assert.deepEqual(advance('one', 4, 5, true), { action: 'play', index: 0 });
});

test('空列表什么都不做', () => {
  assert.deepEqual(advance('order', -1, 0, true), { action: 'none' });
  assert.deepEqual(advance('loop', -1, 0, false), { action: 'none' });
  assert.equal(retreat(-1, 0), -1);
});

test('上一首：第一首回到最后一首', () => {
  assert.equal(retreat(2, 5), 1);
  assert.equal(retreat(0, 5), 4);
});

/* ---------- 列表随机 ---------- */

const tracks = (n) => Array.from({ length: n }, (_, i) => ({ path: `/m/${i + 1}.mp3` }));

test('列表随机：一轮之内每首歌只播一次，一轮播完重新洗牌', () => {
  const list = tracks(5);
  const played = new Set(['/m/1.mp3']);
  const order = ['/m/1.mp3'];
  for (let i = 0; i < 4; i++) {
    const r = pickShuffle(list, played, order.at(-1), () => 0.5);
    assert.equal(r.reset, false, '一轮之内不应重新洗牌');
    played.add(list[r.index].path);
    order.push(list[r.index].path);
  }
  assert.equal(new Set(order).size, 5, `一轮里出现了重复: ${order}`);

  const next = pickShuffle(list, played, order.at(-1), () => 0.5);
  assert.equal(next.reset, true, '一轮播完后应重新洗牌');
  assert.notEqual(list[next.index].path, order.at(-1), '重新洗牌后不会立刻重播刚播完的那首');

  // 调用方收到 reset 后清空本轮记录（只保留刚播完的那首），新一轮每首歌又都是「未播」。
  played.clear();
  played.add(order.at(-1));
  const round2 = [order.at(-1), list[next.index].path];
  played.add(list[next.index].path);
  for (let i = 0; i < 3; i++) {
    const r = pickShuffle(list, played, round2.at(-1), () => 0.5);
    assert.equal(r.reset, false);
    played.add(list[r.index].path);
    round2.push(list[r.index].path);
  }
  assert.equal(new Set(round2).size, 5, `第二轮里出现了重复: ${round2}`);
});

test('列表随机：随机数决定抽到哪一首未播的歌', () => {
  const list = tracks(4);
  const played = new Set(['/m/1.mp3', '/m/2.mp3']);
  // 未播：3、4；rand 最小抽第一个，最大抽最后一个。
  assert.deepEqual(pickShuffle(list, played, '/m/2.mp3', () => 0), { index: 2, reset: false });
  assert.deepEqual(pickShuffle(list, played, '/m/2.mp3', () => 0.999), { index: 3, reset: false });
});

test('列表随机：新增的歌进入本轮「未播」', () => {
  const list = [...tracks(3), { path: '/m/new.mp3' }];
  const played = new Set(['/m/1.mp3', '/m/2.mp3']);
  assert.deepEqual(pickShuffle(list, played, '/m/2.mp3', () => 0.999), { index: 3, reset: false });
});

test('列表随机：被删掉的歌不会再被抽到', () => {
  // /m/3.mp3 被删掉后又新增了一首：未播里只剩 4 和 new。
  const list = [tracks(4)[0], tracks(4)[1], tracks(4)[3], { path: '/m/new.mp3' }];
  const played = new Set(['/m/1.mp3', '/m/2.mp3', '/m/3.mp3']);
  for (const rand of [0, 0.5, 0.999]) {
    const r = pickShuffle(list, played, '/m/2.mp3', () => rand);
    assert.ok(r.index === 2 || r.index === 3, `index = ${r.index}`);
  }
  const all = pickShuffle(list, new Set([...played, '/m/4.mp3', '/m/new.mp3']), '/m/new.mp3', () => 0);
  assert.deepEqual(all, { index: 0, reset: true });
});

test('列表随机：正在播的歌被删掉时，从剩下的未播里抽', () => {
  const list = tracks(3);
  const played = new Set(['/m/1.mp3', '/m/gone.mp3']);
  const r = pickShuffle(list, played, '/m/gone.mp3', () => 0);
  assert.deepEqual(r, { index: 1, reset: false });
});

test('列表随机：只有一首歌时重播它自己', () => {
  assert.deepEqual(pickShuffle(tracks(1), new Set(['/m/1.mp3']), '/m/1.mp3'), { index: 0, reset: true });
  assert.deepEqual(pickShuffle(tracks(1), new Set(), '/m/1.mp3'), { index: 0, reset: true });
});

test('列表随机：空列表返回 -1', () => {
  assert.deepEqual(pickShuffle([], new Set(), ''), { index: -1, reset: false });
});

test('正在播放歌手歌单时不再显示重复操作行', () => {
	assert.equal(playback.artistPlayButtonLabel(true), '');
	assert.equal(playback.artistPlayButtonLabel(false), '播放该列表');
});
