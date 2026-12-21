// 运行时只用到副作用：--wails-draggable 窗口拖拽、屏蔽 WebView 默认右键菜单。
import { Events } from '@wailsio/runtime';
import { api, audioURL, coverURL, fmt, lyricsSaveURL, lyricsURL, openURL, removeFolderURL, saveURL, scanURL, tracksURL, trackURL } from './api.js';
import { artistPlaylistName, sameArtist, splitArtists } from './artists.js';
import { shortFolderPath } from './folder-path.js';
import { adjustLyricsTiming, formatShift, serializeLRC } from './lyrics-editor.js';
import { lyricGroupRange, lyricGroupStarts } from './lyrics-groups.js';
import { MODE_NAMES, MODES, advance, artistPlayButtonLabel, nextMode, pickShuffle, retreat } from './playback.js';
import { SLEEP_CUSTOM_MAX, SLEEP_CUSTOM_MIN, SLEEP_CUSTOM_STEP, SLEEP_PRESETS, formatCountdown, normalizeSleepMinutes } from './sleep-timer.js';
import { THEME_STORAGE_KEY, nextTheme, normalizeTheme } from './theme.js';
import { LOOP_MAX, LOOP_MIN, RATE_MAX, RATE_MIN, RATE_STEP, consumeTrackLoop, formatRate, normalizeLoopCount, normalizeRate } from './track-options.js';

const $ = (id) => document.getElementById(id);

const el = {
  titlebar: $('titlebar'),
  title: $('title'), songMenu: $('songMenu'),
  cover: $('cover'), coverBtn: $('coverBtn'), coverViewer: $('coverViewer'), coverLarge: $('coverLarge'),
  artistBtn: $('artistBtn'), matchBtn: $('matchBtn'), note: $('note'),
  moreBtn: $('moreBtn'), settingsMenu: $('settingsMenu'),
  playlistBtn: $('playlistBtn'), playlistLayer: $('playlistLayer'), playlistDrawer: $('playlistDrawer'),
  playlistBackdrop: $('playlistBackdrop'), playlistClose: $('playlistClose'),
  drop: $('drop'), lyricsWrap: $('lyricsWrap'), lyricsViewport: $('lyricsViewport'), lyrics: $('lyrics'),
  lyricsEmpty: $('lyricsEmpty'), lyricsLeft: $('lyricsLeft'), lyricsRight: $('lyricsRight'),
  lyricsEditbar: $('lyricsEditbar'), lyricsShift: $('lyricsShift'), lyricsClose: $('lyricsClose'),
  lyricsSave: $('lyricsSave'), resume: $('resume'),
  progress: $('progress'), cur: $('cur'), dur: $('dur'), bar: $('bar'), fill: $('fill'), thumb: $('thumb'),
  modeBtn: $('modeBtn'), modeToast: $('modeToast'),
  desktopMenuBtn: $('desktopMenuBtn'),
  prevBtn: $('prevBtn'), playBtn: $('playBtn'), playIcon: $('playIcon'), nextBtn: $('nextBtn'),
  toast: $('toast'),
  vol: $('vol'), volBtn: $('volBtn'), volIcon: $('volIcon'),
  volNum: $('volNum'), volTrack: $('volTrack'), volFill: $('volFill'), volThumb: $('volThumb'),
  audio: $('audio'),
};

const S = {
  platform: 'darwin',
  theme: 'dark',
  folders: [],
  folder: '',
  tracks: [], // 当前播放列表：整个文件夹，或某个歌手的歌曲
  index: -1,
  mode: 'order',
  volume: 68,
  lines: [],
  timed: false,
  blobURL: '',
  infos: null, // Map<path, {title, artist}>：整个文件夹的标签，第一次用到时读一次
  folderTracks: [], // 读标签时顺带拿到的整个文件夹的歌曲（歌手列表的来源）
  songFocus: -1, // 弹层里键盘 / 鼠标选中的行
  view: 'folder', // 弹层内容：folder 当前播放列表 | artist 某位歌手的歌曲 | pick 选择歌手
  viewArtist: '',
  viewList: [],
  artistMode: null, // { artist }：正在播放某个歌手的列表
  played: new Set(), // 随机播放本轮已播过的路径
  history: [], // 实际播过的上一首（栈顶是最近一首）
  meta: null, // 当前歌曲的标签信息
  pill: null, // 歌词按钮的状态
  editingLyrics: false,
  editBaseLines: [],
  editLines: [],
  editOffset: 0,
  currentLyric: -1,
  lyricsRevision: 0,
  savingLyrics: false,
  settingsView: 'root', // 设置菜单：root | timer | rate | loop | loop-cancel
  sleepEndsAt: 0, // 定时关闭 / 定时暂停播放的截止时间（毫秒时间戳）
  sleepTotal: 0,
  sleepCustom: 30,
  sleepCustomOpen: false,
  trackRate: 1, // 此歌变速：只对当前歌曲有效，切歌恢复 1.0x
  trackLoopRemaining: 0, // 此歌循环：当前歌曲还要再播几遍，切歌归零
  trackLoopJustFinished: false, // 此歌循环的最后一轮已播完，接下来正常进入下一首
};

const currentTrack = () => S.tracks[S.index];
const currentPath = () => currentTrack()?.path || '';
const baseName = (p) => p.split(/[\\/]/).pop();
const mobileLayout = window.matchMedia('(max-width: 480px)');
const isMobileLayout = () => mobileLayout.matches;

function escapeHTML(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ---------- 主题 ---------- */

function setTheme(theme, { persist = true } = {}) {
  S.theme = normalizeTheme(theme);
  document.documentElement.dataset.theme = S.theme;
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, S.theme); } catch { /* 本地存储不可用时只保留当前会话 */ }
  }
}

let savedTheme = 'dark';
try { savedTheme = localStorage.getItem(THEME_STORAGE_KEY); } catch { /* 使用默认暗色 */ }
setTheme(savedTheme, { persist: false });
try { localStorage.removeItem('local-player-font'); } catch { /* 旧版字体选择已停用 */ }

/* ---------- 歌词 ---------- */

const LYRIC_DOUBLE_TAP_MS = 420;
let lyricTapIndex = -1;
let lyricTapAt = 0;
let lyricTapTimer = 0;

const lyricLines = () => (S.editingLyrics ? S.editLines : S.lines);

function lyricGroupClass(groupStarts, i) {
  const start = groupStarts?.[i] ?? -1;
  if (start < 0) return '';
  const end = i === groupStarts.length - 1 || groupStarts[i + 1] !== start;
  return `${start === i ? ' group-start' : ' cont'}${end ? ' group-end' : ''}`;
}

function renderLyrics(idx) {
  const lines = lyricLines();
  if (!lines.length) {
    el.lyrics.innerHTML = '';
    el.lyrics.dataset.revision = '';
    el.lyrics.style.removeProperty('padding-top');
    el.lyrics.style.removeProperty('padding-bottom');
    return;
  }
  const current = S.timed ? Math.max(0, Math.min(idx, lines.length - 1)) : 0;
  const [groupStart, groupEnd] = S.timed ? lyricGroupRange(lines, current) : [current, current];
  const groupStarts = S.timed ? lyricGroupStarts(lines) : null;
  const revision = `${S.lyricsRevision}:${current}`;
  if (el.lyrics.dataset.revision === revision) return;

  // 手机端不再限制为三行：整首歌词都渲染出来，当前行高亮并滚动到视口中间。
  if (isMobileLayout()) {
    el.lyrics.innerHTML = lines
      .map((line, i) => {
        const cur = i >= groupStart && i <= groupEnd;
        return `<button class="lyric-line${cur ? ' cur' : ''}${lyricGroupClass(groupStarts, i)}" type="button" data-lyric-i="${i}">${escapeHTML(line.text)}</button>`;
      })
      .join('');
    el.lyrics.dataset.revision = revision;
    el.lyrics.classList.toggle('grouped', groupEnd > groupStart);
    el.lyrics.classList.toggle('plain', !S.timed);
    centerCurrentLyric();
    requestAnimationFrame(centerCurrentLyric);
    return;
  }
  el.lyrics.style.removeProperty('padding-top');
  el.lyrics.style.removeProperty('padding-bottom');

  // 桌面端歌词视口固定三行：双语组占两行时只补一行相邻歌词，避免撑出视口。
  const groupSize = groupEnd - groupStart + 1;
  const slots = groupSize === 2
    ? [groupStart - 1, groupStart, groupEnd]
    : groupSize >= 3
      ? lines.slice(groupStart, groupEnd + 1).map((_, i) => groupStart + i).slice(0, 3)
      : [groupStart - 1, groupStart, groupStart + 1];
  let html = '';
  for (const slot of slots) {
    const line = lines[slot];
    const cur = slot >= groupStart && slot <= groupEnd;
    if (!line) {
      html += '<span class="lyric-line placeholder" aria-hidden="true">&nbsp;</span>';
    } else {
      html += `<button class="lyric-line${cur ? ' cur' : ''}${lyricGroupClass(groupStarts, slot)}" type="button" data-lyric-i="${slot}">${escapeHTML(line.text)}</button>`;
    }
  }
  el.lyrics.innerHTML = html;
  el.lyrics.dataset.revision = revision;
  el.lyrics.classList.toggle('grouped', groupEnd > groupStart);
  el.lyrics.classList.toggle('plain', !S.timed);
}

