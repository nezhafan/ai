import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

test('初始空状态只显示“打开音乐文件夹”', () => {
  const drop = html.match(/<button class="drop"[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(drop, /<p class="t">打开音乐文件夹<\/p>/);
  assert.equal((drop.match(/<p\b/g) || []).length, 1);
  assert.doesNotMatch(drop, /class="s"/);
  assert.doesNotMatch(drop, /class="go"/);
  assert.doesNotMatch(drop, /支持|点击选择/);
});

test('初始空状态的文件夹图标和文字居中显示', () => {
  const dropRule = css.match(/\.drop\s*\{[^}]*\}/)?.[0] || '';
  assert.match(dropRule, /display:\s*flex/);
  assert.match(dropRule, /align-items:\s*center/);
  assert.match(dropRule, /justify-content:\s*center/);
});
