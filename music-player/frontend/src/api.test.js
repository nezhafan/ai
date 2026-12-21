import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64, fmt, audioURL, trackURL, openURL, removeFolderURL, saveURL, tracksURL, scanURL, coverURL, lyricsURL, lyricsDeleteURL, lyricsSaveURL } from './api.js';

const decode = (segment) => Buffer.from(segment, 'base64url').toString('utf8');

test('b64 把 UTF-8 路径编码成无填充的 base64url', () => {
  const segment = b64('/音乐/歌 曲.mp3');
  assert.match(segment, /^[A-Za-z0-9_-]+$/);
  assert.equal(decode(segment), '/音乐/歌 曲.mp3');
});

test('fmt 输出 mm:ss，非法值回退到 00:00', () => {
  assert.equal(fmt(0), '00:00');
  assert.equal(fmt(125.9), '02:05');
  assert.equal(fmt(Number.NaN), '00:00');
  assert.equal(fmt(-1), '00:00');
});

test('资源地址把路径放进 base64url 路径段，不带 query', () => {
  const path = '/music/a b.mp3';
  assert.equal(audioURL(path), `/audio/${b64(path)}`);
  assert.equal(trackURL(path), `/api/track/${b64(path)}`);
  assert.equal(openURL(path), `/api/open/${b64(path)}`);
  assert.equal(removeFolderURL(path), `/api/remove-folder/${b64(path)}`);
  assert.equal(tracksURL('/music'), `/api/tracks/${b64('/music')}`);
  for (const url of [audioURL(path), trackURL(path), openURL(path), removeFolderURL(path), tracksURL('/music')]) {
    assert.ok(!url.includes('?'), `${url} 不应包含 query string`);
  }
});

test('扫描、封面、歌词相关地址同样只用 base64url 路径段', () => {
  const path = '/music/a b.mp3';
  assert.equal(scanURL('/music'), `/api/scan/${b64('/music')}`);
  assert.equal(coverURL(path), `/api/cover/${b64(path)}`);
  assert.equal(lyricsDeleteURL(path), `/api/lyrics-delete/${b64(path)}`);

  const url = lyricsURL({ path, duration: 269.6 });
  assert.ok(url.startsWith('/api/lyrics/'));
  assert.deepEqual(JSON.parse(decode(url.slice('/api/lyrics/'.length))), { path, duration: 270 });
  assert.deepEqual(JSON.parse(decode(lyricsURL({ path, duration: NaN }).slice('/api/lyrics/'.length))), { path, duration: 0 });

  for (const u of [scanURL('/music'), coverURL(path), lyricsDeleteURL(path), url]) {
    assert.ok(!u.includes('?'), `${u} 不应包含 query string`);
  }
});

test('saveURL 把整个状态编码成一个路径段', () => {
  const url = saveURL({ folder: '/音乐', track: '/音乐/a.mp3', pos: 12.7, volume: 40, mode: 'one' });
  assert.ok(url.startsWith('/api/save/'));
  assert.ok(!url.includes('?'));
  const payload = JSON.parse(decode(url.slice('/api/save/'.length)));
  assert.deepEqual(payload, { folder: '/音乐', track: '/音乐/a.mp3', pos: 12, volume: 40, mode: 'one' });
});

test('saveURL 在没有曲目时也能编码', () => {
  const url = saveURL({ folder: '', track: '', pos: 0, volume: 68, mode: 'order' });
  const payload = JSON.parse(decode(url.slice('/api/save/'.length)));
  assert.deepEqual(payload, { folder: '', track: '', pos: 0, volume: 68, mode: 'order' });
});

test('歌词保存地址把路径和完整文本放在一个 base64url 路径段', () => {
  const path = '/music/晴天.mp3';
  const text = '[00:01.20]第一句';
  const url = lyricsSaveURL({ path, text });
  assert.ok(url.startsWith('/api/lyrics-save/'));
  assert.deepEqual(JSON.parse(decode(url.slice('/api/lyrics-save/'.length))), { path, text });
});
