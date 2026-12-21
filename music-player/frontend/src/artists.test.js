import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitArtists, sameArtist } from './artists.js';
import * as artists from './artists.js';

test('斜杠、顿号、分号分隔的合唱标签拆成多个歌手', () => {
  assert.deepEqual(splitArtists('周杰伦/费玉清'), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('周杰伦、费玉清'), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('周杰伦; 费玉清'), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('周杰伦；费玉清'), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('周杰伦／费玉清'), ['周杰伦', '费玉清']);
});

test('feat. / ft. / featuring（两侧有空格）拆开', () => {
  assert.deepEqual(splitArtists('周杰伦 feat. 费玉清'), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('Jay ft. Faye'), ['Jay', 'Faye']);
  assert.deepEqual(splitArtists('Jay featuring Faye'), ['Jay', 'Faye']);
  assert.deepEqual(splitArtists('Jay FEAT. Faye'), ['Jay', 'Faye']);
});

test('单个歌手原样返回，去掉首尾空格和重复项', () => {
  assert.deepEqual(splitArtists('万能青年旅店'), ['万能青年旅店']);
  assert.deepEqual(splitArtists('  周杰伦 / 费玉清  '), ['周杰伦', '费玉清']);
  assert.deepEqual(splitArtists('周杰伦/周杰伦'), ['周杰伦']);
  assert.deepEqual(splitArtists('Jay/jay'), ['Jay']);
});

test('乐队名里的 & 和逗号不拆', () => {
  assert.deepEqual(splitArtists('Simon & Garfunkel'), ['Simon & Garfunkel']);
  assert.deepEqual(splitArtists('Earth, Wind & Fire'), ['Earth, Wind & Fire']);
});

test('没有 feat 空格的不拆（避免拆错单词）', () => {
  assert.deepEqual(splitArtists('Defeat Mode'), ['Defeat Mode']);
});

test('空标签返回空数组', () => {
  assert.deepEqual(splitArtists(''), []);
  assert.deepEqual(splitArtists('  '), []);
  assert.deepEqual(splitArtists(null), []);
  assert.deepEqual(splitArtists(' / '), []);
});

test('sameArtist 忽略大小写和首尾空格', () => {
  assert.equal(sameArtist('Jay', 'jay'), true);
  assert.equal(sameArtist(' 周杰伦 ', '周杰伦'), true);
  assert.equal(sameArtist('周杰伦', '费玉清'), false);
});

test('歌手播放目录显示为虚拟歌单名称', () => {
	assert.equal(artists.artistPlaylistName('周杰伦'), '周杰伦的歌单');
	assert.equal(artists.artistPlaylistName('  '), '');
});
