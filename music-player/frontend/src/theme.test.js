import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, THEME_STORAGE_KEY, normalizeTheme, nextTheme } from './theme.js';

test('主题只允许亮暗两种，未知值回到暗色', () => {
	assert.deepEqual(THEMES, ['dark', 'light']);
	assert.equal(THEME_STORAGE_KEY, 'local-player-theme');
	assert.equal(normalizeTheme('light'), 'light');
	assert.equal(normalizeTheme('dark'), 'dark');
	assert.equal(normalizeTheme('bogus'), 'dark');
	assert.equal(normalizeTheme(null), 'dark');
});

test('主题按钮在亮暗之间循环', () => {
	assert.equal(nextTheme('dark'), 'light');
	assert.equal(nextTheme('light'), 'dark');
	assert.equal(nextTheme('bogus'), 'light');
});