function centerCurrentLyric() {
  const box = el.lyricsViewport;
  const cur = el.lyrics.querySelectorAll('.lyric-line.cur');
  if (!cur.length) return;
  const groupHeight = cur[cur.length - 1].getBoundingClientRect().bottom - cur[0].getBoundingClientRect().top;
  const pad = Math.max(0, (box.clientHeight - groupHeight) / 2);
  el.lyrics.style.paddingTop = `${pad}px`;
  el.lyrics.style.paddingBottom = `${pad}px`;
  const br = box.getBoundingClientRect();
  const top = cur[0].getBoundingClientRect().top;
  box.scrollTop += top - br.top - (br.height - groupHeight) / 2;
}

mobileLayout.addEventListener?.('change', () => {
  el.lyrics.dataset.revision = '';
  if (S.lines.length) {
    S.currentLyric = -1;
    renderLyrics(0);
    syncLyrics();
  }
});

// showLyrics 换一批歌词并立即显示当前行（换歌词后即使行号相同也要重画）。
function showLyrics(lines) {
  resetLyricsEdit();
  S.lines = lines;
  S.timed = lines.length > 0 && lines[0].t >= 0;
  S.currentLyric = -1;
  S.lyricsRevision += 1;
  renderLyrics(0);
  syncLyrics();
}

function clearLyrics() {
  resetLyricsEdit();
  S.lines = [];
  S.timed = false;
  S.currentLyric = -1;
  S.lyricsRevision += 1;
  renderLyrics(-1);
}

function syncLyrics() {
  const lines = lyricLines();
  if (!lines.length) return;
  if (!S.timed) { renderLyrics(0); return; }
  const t = el.audio.currentTime;
  let i = 0;
  while (i + 1 < lines.length && lines[i + 1].t <= t) i++;
  if (i === S.currentLyric) return;
  S.currentLyric = i;
  renderLyrics(i);
}

function resetLyricsEdit() {
  clearTimeout(lyricTapTimer);
  lyricTapIndex = -1;
  lyricTapAt = 0;
  S.editingLyrics = false;
  S.editBaseLines = [];
  S.editLines = [];
  S.editOffset = 0;
  S.savingLyrics = false;
  el.lyricsLeft.hidden = true;
  el.lyricsRight.hidden = true;
  el.lyricsEditbar.hidden = true;
  el.lyricsSave.disabled = false;
}

function exitLyricsEdit() {
  resetLyricsEdit();
  S.currentLyric = -1;
  S.lyricsRevision += 1;
  renderLyrics(0);
  syncLyrics();
}

function enterLyricsEdit() {
  if (!S.timed || !S.lines.length || S.editingLyrics) return;
  S.editingLyrics = true;
  S.editBaseLines = S.lines.map((line) => ({ ...line }));
  S.editLines = S.editBaseLines.map((line) => ({ ...line }));
  S.editOffset = 0;
  S.currentLyric = -1;
  S.lyricsRevision += 1;
  el.lyricsShift.textContent = formatShift(0);
  el.lyricsLeft.hidden = false;
  el.lyricsRight.hidden = false;
  el.lyricsEditbar.hidden = false;
  el.lyricsSave.disabled = false;
  renderLyrics(0);
  syncLyrics();
}

function shiftLyrics(direction) {
  if (!S.editingLyrics) return;
  const result = adjustLyricsTiming(S.editBaseLines, S.editOffset, direction);
  if (!result.changed) return;
  S.editLines = result.lines;
  S.editOffset = result.offset;
  S.currentLyric = -1;
  S.lyricsRevision += 1;
  el.lyricsShift.textContent = formatShift(S.editOffset);
  renderLyrics(0);
  syncLyrics();
}

async function saveLyricsEdit() {
  const track = currentTrack();
  if (!track || !S.editingLyrics || S.savingLyrics) return;
  const token = trackToken;
  const saved = S.editLines.map((line) => ({ ...line }));
  S.savingLyrics = true;
  el.lyricsSave.disabled = true;
  try {
    await api(lyricsSaveURL({ path: track.path, text: serializeLRC(saved) }));
    let lines = saved;
    try {
      const fresh = await api(trackURL(track.path), { cache: 'no-store' });
      if (token !== trackToken) return;
      if (fresh && fresh.lines && fresh.lines.length) {
        S.meta = fresh;
        lines = fresh.lines;
      }
    } catch { /* 读取失败时仍使用刚保存的时间轴 */ }
    if (token !== trackToken) return;
    showLyrics(lines);
    setPill(null);
  } catch (err) {
    console.warn('保存歌词失败', err);
    S.savingLyrics = false;
    el.lyricsSave.disabled = false;
  }
}

function seekToLyric(i) {
  const line = lyricLines()[i];
  if (!line || line.t < 0) return;
  const max = Number.isFinite(el.audio.duration) && el.audio.duration > 0 ? el.audio.duration : line.t;
  try { el.audio.currentTime = Math.max(0, Math.min(line.t, max)); } catch { return; }
  S.currentLyric = -1;
  updateProgress();
  syncLyrics();
  play();
}

function handleLyricTap(i) {
  if (!S.timed || S.editingLyrics || !isMobileLayout()) return;
  const now = Date.now();
  if (i === lyricTapIndex && now - lyricTapAt <= LYRIC_DOUBLE_TAP_MS) {
    clearTimeout(lyricTapTimer);
    lyricTapIndex = -1;
    lyricTapAt = 0;
    seekToLyric(i);
    return;
  }
  lyricTapIndex = i;
  lyricTapAt = now;
  clearTimeout(lyricTapTimer);
  lyricTapTimer = setTimeout(() => { lyricTapIndex = -1; lyricTapAt = 0; }, LYRIC_DOUBLE_TAP_MS);
}

/* ---------- 歌词按钮：无歌词时的匹配入口 ---------- */

const PILL = {
  match: ['匹配歌词', '优先按 歌手 + 歌名，找不到再按歌名匹配歌词'],
  busy: ['匹配中…', '正在向 LRCLIB 查找歌词'],
  none: ['未找到', '没有匹配到歌词，可再点一次'],
};

let pillTimer = 0;

function setPill(state) {
  S.pill = state || null;
  const empty = S.lines.length === 0;
  el.lyricsEmpty.hidden = !empty;
  el.lyricsViewport.hidden = empty;
  el.matchBtn.hidden = !empty || !S.pill;
  if (!S.pill) return;
  const [text, tip] = PILL[S.pill];
  el.matchBtn.textContent = text;
  el.matchBtn.title = tip;
  el.matchBtn.dataset.state = S.pill;
  el.matchBtn.disabled = S.pill === 'busy';
}

// restPill 回到「没有歌词」时的状态：有歌名就能先按 歌手 + 歌名 查找，再退回单歌名。
function restPill() {
  clearTimeout(pillTimer);
  setPill(S.lines.length === 0 && S.meta && S.meta.title ? 'match' : null);
}

