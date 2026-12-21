import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortFolderPath } from './folder-path.js';

test('播放目录只显示上级目录和当前目录', () => {
  assert.equal(shortFolderPath('/Users/voyager1/Music/本地音乐'), 'Music / 本地音乐');
  assert.equal(shortFolderPath('/Music/本地音乐/'), 'Music / 本地音乐');
  assert.equal(shortFolderPath('C:\\Users\\me\\Music\\本地音乐'), 'Music / 本地音乐');
  assert.equal(shortFolderPath('本地音乐'), '本地音乐');
  assert.equal(shortFolderPath('/'), '/');
  assert.equal(shortFolderPath(''), '');
});
