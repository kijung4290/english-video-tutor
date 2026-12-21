'use strict';
// 영상 영어 공부 — Electron 메인 프로세스: 창, 설정·API 키 저장, 받아쓰기·해석 작업 실행
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Store } = require('./src/core/store');
const { Pipeline } = require('./src/core/pipeline');
const { PROVIDERS, providerInfo, listModels, chatJSON } = require('./src/core/providers');
const { LEVELS, SITUATIONS, writingTutorPrompt, normalizeTutorResult } = require('./src/core/prompts');
const { TutorStore } = require('./src/core/tutorStore');
const { getDateKey, getDailyChallenge, calcStreak } = require('./src/core/dailyPrompts');
const { findFfmpeg } = require('./src/core/media');
const { checkLocal, validPython } = require('./src/core/transcribe');
const { parseYoutubeUrl, findYtDlp } = require('./src/core/youtube');
const { startUpdates } = require('./src/core/updater');

const UPDATE_REPO = 'kijung4290/english-video-tutor';
const RENDERER_INDEX = path.join(__dirname, 'renderer', 'index.html');

const VIDEO_EXT = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'mp3', 'm4a', 'wav'];
const DEFAULTS = {
  llm: { provider: 'openai', model: '' },
  models: {},          // 회사별로 마지막에 고른 모델
  bases: {},           // Ollama·직접 입력 주소
  asr: { engine: 'local', localModel: 'small', python: 'py -3', apiProvider: 'openai', apiModel: 'whisper-1', lang: 'en' },
  level: 'intermediate',
  batchSize: 6,
  autoAnalyze: false,
  ffmpeg: '',
  ytdlp: '',
};

let win, store, tutorStore, pipeline, settings, keys = {}, ffmpegPath, ytdlpTool;
// 시험할 때만 쓰는 설정 폴더 (평소 설정을 건드리지 않게)
if (process.env.EVT_USER_DATA) app.setPath('userData', process.env.EVT_USER_DATA);
const userFile = name => path.join(app.getPath('userData'), name);

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(userFile('settings.json'), 'utf8'));
    const s = { ...DEFAULTS, ...saved, llm: { ...DEFAULTS.llm, ...saved.llm }, asr: { ...DEFAULTS.asr, ...saved.asr },
      models: { ...(saved.models || {}) }, bases: { ...(saved.bases || {}) } };
    if (!PROVIDERS[s.llm.provider]) s.llm = { ...DEFAULTS.llm }; // 없어진 회사를 고른 채 저장된 경우
    if (!LEVELS[s.level]) s.level = DEFAULTS.level;
    return s;
  } catch (_) { return JSON.parse(JSON.stringify(DEFAULTS)); }
}
function saveSettings() { fs.writeFileSync(userFile('settings.json'), JSON.stringify(settings, null, 2)); }

// API 키는 Windows 사용자 계정으로 암호화(safeStorage)해서 keys.json에 둔다.
function loadKeys() {
  try { keys = JSON.parse(fs.readFileSync(userFile('keys.json'), 'utf8')); } catch (_) { keys = {}; }
}
function getKey(provider) {
  if (!keys[provider]) return '';
  try { return safeStorage.decryptString(Buffer.from(keys[provider], 'base64')); } catch (_) { return ''; }
}
function setKey(provider, key) {
  providerInfo(provider);
  key = String(key || '').trim();
  if (!key) delete keys[provider];
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('이 PC에서 키 암호화를 쓸 수 없어서 저장하지 않았어요.');
    keys[provider] = safeStorage.encryptString(key).toString('base64');
  }
  fs.writeFileSync(userFile('keys.json'), JSON.stringify(keys));
}

// 주소를 바꿀 수 있는 곳은 내 PC·직접 입력뿐이다 (저장된 클라우드 키가 다른 주소로 가지 않게)
const EDITABLE_BASE = ['ollama', 'custom'];
const baseFor = id => (EDITABLE_BASE.includes(id) ? settings.bases[id] : undefined);