// 当前歌曲的时长；元数据还没加载完时等一下（最多 3 秒）。
function currentDuration() {
  if (Number.isFinite(el.audio.duration) && el.audio.duration > 0) return Promise.resolve(el.audio.duration);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve(Number.isFinite(el.audio.duration) ? el.audio.duration : 0);
    };
    const timer = setTimeout(done, 3000);
    el.audio.addEventListener('loadedmetadata', done, { once: true });
    el.audio.addEventListener('error', done, { once: true });
  });
}

async function matchLyrics(track) {
  const token = trackToken;
  clearTimeout(pillTimer);
  setPill('busy');

  const duration = await currentDuration();
  if (token !== trackToken) return;

  let res;
  try {
    res = await api(lyricsURL({ path: track.path, duration }));
  } catch (err) {
    console.warn('匹配歌词失败', err);
    res = { status: 'none', lines: [] };
  }
  if (token !== trackToken) return;

  if (res.status === 'none' || !res.lines || !res.lines.length) {
    setPill('none');
    pillTimer = setTimeout(() => { if (S.pill === 'none') restPill(); }, 2000);
    return;
  }
  showLyrics(res.lines);
  setPill(null);
}

/* ---------- 封面 ---------- */

let coverToken = 0;

function showNoteIcon() {
  closeCoverViewer();
  el.cover.classList.remove('has-art');
  el.cover.innerHTML = '<svg><use href="#i-note"/></svg>';
  el.coverBtn.disabled = true;
}

// 有内嵌封面就显示封面，没有就显示音符图标；图片加载失败时退回音符图标。
function setCover(path, hasCover) {
  const token = ++coverToken;
  showNoteIcon();
  if (!hasCover) return;
  const img = new Image();
  img.alt = '';
  img.onload = () => {
    if (token !== coverToken) return;
    el.cover.replaceChildren(img);
    el.cover.classList.add('has-art');
    el.coverBtn.disabled = false;
  };
  img.onerror = () => { if (token === coverToken) showNoteIcon(); };
  const src = coverURL(path);
  img.src = src;
  el.coverLarge.src = src;
}

function closeCoverViewer() {
  el.coverViewer.hidden = true;
}

function openCoverViewer() {
  if (el.coverBtn.disabled) return;
  closeMenus();
  el.coverViewer.hidden = false;
}

/* ---------- 播放 ---------- */

// 连续切歌时，后到的旧请求不能覆盖新歌曲的标题和歌词。
let trackToken = 0;

const HISTORY_LIMIT = 500;

function pushHistory(path) {
  S.history.push(path);
  if (S.history.length > HISTORY_LIMIT) S.history.shift();
}

// 随机播放的「洗牌袋」：换播放列表时清空本轮记录和播放历史。
function resetBag() {
  S.played = new Set();
  S.history = [];
}

async function setTrack(i, { pos = 0, autoplay = false } = {}) {
  if (!S.tracks.length) return;
  S.index = (i + S.tracks.length) % S.tracks.length;
  const track = S.tracks[S.index];
  const token = ++trackToken;
  S.played.add(track.path);
  // 此歌变速 / 此歌循环都只属于当前歌曲，切歌后恢复默认。
  S.trackRate = 1;
  S.trackLoopRemaining = 0;
  S.trackLoopJustFinished = false;
  if (!el.settingsMenu.hidden) renderSettings();

  hideHint();
  hideNote();
  el.audio.pause();
  setPlaying(false);
  let src;
  try {
    src = await resolveSrc(track.path);
  } catch {
    if (token === trackToken) onAudioError();
    return;
  }
  if (token !== trackToken) return;
  el.audio.src = src;
  el.audio.volume = S.volume / 100;
  el.audio.playbackRate = 1;
  el.audio.load();

  S.meta = null;
  clearLyrics();
  setPill(null);
  setCover(null);
  el.title.textContent = track.name.replace(/\.[^.]+$/, '');
  el.artistBtn.textContent = '';
  el.artistBtn.hidden = true;
  if (playlistOpen() && S.view !== 'pick') {
    S.songFocus = Math.max(0, menuRows().findIndex((t) => t.path === track.path));
  }
  refreshMenu();

  let meta = null;
  try {
    meta = await api(trackURL(track.path));
  } catch {
    /* 读不到标签（文件刚被删掉等）时按文件名显示 */
  }
  if (token !== trackToken) return;
  if (meta) {
    S.meta = meta;
    el.artistBtn.textContent = meta.artist || '';
    el.artistBtn.hidden = !meta.artist;
    el.title.textContent = meta.title || el.title.textContent;
    showLyrics(meta.lines || []);
    setPill(meta.lines && meta.lines.length ? null : (meta.title ? 'match' : null));
    setCover(track.path, meta.hasCover);
  }

  if (pos > 0) {
    el.resume.textContent = `上次播放到 ${fmt(pos)}`;
    el.resume.hidden = false;
  } else {
    el.resume.hidden = true;
  }

  await new Promise((resolve) => {
    if (el.audio.readyState >= 1) return resolve();
    el.audio.addEventListener('loadedmetadata', resolve, { once: true });
    el.audio.addEventListener('error', resolve, { once: true });
  });
  if (token !== trackToken) return;
  if (pos > 0 && pos < el.audio.duration) el.audio.currentTime = pos;
  updateProgress();

  if (autoplay) await play();
  save();
}

// goTo 切到列表里的第 i 首，并把正在播的那首记进播放历史（随机播放的「上一首」用）。
function goTo(i, { record = true, ...opts } = {}) {
  const cur = currentPath();
  if (record && cur) pushHistory(cur);
  return setTrack(i, opts);
}

async function resolveSrc(path) {
  if (S.platform !== 'android') return audioURL(path);
  if (S.blobURL) URL.revokeObjectURL(S.blobURL);
  const res = await fetch(audioURL(path));
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  S.blobURL = URL.createObjectURL(await res.blob());
  return S.blobURL;
}

async function play() {
  el.resume.hidden = true;
  try { await el.audio.play(); } catch { /* 被系统拦截时保持暂停 */ }
}

function toggle() {
  if (el.audio.paused) {
    if (el.audio.ended) el.audio.currentTime = 0; // 播完停在结尾后，再点播放从头开始
    play();
  } else {
    el.audio.pause();
  }
}

function step(dir) {
  if (!S.tracks.length) return;
  if (S.mode === 'shuffle') {
    if (dir < 0) shufflePrev();
    else shuffleNext();
    return;
  }
  if (dir < 0) {
    const i = retreat(S.index, S.tracks.length);
    if (i >= 0) goTo(i, { autoplay: true });
    return;
  }
  const r = advance(S.mode, S.index, S.tracks.length, true);
  if (r.action === 'play') goTo(r.index, { autoplay: true });
  else if (r.action === 'hint') showHint(r.message);
}

function onEnded() {
  if (!S.tracks.length) return;
  const loop = consumeTrackLoop(S.trackLoopRemaining);
  if (loop.repeat) {
    S.trackLoopRemaining = loop.remaining;
    S.trackLoopJustFinished = loop.remaining === 0;
    el.audio.currentTime = 0;
    play();
    if (!el.settingsMenu.hidden) renderSettings();
    return;
  }
  if (S.trackLoopJustFinished) {
    S.trackLoopJustFinished = false;
    if (S.mode === 'shuffle') shuffleNext();
    else goTo((S.index + 1) % S.tracks.length, { autoplay: true });
    return;
  }
  if (S.mode === 'shuffle') {
    shuffleNext();
    return;
  }
  const r = advance(S.mode, S.index, S.tracks.length, false);
  if (r.action === 'play') {
    if (r.index === S.index) {
      el.audio.currentTime = 0;
      play();
    } else {
      goTo(r.index, { autoplay: true });
    }
  } else if (r.action === 'stop') {
    // 顺序播放自动播完最后一首：切回第一首并保持暂停，方便下次从头播放整张列表。
    goTo(0, { autoplay: false });
  }
}

/* ---------- 列表随机 ---------- */

