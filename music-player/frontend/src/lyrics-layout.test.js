import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

test('手机端双语组：组内贴紧，组与组之间留间隙', () => {
  assert.match(css, /\.lyric-line\.group-start\s*\{[^}]*padding-bottom:\s*0/);
  assert.match(css, /\.lyric-line\.cont\s*\{[^}]*padding-top:\s*0/);
  assert.match(css, /\.lyric-line\.group-end\s*\{[^}]*margin-bottom:\s*20px/);
});