function llmConfig() {
  const id = settings.llm.provider;
  return { provider: id, model: settings.llm.model, base: baseFor(id), apiKey: getKey(id) };
}

function emit(type, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('evt', { type, ...payload });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 980, minHeight: 640, backgroundColor: '#ECEEF2', title: '영상 영어 공부', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 바깥 주소는 앱 안에서 열지 않고 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message || String(e) }; }
  });
}

function publicSettings() {
  return {
    settings,
    keys: Object.fromEntries(Object.keys(PROVIDERS).map(id => [id, !!keys[id]])),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { label: p.label, kind: p.kind, base: p.base, needsKey: p.needsKey, keyUrl: p.keyUrl || '' }])),
    levels: LEVELS,
  };
}

function registerIpc() {
  handle('settings:get', () => publicSettings());
  handle('settings:set', patch => {
    patch = patch || {};
    // 화면에서 오는 값은 모양까지 확인한다 (설정은 실행할 프로그램·키를 보낼 주소를 정하기 때문)
    const isStr = v => typeof v === 'string' && v.length <= 300;
    const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
    for (const k of ['llm', 'models', 'bases', 'asr']) if (k in patch && !isObj(patch[k])) throw new Error('설정 값이 올바르지 않아요.');
    if (patch.llm) {
      if (patch.llm.provider !== undefined) providerInfo(patch.llm.provider);
      if (patch.llm.model !== undefined && !isStr(patch.llm.model)) throw new Error('모델 이름이 올바르지 않아요.');
    }
    if (patch.models && Object.entries(patch.models).some(([id, m]) => !PROVIDERS[id] || !isStr(m))) throw new Error('모델 이름이 올바르지 않아요.');
    if (patch.asr) {
      const a = patch.asr;
      if (a.engine !== undefined && !['local', 'api'].includes(a.engine)) throw new Error('받아쓰기 방식을 다시 골라 주세요.');
      if (a.localModel !== undefined && !/^[a-z0-9][a-z0-9.-]{0,40}$/i.test(a.localModel)) throw new Error('Whisper 모델 이름이 올바르지 않아요.');
      if (a.apiModel !== undefined && !isStr(a.apiModel)) throw new Error('받아쓰기 모델 이름이 올바르지 않아요.');
      if (a.lang !== undefined && !/^[a-z]{2,3}$/.test(a.lang)) throw new Error('언어 코드가 올바르지 않아요.');
    }
    if (patch.bases) {
      for (const [id, url] of Object.entries(patch.bases)) {
        if (!EDITABLE_BASE.includes(id)) throw new Error('이 회사의 주소는 바꿀 수 없어요.');
        if (!/^https?:\/\/[^\s]+$/i.test(String(url))) throw new Error('주소는 http:// 또는 https:// 로 시작해야 해요.');
      }
    }
    if (patch.asr && 'python' in patch.asr && !validPython(patch.asr.python)) throw new Error('파이썬 명령은 py·python 또는 실제 있는 python.exe 경로만 쓸 수 있어요.');
    if (patch.asr && patch.asr.apiProvider && !['openai', 'groq', 'custom'].includes(patch.asr.apiProvider)) throw new Error('받아쓰기 API 회사를 다시 골라 주세요.');
    if ('ffmpeg' in patch && patch.ffmpeg && !(/ffmpeg(\.exe)?$/i.test(patch.ffmpeg) && fs.existsSync(patch.ffmpeg))) throw new Error('ffmpeg.exe 파일 경로를 적어 주세요.');
    if ('ytdlp' in patch && patch.ytdlp && !(/yt-dlp(\.exe)?$/i.test(patch.ytdlp) && fs.existsSync(patch.ytdlp))) throw new Error('yt-dlp.exe 파일 경로를 적어 주세요.');
    if ('level' in patch && !LEVELS[patch.level]) throw new Error('수준을 다시 골라 주세요.');
    if ('batchSize' in patch) patch.batchSize = Math.max(1, Math.min(12, Math.round(+patch.batchSize) || 6));
    if ('autoAnalyze' in patch) patch.autoAnalyze = Boolean(patch.autoAnalyze);
    const allowed = ['llm', 'models', 'bases', 'asr', 'level', 'batchSize', 'autoAnalyze', 'ffmpeg', 'ytdlp'];
    for (const k of Object.keys(patch || {})) {
      if (!allowed.includes(k)) continue;
      settings[k] = typeof patch[k] === 'object' && !Array.isArray(patch[k]) ? { ...settings[k], ...patch[k] } : patch[k];
    }
    if (settings.llm.model) settings.models[settings.llm.provider] = settings.llm.model;
    if ('ffmpeg' in (patch || {})) ffmpegPath = undefined;
    if ('ytdlp' in (patch || {}) || (patch.asr && 'python' in patch.asr)) ytdlpTool = undefined;
    saveSettings();
    return publicSettings();
  });
  handle('key:set', (provider, key) => { setKey(provider, key); return publicSettings(); });
  handle('models:list', provider => listModels({ provider, base: baseFor(provider), apiKey: getKey(provider) }));
  handle('llm:test', async () => {
    const r = await chatJSON(llmConfig(), { system: 'Reply with JSON only.', user: 'Return {"ok": true, "word": "hello", "meaning_ko": "안녕"}', maxTokens: 200 }, { tries: 1, timeoutMs: 60000 });
    return r;
  });
  handle('tools:check', async () => {
    ffmpegPath = findFfmpeg(settings.ffmpeg);
    ytdlpTool = findYtDlp({ custom: settings.ytdlp, python: settings.asr.python });
    return { ffmpeg: ffmpegPath, ytdlp: ytdlpTool ? { version: ytdlpTool.version, cmd: ytdlpTool.cmd } : null, whisper: await checkLocal(settings.asr.python) };
  });
  handle('pick:video', async () => {
    const r = await dialog.showOpenDialog(win, { title: '공부할 영상 고르기', properties: ['openFile'], filters: [{ name: '영상·소리', extensions: VIDEO_EXT }] });
    return r.canceled ? '' : r.filePaths[0];
  });
  handle('pick:subtitle', async () => {
    const r = await dialog.showOpenDialog(win, { title: '자막 파일 고르기 (선택)', properties: ['openFile'], filters: [{ name: '자막', extensions: ['srt', 'vtt'] }] });
    return r.canceled ? '' : r.filePaths[0];
  });
  handle('project:create', ({ videoPath, subtitlePath }) => {
    if (!videoPath || !fs.existsSync(videoPath)) throw new Error('영상 파일을 찾지 못했어요.');
    if (!VIDEO_EXT.includes(path.extname(videoPath).slice(1).toLowerCase())) throw new Error('영상(mp4·mkv·mov·webm 등)이나 소리 파일을 넣어 주세요.');
    if (subtitlePath && !/\.(srt|vtt)$/i.test(subtitlePath)) throw new Error('자막은 .srt나 .vtt 파일만 쓸 수 있어요.');
    const p = store.create({ videoPath, subtitlePath });
    pipeline.run(p.id).catch(() => {});
    return { id: p.id };
  });
  handle('project:createYoutube', ({ url, useSubs }) => {
    const yt = parseYoutubeUrl(url);
    const p = store.create({ videoPath: '', title: `유튜브 영상 (${yt.videoId})`, sourceUrl: yt.url, preferYoutubeSub: useSubs !== false });
    pipeline.run(p.id).catch(() => {});
    return { id: p.id };
  });
  handle('project:list', () => store.list().map(p => ({ ...p, running: pipeline.running(p.id) })));
  handle('project:get', id => {
    const p = store.load(id);
    return { ...p, running: pipeline.running(id), videoUrl: p.videoPath && fs.existsSync(p.videoPath) ? pathToFileURL(p.videoPath).href : '' };
  });
  handle('project:delete', async id => { await pipeline.stop(id); store.remove(id); return true; });
  handle('project:mark', (id, patch) => {
    const p = store.load(id);
    if (patch.lastSentence !== undefined) p.lastSentence = String(patch.lastSentence);
    if (patch.star) { const s = p.sentences.find(x => x.id === patch.star.id); if (s) s.star = !!patch.star.on; }
    if (patch.relink) {
      if (!fs.existsSync(patch.relink)) throw new Error('영상 파일을 찾지 못했어요.');
      if (!VIDEO_EXT.includes(path.extname(patch.relink).slice(1).toLowerCase())) throw new Error('영상(mp4·mkv·mov·webm 등)이나 소리 파일을 골라 주세요.');
      p.videoPath = patch.relink;
    }
    store.save(p);
    return true;
  });
  handle('run:start', (id, opts) => { pipeline.run(id, { analyzeAll: !!(opts && opts.analyzeAll) }).catch(() => {}); return true; });
  handle('run:overview', id => pipeline.buildOverview(id));
  handle('run:cancel', id => { pipeline.cancel(id); return true; });
  handle('run:reanalyze', (id, sid) => pipeline.reanalyze(id, sid));
  handle('export', async (id, kind, onlyStars) => {
    const p = store.load(id);
    const list = p.sentences.filter(s => s.analysis && (!onlyStars || s.star));
    if (!list.length) throw new Error(onlyStars ? '별표한 문장이 없어요.' : '아직 풀린 문장이 없어요.');
    const base = (p.overview && p.overview.title_ko) || p.title;
    const r = await dialog.showSaveDialog(win, { title: '내보내기', defaultPath: base.replace(/[\\/:*?"<>|]/g, '_') + (kind === 'csv' ? '_단어장.csv' : '_공부노트.md'),
      filters: kind === 'csv' ? [{ name: 'CSV (엑셀·Anki)', extensions: ['csv'] }] : [{ name: 'Markdown', extensions: ['md'] }] });
    if (r.canceled) return '';
    fs.writeFileSync(r.filePath, kind === 'csv' ? toCsv(list) : toMarkdown(p, list), 'utf8');
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  });
  handle('open:external', url => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; });
  handle('tutor:list', () => tutorStore.list());
  handle('tutor:daily', offset => {
    const dateKey = getDateKey();
    return { dateKey, challenge: getDailyChallenge(dateKey, offset), ...calcStreak(tutorStore.list(), dateKey) };
  });
  handle('tutor:ask', async input => {
    input = input || {};
    const text = String(input.text || '').trim();
    const intent = String(input.intent || '').trim().slice(0, 500);
    const situation = SITUATIONS[input.situation] ? input.situation : 'daily';
    const dailyKey = /^\d{4}-\d{2}-\d{2}$/.test(String(input.dailyKey || '')) ? String(input.dailyKey) : '';
    if (!text) throw new Error('하고 싶은 말을 영어로 먼저 적어 주세요.');
    if (text.length > 2000) throw new Error('문장이 너무 길어요. 2,000자 이내로 나눠서 물어봐 주세요.');
    const raw = await chatJSON(llmConfig(), writingTutorPrompt({ text, intent, situation, level: settings.level }));
    const result = normalizeTutorResult(raw);
    return tutorStore.add({ text, intent, situation, dailyKey, result });
  });
  handle('tutor:star', (id, on) => tutorStore.setStar(String(id || ''), Boolean(on)));
  handle('tutor:delete', id => tutorStore.remove(String(id || '')));
}

function csvCell(v) {
  let s = String(v === undefined || v === null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 엑셀 수식으로 읽히지 않게
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(list) {
  const rows = [['단어', '표제어', '품사', '뜻', '메모', '문장', '해석']];
  const seen = new Set();
  list.forEach(s => s.analysis.words.forEach(w => {
    const k = (w.lemma || w.word).toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    rows.push([w.word, w.lemma, w.pos, w.meaning, w.note, s.text, s.analysis.translation]);
  }));
  return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}
function toMarkdown(p, list) {
  const o = p.overview || {};
  const t = s => { const m = Math.floor(s / 60), x = Math.floor(s % 60); return m + ':' + String(x).padStart(2, '0'); };
  let md = `# ${o.title_ko || p.title}\n\n- 영상: ${p.sourceUrl || path.basename(p.videoPath || '')}\n- 난이도: ${o.level || ''} ${o.level_reason ? '— ' + o.level_reason : ''}\n\n${o.summary_ko || ''}\n\n`;
  const kws = (o.keywords || []).filter(k => k && k.word);
  if (kws.length) md += '## 핵심 단어\n\n' + kws.map(k => `- **${k.word}** ${k.meaning || ''}${k.why ? ' — ' + k.why : ''}`).join('\n') + '\n\n';
  md += '## 문장\n\n';
  list.forEach(s => {
    const a = s.analysis;
    md += `### [${t(s.start)}] ${s.star ? '⭐ ' : ''}${s.text}\n\n> ${a.translation}\n\n`;
    if (a.chunks.length) md += a.chunks.map(c => `${c.en} / ${c.ko}`).join(' ∣ ') + '\n\n';
    if (a.words.length) md += a.words.map(w => `- **${w.word}**${w.pos ? ' (' + w.pos + ')' : ''} ${w.meaning}${w.note ? ' — ' + w.note : ''}`).join('\n') + '\n\n';
    if (a.grammar.length) md += a.grammar.map(g => `- 문법 · **${g.point}**${g.part ? ' `' + g.part + '`' : ''}: ${g.explain}`).join('\n') + '\n\n';
    if (a.expressions.length) md += a.expressions.map(e => `- 표현 · **${e.phrase}**: ${e.meaning}`).join('\n') + '\n\n';
    if (a.pronunciation) md += `- 발음 · ${a.pronunciation}\n\n`;
  });
  return md;
}

// 앱은 하나만 띄운다 (두 개가 같은 공부 기록을 동시에 고치지 않게). 두 번째로 켜면 원래 창을 앞으로 가져온다.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (!gotLock) return;
  // 카메라·마이크·알림 같은 권한은 쓰지 않으므로 모두 거절한다
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  settings = loadSettings();
  loadKeys();
  store = new Store(userFile('projects'));
  tutorStore = new TutorStore(userFile('tutor-history.json'));
  pipeline = new Pipeline({
    store, emit, getSettings: () => settings, llmConfig, asrKey: getKey,
    ffmpeg: () => (ffmpegPath === undefined ? (ffmpegPath = findFfmpeg(settings.ffmpeg)) : ffmpegPath),
    ytdlp: () => (ytdlpTool === undefined ? (ytdlpTool = findYtDlp({ custom: settings.ytdlp, python: settings.asr.python })) : ytdlpTool),
  });
  // 지난번에 하다 만 작업은 상태만 '멈춤'으로 바꿔 둔다 (사용자가 [이어서 풀기]로 다시 시작)
  store.list().forEach(s => {
    if (['downloading', 'transcribing', 'analyzing', 'new'].includes(s.status)) { const p = store.load(s.id); p.status = p.sentences.length ? 'partial' : 'error'; p.error = p.error || '앱이 꺼져서 멈췄어요.'; store.save(p); }
  });
  registerIpc();
  startUpdates({ repository: UPDATE_REPO, rendererFile: RENDERER_INDEX });
  createWindow();
});
// 닫을 때 받아쓰기(파이썬)·ffmpeg가 남아 CPU를 계속 쓰지 않게 작업을 모두 멈춘 뒤 끝낸다
let quitting = false;
app.on('before-quit', e => {
  if (quitting || !pipeline || !pipeline.jobs.size) return;
  e.preventDefault();
  quitting = true;
  Promise.race([pipeline.stopAll(), new Promise(r => setTimeout(r, 5000))]).finally(() => app.quit());
});
app.on('window-all-closed', () => app.quit());