// refreshTracks 重新扫描文件夹，把播放列表换成磁盘上现有的歌（歌手模式下只保留该歌手的）。
// 正在播的歌还在列表里就保持它的位置；不在了（被删掉）时 index 变成 -1。
async function refreshTracks() {
  const folder = S.folder;
  if (!folder) return;
  let data;
  try {
    data = await api(scanURL(folder));
  } catch {
    return; // 扫不到就沿用现有列表
  }
  if (S.folder !== folder) return;

  let list = data.tracks.map((p) => ({ path: p, name: baseName(p) }));
  if (S.artistMode) {
    try {
      const info = await api(tracksURL(folder));
      if (S.folder !== folder) return;
      S.folderTracks = info.tracks;
      S.infos = new Map(info.tracks.map((t) => [t.path, t]));
    } catch {
      return;
    }
    list = list.filter((t) => hasArtist(t.path, S.artistMode.artist));
  }
  const cur = currentPath();
  S.tracks = list;
  S.index = cur ? list.findIndex((t) => t.path === cur) : -1;
}

// shuffleNext 先重新扫描（新增的歌进入本轮「未播」，被删掉的歌自动消失），再从「未播」里抽一首。
async function shuffleNext() {
  const token = trackToken;
  await refreshTracks();
  if (token !== trackToken || S.mode !== 'shuffle') return; // 等待期间用户已经切歌或换了模式

  const cur = currentPath();
  const { index, reset } = pickShuffle(S.tracks, S.played, cur);
  if (index < 0) return;
  if (reset) {
    S.played = new Set();
    if (cur) S.played.add(cur);
  }
  goTo(index, { autoplay: true });
}

// shufflePrev 回到实际播过的上一首（被删掉的就再往前找）；没有历史时随机抽一首未播的。
async function shufflePrev() {
  const cur = currentPath();
  while (S.history.length) {
    const path = S.history.pop();
    if (path === cur) continue;
    const i = S.tracks.findIndex((t) => t.path === path);
    if (i < 0) continue;
    goTo(i, { autoplay: true, record: false });
    return;
  }
  await shuffleNext();
}

// 音频加载失败：重新扫描后，只有文件确实被删掉了才自动跳到下一首。
async function onAudioError() {
  const cur = currentPath();
  if (!cur) return;
  const token = trackToken;
  await refreshTracks();
  if (token !== trackToken || !S.tracks.length) return;
  if (S.index >= 0) return; // 文件还在，只是播不了：停在原地

  if (S.mode === 'shuffle') {
    shuffleNext();
    return;
  }
  const i = S.tracks.findIndex((t) => t.path > cur);
  goTo(i >= 0 ? i : 0, { autoplay: true });
}

function updateProgress() {
  const d = el.audio.duration || 0;
  const t = el.audio.currentTime || 0;
  el.cur.textContent = fmt(t);
  el.dur.textContent = fmt(d);
  const pct = d ? Math.min(1, t / d) : 0;
  el.fill.style.width = `${pct * 100}%`;
  el.thumb.style.left = `${pct * 100}%`;
}

function setPlaying(on) {
  el.playIcon.innerHTML = `<use href="#${on ? 'i-pause' : 'i-play'}"/>`;
}

/* ---------- 提示 ---------- */

let hintTimer = 0;

function showHint(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  el.nextBtn.classList.add('hot');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(hideHint, 1600);
}

function showFolderNotice(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  el.nextBtn.classList.remove('hot');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(hideHint, 2200);
}

function hideHint() {
  clearTimeout(hintTimer);
  hintTimer = 0;
  el.toast.hidden = true;
  el.nextBtn.classList.remove('hot');
}

let noteTimer = 0;

function showNote(message) {
  el.note.textContent = message;
  el.note.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(hideNote, 2200);
}

function hideNote() {
  clearTimeout(noteTimer);
  noteTimer = 0;
  el.note.hidden = true;
}

/* ---------- 播放模式 / 音量 ---------- */

let modeToastTimer = 0;

function showModeToast(mode) {
  el.modeToast.textContent = MODE_NAMES[mode];
  el.modeToast.hidden = false;
  clearTimeout(modeToastTimer);
  modeToastTimer = setTimeout(() => { el.modeToast.hidden = true; }, 1200);
}

function setMode(mode, { toast = false } = {}) {
  if (!MODES.includes(mode)) mode = 'order';
  const entering = mode === 'shuffle' && S.mode !== 'shuffle';
  S.mode = mode;
  for (const ic of el.modeBtn.querySelectorAll('.ic')) ic.classList.toggle('on', ic.dataset.mode === mode);
  el.modeBtn.title = `播放模式：${MODE_NAMES[mode]}`;
  // 进入随机播放：开始新一轮，当前这首算已播。
  if (entering) {
    resetBag();
    if (currentPath()) S.played.add(currentPath());
  }
  if (toast) showModeToast(mode);
  save();
}

let lastNonZeroVolume = 68;

function setVolume(v) {
  S.volume = Math.max(0, Math.min(100, Math.round(v)));
  el.audio.volume = S.volume / 100;
  if (S.volume > 0) lastNonZeroVolume = S.volume;
  el.volNum.textContent = String(S.volume);
  el.volFill.style.width = `${S.volume}%`;
  el.volThumb.style.left = `${S.volume}%`;
  const icon = S.volume === 0 ? 'i-vol0' : S.volume < 34 ? 'i-vol1' : S.volume < 67 ? 'i-vol2' : 'i-vol3';
  el.volIcon.innerHTML = `<use href="#${icon}"/>`;
  el.volBtn.title = S.volume === 0 ? '取消静音' : '静音';
  save();
}

function toggleMute() {
  setVolume(S.volume > 0 ? 0 : lastNonZeroVolume);
}

/* ---------- 此歌变速 / 此歌循环 ---------- */

function setTrackRate(rate) {
  S.trackRate = normalizeRate(rate);
  el.audio.playbackRate = S.trackRate;
}

function setTrackLoopRemaining(count) {
  S.trackLoopRemaining = normalizeLoopCount(count);
}

/* ---------- 文件夹 ---------- */

const currentFolderName = () => S.folders.find((f) => f.path === S.folder)?.name || '当前文件夹';

function folderMenuHTML() {
  const rows = [];
  if (S.folders.length) {
    rows.push('<div class="menu-h">已打开的文件目录</div>');
    for (const f of S.folders) {
      const on = f.path === S.folder;
      rows.push(`
        <div class="menu-item${on ? ' on' : ''}" data-open="${escapeHTML(f.path)}">
          <svg class="mi-ic"><use href="#i-folder"/></svg>
          <div class="mi-txt">
            <div class="mi-path" title="${escapeHTML(f.path)}">${escapeHTML(shortFolderPath(f.path))}</div>
          </div>
          <button class="mi-x" type="button" data-remove="${escapeHTML(f.path)}" title="移除"><svg><use href="#i-x"/></svg></button>
        </div>`);
    }
    rows.push('<div class="menu-sep"></div>');
  } else {
    rows.push('<div class="menu-empty">还没有打开过文件夹</div>');
  }
  rows.push('<div class="menu-item add" data-add="1"><svg><use href="#i-plus"/></svg>打开音乐文件夹…</div>');
  return rows.join('');
}

/* ---------- 设置菜单 / 定时关闭 ---------- */

let sleepTicker = 0;

const sleepRemainingMs = () => Math.max(0, S.sleepEndsAt - Date.now());
const sleepValueText = () => (S.sleepEndsAt ? formatCountdown(sleepRemainingMs()) : '未开启');

function renderSettings() {
  if (S.settingsView === 'timer') {
    const active = S.sleepEndsAt > 0;
    el.settingsMenu.innerHTML = `
      <div class="set-head">
        <button class="set-back" type="button" data-set="back" aria-label="返回">‹</button>
        <span class="set-title">定时关闭</span>
      </div>
      <p class="set-hint">到达设定时间后自动暂停播放</p>
      ${active ? `<div class="timer-active"><span>剩余 <b id="sleepRemain">${formatCountdown(sleepRemainingMs())}</b></span><button class="timer-cancel" type="button" data-set="sleep-cancel">关闭定时</button></div>` : ''}
      <div class="timer-opts">
        ${SLEEP_PRESETS.map((m) => `<button class="timer-opt" type="button" data-set="sleep" data-min="${m}">${m} 分钟</button>`).join('')}
        <button class="timer-opt${S.sleepCustomOpen ? ' on' : ''}" type="button" data-set="sleep-custom">自定义</button>
      </div>
      ${S.sleepCustomOpen ? `<div class="timer-custom">
        <div class="tc-row"><span>自定义时长</span><b id="sleepCustomValue">${S.sleepCustom} 分钟</b></div>
        <input id="sleepRange" type="range" min="${SLEEP_CUSTOM_MIN}" max="${SLEEP_CUSTOM_MAX}" step="${SLEEP_CUSTOM_STEP}" value="${S.sleepCustom}" aria-label="自定义定时分钟数">
        <button class="timer-start" type="button" data-set="sleep-start">开始计时</button>
      </div>` : ''}`;
    return;
  }

  if (S.settingsView === 'rate') {
    el.settingsMenu.innerHTML = `
      <div class="set-head">
        <button class="set-back" type="button" data-set="back" aria-label="返回">‹</button>
        <span class="set-title">此歌变速</span>
      </div>
      <p class="set-hint">仅对当前歌曲生效，切换歌曲后恢复 1.0x</p>
      <div class="range-card">
        <div class="tc-row"><span>播放速度</span><b id="rateValue">${formatRate(S.trackRate)}</b></div>
        <input id="rateRange" type="range" min="${RATE_MIN}" max="${RATE_MAX}" step="${RATE_STEP}" value="${S.trackRate}" aria-label="播放速度">
        <div class="range-scale"><span>${RATE_MIN.toFixed(1)}x</span><span>${RATE_MAX.toFixed(1)}x</span></div>
      </div>`;
    return;
  }

  if (S.settingsView === 'loop') {
    el.settingsMenu.innerHTML = `
      <div class="set-head">
        <button class="set-back" type="button" data-set="back" aria-label="返回">‹</button>
        <span class="set-title">此歌循环</span>
      </div>
      <p class="set-hint">把当前歌曲循环播放指定次数后再进入下一首；设置为 1，播完后再播一遍。</p>
      <div class="range-card">
        <div class="tc-row"><span>循环次数</span><b id="loopValue">${S.trackLoopRemaining} 次</b></div>
        <input id="loopRange" type="range" min="${LOOP_MIN}" max="${LOOP_MAX}" step="1" value="${S.trackLoopRemaining}" aria-label="此歌循环次数">
        <div class="range-scale"><span>${LOOP_MIN}</span><span>${LOOP_MAX}</span></div>
      </div>`;
    return;
  }

  if (S.settingsView === 'loop-cancel') {
    el.settingsMenu.innerHTML = `
      <div class="set-head">
        <button class="set-back" type="button" data-set="back" aria-label="返回">‹</button>
        <span class="set-title">此歌循环</span>
      </div>
      <div class="confirm-box">
        <p>当前歌曲还剩 <b>${S.trackLoopRemaining}</b> 次循环，是否取消循环？</p>
        <div class="confirm-actions">
          <button type="button" data-set="loop-keep">保留</button>
          <button class="primary" type="button" data-set="loop-cancel-yes">取消循环</button>
        </div>
      </div>`;
    return;
  }

  el.settingsMenu.innerHTML = `
    <button class="set-item" type="button" data-set="theme">
      <svg class="si-ic"><use href="#${S.theme === 'dark' ? 'i-sun' : 'i-moon'}"/></svg>
      <span>主题切换</span>
      <span class="si-val">${S.theme === 'dark' ? '暗色' : '亮色'}</span>
    </button>
    <button class="set-item" type="button" data-set="timer">
      <svg class="si-ic"><use href="#i-clock"/></svg>
      <span>定时关闭</span>
      <span class="si-val" id="sleepRootValue">${sleepValueText()}</span>
    </button>
    <button class="set-item" type="button" data-set="rate">
      <svg class="si-ic"><use href="#i-speed"/></svg>
      <span>此歌变速</span>
      <span class="si-val">${formatRate(S.trackRate)}</span>
    </button>
    <button class="set-item" type="button" data-set="loop">
      <svg class="si-ic"><use href="#i-loop1"/></svg>
      <span>此歌循环</span>
      <span class="si-val">${S.trackLoopRemaining > 0 ? `剩余 ${S.trackLoopRemaining} 次` : '未设置'}</span>
    </button>
    <button class="set-item" type="button" data-set="lyric-timing">
      <svg class="si-ic"><use href="#i-note"/></svg>
      <span>歌词调节</span>
      <span class="si-val">${S.timed ? '进入调整' : '暂无时间轴'}</span>
    </button>`;
}

function closeSettings() {
  if (el.settingsMenu.hidden) return;
  el.settingsMenu.hidden = true;
  S.settingsView = 'root';
  S.sleepCustomOpen = false;
}

// 设置菜单挂在 body 上（手机端从三点按钮下方展开，桌面端从左下角菜单按钮上方展开）。
function placeSettingsMenu(anchor) {
  const box = anchor.getBoundingClientRect();
  const gap = 8;
  const margin = 10;
  el.settingsMenu.style.top = 'auto';
  el.settingsMenu.style.bottom = 'auto';
  el.settingsMenu.style.left = 'auto';
  el.settingsMenu.style.right = 'auto';
  if (isMobileLayout()) {
    el.settingsMenu.style.top = `${Math.max(margin, box.bottom + gap)}px`;
    el.settingsMenu.style.right = `${Math.max(margin, window.innerWidth - box.right)}px`;
    return;
  }
  el.settingsMenu.style.left = `${Math.max(margin, Math.min(box.left, window.innerWidth - 260))}px`;
  if (box.top > el.settingsMenu.offsetHeight + gap + margin) {
    el.settingsMenu.style.bottom = `${window.innerHeight - box.top + gap}px`;
  } else {
    el.settingsMenu.style.top = `${box.bottom + gap}px`;
  }
}

function toggleSettingsMenu(anchor) {
  const open = el.settingsMenu.hidden;
  closeMenus();
  if (!open) return;
  S.settingsView = 'root';
  S.sleepCustomOpen = false;
  renderSettings();
  el.settingsMenu.hidden = false;
  placeSettingsMenu(anchor);
}

function tickSleepTimer() {
  if (!S.sleepEndsAt) return;
  const remain = S.sleepEndsAt - Date.now();
  if (remain <= 0) {
    clearInterval(sleepTicker);
    sleepTicker = 0;
    S.sleepEndsAt = 0;
    S.sleepTotal = 0;
    el.audio.pause();
    showNote('定时关闭：已暂停播放');
    if (!el.settingsMenu.hidden) renderSettings();
    return;
  }
  const remainEl = document.getElementById('sleepRemain');
  if (remainEl) remainEl.textContent = formatCountdown(remain);
  const rootEl = document.getElementById('sleepRootValue');
  if (rootEl) rootEl.textContent = formatCountdown(remain);
}

function startSleepTimer(minutes) {
  const mins = Math.max(1, Math.round(minutes));
  S.sleepEndsAt = Date.now() + mins * 60000;
  S.sleepTotal = mins * 60000;
  clearInterval(sleepTicker);
  sleepTicker = setInterval(tickSleepTimer, 500);
  closeSettings();
  showNote(`定时关闭：${mins} 分钟后将暂停播放`);
}

function cancelSleepTimer() {
  clearInterval(sleepTicker);
  sleepTicker = 0;
  S.sleepEndsAt = 0;
  S.sleepTotal = 0;
}

async function openFolder(path, { resume = true } = {}) {
  closeSettings();
  const data = await api(openURL(path));
  const folderNotice = data.empty ? (data.message || '该文件夹没有音乐文件') : '';
  if (folderNotice && data.folder === S.folder && S.tracks.length > 0) {
    S.folders = data.folders;
    showFolderNotice(folderNotice);
    return;
  }
  S.folder = data.folder;
  S.tracks = data.tracks;
  S.folders = data.folders;
  S.infos = null;
  S.folderTracks = [];
  infosJob = null;
  S.artistMode = null;
  resetBag();
  closeSongMenu();
  syncArtistBtn();

  const empty = S.tracks.length === 0;
  el.drop.hidden = !empty;
  el.lyricsWrap.hidden = empty;
  el.progress.classList.toggle('off', empty);
  for (const b of [el.prevBtn, el.playBtn, el.nextBtn, el.modeBtn, el.playlistBtn]) b.disabled = empty;

  if (empty) {
    el.audio.pause();
    setPlaying(false);
    el.audio.removeAttribute('src');
    el.audio.load();
    S.index = -1;
    S.meta = null;
    hideHint();
    hideNote();
    clearLyrics();
    setPill(null);
    setCover(null);
    el.title.textContent = '本地音乐';
    el.artistBtn.textContent = '';
    el.artistBtn.hidden = true;
    el.resume.hidden = true;
    el.cur.textContent = '00:00';
    el.dur.textContent = '00:00';
    if (folderNotice) showFolderNotice(folderNotice);
    return;
  }

  let i = 0, pos = 0;
  if ((resume || folderNotice) && data.track) {
    const found = S.tracks.findIndex((t) => t.path === data.track);
    if (found >= 0) { i = found; pos = data.pos || 0; }
  }
  await setTrack(i, { pos });
  if (folderNotice) showFolderNotice(folderNotice);
}

// 系统「打开方式」传入的音频文件：切到它所在目录并播放它。
async function openFileFromOS(path) {
  if (!path) return;
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const dir = slash > 0 ? path.slice(0, slash) : path;
  await openFolder(dir, { resume: false });
  const i = S.tracks.findIndex((t) => t.path === path);
  if (i >= 0) await goTo(i, { autoplay: true });
}

async function pickFolder() {
  closeMenus();
  closeSettings();
  const { path } = await api('/api/pick-folder');
  if (!path) return;
  await openFolder(path, { resume: false });
}

async function removeFolder(path) {
  const data = await api(removeFolderURL(path));
  S.folders = data.folders;
  if (path === S.folder) {
    S.folder = data.folder || '';
    if (S.folder) await openFolder(S.folder);
    else await openFolder('');
  }
  if (!el.settingsMenu.hidden) renderSettings();
  if (playlistOpen() && S.view === 'folders') openPlaylistFolderPicker();
}

/* ---------- 歌曲列表 / 歌手列表 ---------- */

let infosJob = null;

// 歌名和歌手要逐首读标签，所以只在第一次用到时读一次；读到之前列表按文件名显示。
function loadInfos() {
  if (!S.folder) return Promise.resolve();
  if (S.infos) return Promise.resolve();
  if (!infosJob) {
    const folder = S.folder;
    infosJob = api(tracksURL(folder))
      .then((data) => {
        if (S.folder !== folder) return;
        S.folderTracks = data.tracks;
        S.infos = new Map(data.tracks.map((t) => [t.path, t]));
      })
      .catch((err) => console.error('读取歌曲信息失败', err))
      .finally(() => { infosJob = null; });
  }
  return infosJob;
}

// 弹层里显示的行：歌手视图是候选列表，否则是当前播放列表。
function menuRows() {
  return S.view === 'artist' ? S.viewList : S.tracks;
}

function hasArtist(path, name) {
  const info = S.infos && S.infos.get(path);
  return !!info && splitArtists(info.artist).some((a) => sameArtist(a, name));
}

// songsOfArtist 遍历当前文件夹里的歌曲，找出标签里有这位歌手的全部歌曲。
function songsOfArtist(name) {
  return S.folderTracks.filter((t) => splitArtists(t.artist).some((a) => sameArtist(a, name)));
}

function renderSongMenu({ keepScroll = false } = {}) {
  const rows = menuRows();
  const cur = currentPath();
  const artist = S.view === 'artist' ? S.viewArtist : (S.artistMode ? S.artistMode.artist : '');
  // 正在播放的就是这个歌手的歌单时，右侧虚拟目录已经表示状态，不再重复显示操作行。
  const active = S.view === 'artist'
    ? !!S.artistMode && sameArtist(S.artistMode.artist, S.viewArtist)
    : !!S.artistMode;

  const html = rows.map((t, i) => {
    const info = S.infos && S.infos.get(t.path);
    const title = (info && info.title) || t.name.replace(/\.[^.]+$/, '');
    const sub = S.view === 'artist' ? '' : (info ? info.artist : '');
    const on = t.path === cur;
    const no = on ? '<svg><use href="#i-bars"/></svg>' : String(i + 1);
    const cls = `song${on ? ' on' : ''}${i === S.songFocus ? ' focus' : ''}`;
    return `<div class="${cls}" data-i="${i}" title="${escapeHTML(title)}"><span class="no">${no}</span><span class="t"><span class="t-scroll">${escapeHTML(title)}</span></span><span class="a"><span class="a-scroll">${escapeHTML(sub)}</span></span></div>`;
  });
  const scroll = keepScroll ? el.songMenu.querySelector('.songs-list')?.scrollTop ?? 0 : null;

  const folderLabel = artist ? artistPlaylistName(artist) : currentFolderName();
  const folderButton = `<button class="songs-folder songs-folder-btn" type="button" data-folders="1" title="切换播放目录" aria-label="切换播放目录：${escapeHTML(folderLabel)}"><svg class="sf-ic"><use href="#i-folder"/></svg><b>${escapeHTML(folderLabel)}</b><svg class="sf-caret"><use href="#i-caret"/></svg></button>`;
  const playLabel = artist ? artistPlayButtonLabel(active) : '';
  const playBtn = playLabel
    ? `<div class="songs-play" data-play="1"><svg><use href="#i-play"/></svg>${playLabel}</div>`
    : '';
  el.songMenu.classList.toggle('artist-pop', !!artist);
  el.songMenu.innerHTML = `
    <div class="songs-h">${folderButton}<span>共 ${rows.length} 首</span></div>
    ${playBtn}
    <div class="songs-list">${html.join('')}</div>`;

  const list = el.songMenu.querySelector('.songs-list');
  markSongMarquee(list);
  if (keepScroll) {
    list.scrollTop = scroll;
    return;
  }
  // 当前歌曲滚到列表中间；点行时列表本身已经收起，不会和点击冲突。
  const row = list.querySelector('.song.on');
  if (row) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
}

// 只有正在播放的那首歌才让过长的歌名 / 歌手名来回滚动。
function markSongMarquee(list) {
  const row = list && list.querySelector('.song.on');
  if (!row) return;
  for (const [boxSel, innerSel] of [['.t', '.t-scroll'], ['.a', '.a-scroll']]) {
    const box = row.querySelector(boxSel);
    const inner = row.querySelector(innerSel);
    if (!box || !inner) continue;
    const distance = inner.scrollWidth - box.clientWidth;
    if (distance <= 1) continue;
    inner.style.setProperty('--song-scroll', `${distance}px`);
    inner.style.setProperty('--song-duration', `${Math.max(4.4, 3 + distance / 12)}s`);
    inner.classList.add('scrolling');
  }
}

function openPlaylistFolderPicker() {
  S.view = 'folders';
  el.songMenu.classList.remove('artist-pop');
  el.songMenu.innerHTML = `
    <div class="songs-h"><button class="songs-folder" type="button" data-folders-back="1"><span>‹</span><b>播放列表</b></button><span>播放目录</span></div>
    <div class="songs-folder-list">${folderMenuHTML()}</div>`;
  showPlaylistDrawer();
}

function focusSongRow() {
  const list = el.songMenu.querySelector('.songs-list');
  if (!list) return;
  for (const r of list.children) r.classList.toggle('focus', Number(r.dataset.i) === S.songFocus);
  const row = list.querySelector('.song.focus');
  if (!row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

// refreshMenu 在弹层开着时按最新状态重画（选择歌手的视图没有行，不动它）。
function refreshMenu() {
  if (!playlistOpen() || S.view === 'pick' || S.view === 'folders') return;
  renderSongMenu({ keepScroll: true });
}

let playlistCloseTimer = 0;
const playlistOpen = () => el.playlistLayer.classList.contains('open');

function showPlaylistDrawer() {
  clearTimeout(playlistCloseTimer);
  el.playlistLayer.hidden = false;
  void el.playlistLayer.offsetWidth;
  el.playlistLayer.classList.add('open');
  requestAnimationFrame(() => {
    const list = el.songMenu.querySelector('.songs-list');
    if (!list) return;
    markSongMarquee(list);
    const row = list.querySelector('.song.on');
    if (row) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
  });
}

function closeSongMenu() {
  clearTimeout(playlistCloseTimer);
  el.playlistLayer.classList.remove('open');
  el.artistBtn.classList.remove('open');
  S.view = 'folder';
  S.viewList = [];
  S.viewArtist = '';
  playlistCloseTimer = setTimeout(() => { el.playlistLayer.hidden = true; }, 230);
}

function toggleSongMenu() {
  const open = !playlistOpen();
  closeMenus();
  if (!open || !S.tracks.length) return;
  S.songFocus = Math.max(0, S.index);
  renderSongMenu();
  showPlaylistDrawer();
  loadInfos().then(refreshMenu);
}

// 点歌手：标签里有多位歌手时先左右列出，让用户选一位；只有一位就直接看这位歌手的歌曲。
let artistToken = 0;

async function toggleArtistMenu() {
  const track = currentTrack();
  if (!track) return;
  if (playlistOpen() && S.view !== 'folder') {
    closeMenus();
    return;
  }
  const token = ++artistToken;
  await loadInfos();
  if (token !== artistToken) return;
  const info = S.infos && S.infos.get(track.path);
  const names = splitArtists(info ? info.artist : '');
  if (!names.length) {
    showNote(S.infos ? '这首歌没有歌手标签' : '读取歌曲信息失败');
    return;
  }
  if (names.length > 1) {
    openPick(names);
    return;
  }
  openArtist(names[0]);
}

function openPick(names) {
  closeMenus();
  S.view = 'pick';
  el.songMenu.classList.remove('artist-pop');
  el.songMenu.innerHTML = `
    <div class="songs-h"><span><b>选择歌手</b></span><span>共 ${names.length} 位</span></div>
    <div class="picks">${names.map((n) => `<button class="pick" type="button" data-artist="${escapeHTML(n)}">${escapeHTML(n)}</button>`).join('')}</div>`;
  showPlaylistDrawer();
  el.artistBtn.classList.add('open');
}

function openArtist(name) {
  const list = S.artistMode && sameArtist(S.artistMode.artist, name) ? S.tracks : songsOfArtist(name);
  closeMenus();
  S.view = 'artist';
  S.viewArtist = name;
  S.viewList = list;
  S.songFocus = Math.max(0, list.findIndex((t) => t.path === currentPath()));
  renderSongMenu();
  showPlaylistDrawer();
  el.artistBtn.classList.add('open');
}

function syncArtistBtn() {
  el.artistBtn.classList.toggle('on', !!S.artistMode);
}

// enterArtistMode 把播放列表换成某位歌手的歌曲，右上角改为不会落盘的虚拟歌单目录。
// playIndex >= 0 表示用户在这个列表里直接点了某一首：播放那一首；
// 否则把正在播的歌转到列表第一位继续播，不在列表里就播第一首。
function enterArtistMode(list, name, playIndex = -1) {
  const cur = currentPath();
  S.artistMode = { artist: name };
  resetBag();
  syncArtistBtn();

  if (playIndex >= 0 && playIndex < list.length) {
    S.tracks = list.map((t) => ({ path: t.path, name: t.name }));
    goTo(playIndex, { autoplay: true });
    return;
  }
  const i = cur ? list.findIndex((t) => t.path === cur) : -1;
  if (i >= 0) {
    // 把正在播的歌转到歌手列表第一位：不打断当前播放，播完后按列表顺序继续下一首。
    const ordered = list.slice(i).concat(list.slice(0, i)).map((t) => ({ path: t.path, name: t.name }));
    S.tracks = ordered;
    S.viewList = ordered;
    S.index = 0;
    S.songFocus = 0;
    S.played.add(cur);
    refreshMenu();
    return;
  }
  S.tracks = list.map((t) => ({ path: t.path, name: t.name }));
  goTo(0, { autoplay: true });
}

// exitArtistMode 回到文件夹的全部歌曲，当前歌曲继续播放。
async function exitArtistMode() {
  if (!S.artistMode) return;
  const token = trackToken;
  S.artistMode = null;
  resetBag();
  syncArtistBtn();

  await refreshTracks();
  if (token !== trackToken) return;
  if (currentPath()) S.played.add(currentPath());
  if (S.index < 0 && S.tracks.length) {
    goTo(0, { autoplay: !el.audio.paused });
    return;
  }
  if (playlistOpen() && S.view !== 'pick') S.songFocus = Math.max(0, S.index);
  refreshMenu();
}

function toggleArtistPlayback() {
  if (S.view === 'artist') {
    const active = !!S.artistMode && sameArtist(S.artistMode.artist, S.viewArtist);
    if (active) exitArtistMode();
    else enterArtistMode(S.viewList, S.viewArtist);
  } else if (S.artistMode) {
    exitArtistMode();
  }
}

function playSong(i) {
  // closeMenus 会清掉弹层的视图状态，所以先把要用到的值取出来。
  const track = menuRows()[i];
  const artist = S.view === 'artist' ? S.viewArtist : '';
  const list = S.viewList;
  closeMenus();
  if (!track) return;
  if (artist && !(S.artistMode && sameArtist(S.artistMode.artist, artist))) {
    // 在候选列表里直接点歌：播放列表随之换成这个歌手的列表。
    enterArtistMode(list, artist, list.findIndex((t) => t.path === track.path));
    return;
  }
  const at = S.tracks.findIndex((t) => t.path === track.path);
  if (at >= 0) goTo(at, { autoplay: true });
}

/* ---------- 状态保存 ---------- */

let saveTimer = 0;

// 立即把播放状态发给后端；页面卸载或切到后台时不能等防抖定时器。
function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const track = currentTrack();
  const url = saveURL({
    folder: S.folder,
    track: track ? track.path : '',
    pos: el.audio.ended ? 0 : el.audio.currentTime || 0,
    volume: S.volume,
    mode: S.mode,
  });
  fetch(url, { keepalive: true }).catch(() => {});
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}

/* ---------- 弹层 ---------- */

function closeMenus() {
  closeSettings();
  closeSongMenu();
}

function bindDrag(node, onValue, { onStart, onEnd } = {}) {
  let activeId = null;
  const move = (ev) => { if (ev.pointerId === activeId) onValue(ev); };
  const end = (ev) => {
    if (ev.pointerId !== activeId) return;
    activeId = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    node.removeEventListener('lostpointercapture', end);
    onEnd?.(ev);
  };
  node.addEventListener('pointerdown', (e) => {
    if (activeId !== null) return;
    e.preventDefault();
    activeId = e.pointerId;
    try { node.setPointerCapture(e.pointerId); } catch { /* 某些 WebView 不支持 */ }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    node.addEventListener('lostpointercapture', end);
    onStart?.(e);
    onValue(e);
  });
}

const ratioX = (e, node) => Math.max(0, Math.min(1, (e.clientX - node.getBoundingClientRect().left) / node.clientWidth));

/* ---------- 事件 ---------- */

el.playBtn.addEventListener('click', toggle);
el.prevBtn.addEventListener('click', () => step(-1));
el.nextBtn.addEventListener('click', () => step(1));
el.modeBtn.addEventListener('click', () => setMode(nextMode(S.mode), { toast: true }));

el.audio.addEventListener('play', () => setPlaying(true));
el.audio.addEventListener('pause', () => { setPlaying(false); save(); });
el.audio.addEventListener('ended', onEnded);
el.audio.addEventListener('loadedmetadata', updateProgress);
el.audio.addEventListener('error', onAudioError);
el.audio.addEventListener('timeupdate', () => { if (!progressDragging) { updateProgress(); syncLyrics(); } });

let progressDragging = false;
bindDrag(el.bar, (e) => {
  if (!el.audio.duration) return;
  el.audio.currentTime = ratioX(e, el.bar) * el.audio.duration;
  updateProgress();
  syncLyrics();
}, {
  onStart: () => { progressDragging = true; },
  onEnd: () => { progressDragging = false; updateProgress(); syncLyrics(); },
});

bindDrag(el.volTrack, (e) => setVolume(ratioX(e, el.volTrack) * 100));

el.volBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMute();
});

el.titlebar.addEventListener('dblclick', (event) => {
  event.preventDefault();
  event.stopPropagation();
}, true);

el.coverBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openCoverViewer();
});

el.coverViewer.addEventListener('click', (e) => {
  e.stopPropagation();
  closeCoverViewer();
});

el.playlistBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleSongMenu();
});

el.playlistClose.addEventListener('click', (e) => {
  e.stopPropagation();
  closeSongMenu();
});

el.playlistBackdrop.addEventListener('click', (e) => {
  e.stopPropagation();
  closeSongMenu();
});

el.playlistDrawer.addEventListener('click', (e) => e.stopPropagation());

el.moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleSettingsMenu(el.moreBtn);
});

el.desktopMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleSettingsMenu(el.desktopMenuBtn);
});

el.settingsMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  const actionEl = e.target.closest('[data-set]');
  const action = actionEl ? actionEl.dataset.set : '';
  if (action === 'back') { S.settingsView = 'root'; S.sleepCustomOpen = false; renderSettings(); return; }
  if (action === 'theme') { setTheme(nextTheme(S.theme)); renderSettings(); return; }
  if (action === 'timer') { S.settingsView = 'timer'; renderSettings(); return; }
  if (action === 'rate') { S.settingsView = 'rate'; renderSettings(); return; }
  if (action === 'loop') {
    S.settingsView = S.trackLoopRemaining > 0 ? 'loop-cancel' : 'loop';
    renderSettings();
    return;
  }
  if (action === 'loop-keep') { S.settingsView = 'root'; renderSettings(); return; }
  if (action === 'loop-cancel-yes') { S.trackLoopRemaining = 0; S.settingsView = 'root'; renderSettings(); return; }
  if (action === 'sleep') { startSleepTimer(Number(actionEl.dataset.min)); return; }
  if (action === 'sleep-custom') { S.sleepCustomOpen = !S.sleepCustomOpen; renderSettings(); return; }
  if (action === 'sleep-start') { startSleepTimer(normalizeSleepMinutes(S.sleepCustom)); return; }
  if (action === 'sleep-cancel') { cancelSleepTimer(); renderSettings(); return; }
  if (action === 'lyric-timing') {
    closeMenus();
    if (S.timed && S.lines.length) enterLyricsEdit();
    else showNote('当前歌曲没有可调节的时间轴歌词');
    return;
  }

  const rm = e.target.closest('[data-remove]');
  if (rm) { e.stopPropagation(); removeFolder(rm.dataset.remove); return; }
  const open = e.target.closest('[data-open]');
  if (open) { closeMenus(); openFolder(open.dataset.open); return; }
  if (e.target.closest('[data-add]')) pickFolder();
});

el.settingsMenu.addEventListener('input', (e) => {
  if (e.target.id === 'sleepRange') {
    S.sleepCustom = normalizeSleepMinutes(e.target.value);
    const label = document.getElementById('sleepCustomValue');
    if (label) label.textContent = `${S.sleepCustom} 分钟`;
    return;
  }
  if (e.target.id === 'rateRange') {
    setTrackRate(e.target.value);
    const label = document.getElementById('rateValue');
    if (label) label.textContent = formatRate(S.trackRate);
    return;
  }
  if (e.target.id === 'loopRange') {
    setTrackLoopRemaining(e.target.value);
    const label = document.getElementById('loopValue');
    if (label) label.textContent = `${S.trackLoopRemaining} 次`;
  }
});

el.artistBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleArtistMenu();
});

el.matchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const track = currentTrack();
  if (!track) return;
  if (S.pill === 'match' || S.pill === 'none') matchLyrics(track);
});

el.lyrics.addEventListener('click', (e) => {
  const btn = e.target.closest('button.lyric-line');
  if (!btn) return;
  handleLyricTap(Number(btn.dataset.lyricI));
});

el.lyricsLeft.addEventListener('click', () => shiftLyrics(-1));
el.lyricsRight.addEventListener('click', () => shiftLyrics(1));
el.lyricsClose.addEventListener('click', exitLyricsEdit);
el.lyricsSave.addEventListener('click', saveLyricsEdit);

el.songMenu.addEventListener('click', (e) => {
  const folders = e.target.closest('[data-folders]');
  if (folders) { e.stopPropagation(); openPlaylistFolderPicker(); return; }
  const foldersBack = e.target.closest('[data-folders-back]');
  if (foldersBack) { e.stopPropagation(); S.view = 'folder'; renderSongMenu(); return; }
  const rm = e.target.closest('[data-remove]');
  if (rm) { e.stopPropagation(); removeFolder(rm.dataset.remove); return; }
  const folder = e.target.closest('[data-open]');
  if (folder) { e.stopPropagation(); closeMenus(); openFolder(folder.dataset.open); return; }
  if (e.target.closest('[data-add]')) { e.stopPropagation(); pickFolder(); return; }
  const play = e.target.closest('[data-play]');
  if (play) { e.stopPropagation(); toggleArtistPlayback(); return; }
  const pick = e.target.closest('[data-artist]');
  if (pick) { e.stopPropagation(); openArtist(pick.dataset.artist); return; }
  const row = e.target.closest('.song');
  if (row) playSong(Number(row.dataset.i));
});

el.songMenu.addEventListener('mouseover', (e) => {
  const row = e.target.closest('.song');
  if (!row) return;
  const i = Number(row.dataset.i);
  if (i === S.songFocus) return;
  S.songFocus = i;
  focusSongRow();
});

const clearSongTouch = () => {
  for (const row of el.songMenu.querySelectorAll('.song.touching')) row.classList.remove('touching');
};
el.songMenu.addEventListener('pointerdown', (e) => {
  const row = e.target.closest('.song');
  if (row) row.classList.add('touching');
});
document.addEventListener('pointerup', clearSongTouch);
document.addEventListener('pointercancel', clearSongTouch);

el.drop.addEventListener('click', pickFolder);
document.addEventListener('click', closeMenus);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (S.editingLyrics) {
      exitLyricsEdit();
      return;
    }
    if (!el.coverViewer.hidden) {
      closeCoverViewer();
      return;
    }
    return closeMenus();
  }

  // 歌曲列表打开时：↑↓ 选行、Enter 播放。
  const rows = menuRows();
  if (playlistOpen() && S.view !== 'folders' && S.view !== 'pick' && rows.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = rows.length;
      if (S.songFocus < 0 || S.songFocus >= n) S.songFocus = Math.max(0, S.index);
      else S.songFocus = (S.songFocus + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      focusSongRow();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (S.songFocus >= 0 && S.songFocus < rows.length) playSong(S.songFocus);
      return;
    }
  }

  // 焦点在按钮上时，空格本身就会触发点击，不能再叠加一次全局切换。
  if (e.key === ' ' && !e.target.closest('button, input, a, [role="button"]')) {
    e.preventDefault();
    toggle();
  }
});

// Android 系统返回键：先收起已打开的浮层（尤其是歌曲列表），不直接退出 App。
window.__handleAndroidBack = () => {
  if (S.editingLyrics) { exitLyricsEdit(); return true; }
  if (!el.coverViewer.hidden) { closeCoverViewer(); return true; }
  if (playlistOpen()) { closeSongMenu(); return true; }
  if (!el.settingsMenu.hidden) { closeSettings(); return true; }
  return false;
};

// 应用已运行时，再从系统「打开方式」选择音频文件会走这个事件。
try {
  Events.On('opened-file', (event) => {
    const data = event && event.data;
    const path = typeof data === 'string' ? data : (data && data.path) || '';
    if (path) {
      fetch('/api/opened-file').catch(() => {});
      openFileFromOS(path);
    }
  });
} catch { /* 非 Wails 预览环境没有事件总线 */ }

window.addEventListener('beforeunload', flushSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});

/* ---------- 启动 ---------- */

(async function boot() {
  try {
    const data = await api('/api/bootstrap');
    const openedFile = data.openedFile || '';
    S.platform = data.platform;
    document.body.classList.add(S.platform === 'darwin' ? 'mac' : S.platform);
    S.folders = data.folders;
    S.folder = data.folder;
    setMode(data.mode || 'order');
    setVolume(data.volume ?? 68);
    if (openedFile) await openFileFromOS(openedFile);
    else if (S.folder) await openFolder(S.folder);
    else {
      el.drop.hidden = false;
      el.lyricsWrap.hidden = true;
      el.progress.classList.add('off');
      for (const b of [el.prevBtn, el.playBtn, el.nextBtn, el.modeBtn, el.playlistBtn]) b.disabled = true;
    }
  } catch (err) {
    console.error('启动失败', err);
    el.title.textContent = '无法连接本地服务';
  }
})();
