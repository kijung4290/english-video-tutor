'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fromWords, fromSegments, parseSubtitles, joinWords } = require('../src/core/sentences');
const P = require('../src/core/providers');
const { sentencesPrompt, normalizeAnalysis, overviewPrompt } = require('../src/core/prompts');
const { Store } = require('../src/core/store');
const { Pipeline } = require('../src/core/pipeline');

const W = (text, t0 = 0, step = 0.3) => text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + 0.25 }));

test('단어 → 문장: 문장 부호에서 끊고 줄임말에서는 안 끊는다', () => {
  const s = fromWords(W('Hello Mr. Kim. How are you doing today? I am fine, thanks.'));
  assert.deepStrictEqual(s.map(x => x.text), ['Hello Mr. Kim.', 'How are you doing today?', 'I am fine, thanks.']);
  assert.equal(s[0].start, 0);
  assert.ok(s[1].start > s[0].end);
});

test('단어 → 문장: 긴 침묵에서도 끊고, 너무 짧은 조각은 앞에 붙인다', () => {
  const a = W('so we started the project', 0), b = W('and then everything changed', 5);
  const s = fromWords([...a, ...b]);
  assert.equal(s.length, 2, '1.2초 넘는 침묵');
  const t = fromWords(W('I really think this is great. Yeah.'));
  assert.equal(t.length, 1, 'Yeah. 는 앞 문장에 붙음');
});

test('단어 → 문장: 마침표 없는 긴 말은 쉼표나 40단어에서 나눈다', () => {
  const long = Array.from({ length: 90 }, (_, i) => 'word' + i + (i === 30 ? ',' : '')).join(' ');
  const s = fromWords(W(long, 0, 0.2));
  assert.ok(s.length >= 3);
  assert.ok(s.every(x => x.text.split(' ').length <= 40));
});

test('단어 이어 붙이기: 받아쓰기 공백 정리', () => {
  assert.equal(joinWords(['I', 'do', "n't", 'know', ',', 'really', '.']), "I don't know, really.");
});

test('자막 파일: SRT·VTT, 태그·효과음 제거, 유튜브식 되풀이 정리', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\n<i>Hello there.</i> [Music]\n\n2\n00:00:03,500 --> 00:00:05,000\nHow are you?\n';
  assert.deepStrictEqual(parseSubtitles(srt).map(x => x.text), ['Hello there.', 'How are you?']);
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nwe are going\n\n00:02.000 --> 00:04.000 align:start\nwe are going to learn today\n';
  const segs = parseSubtitles(vtt);
  assert.deepStrictEqual(segs.map(x => x.text), ['we are going', 'to learn today']);
  const sens = fromSegments([{ start: 0, end: 4, text: 'One sentence here. And another one.' }]);
  assert.equal(sens.length, 2); assert.ok(sens[1].start > 1.5);
});

test('AI 요청 만들기: 회사별 주소·인증·JSON 모드', () => {
  const prompt = { system: 'S', user: 'U' };
  const o = P.buildChatRequest({ provider: 'openai', model: 'gpt-x', apiKey: 'k' }, prompt);
  assert.equal(o.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(o.init.headers.authorization, 'Bearer k');
  assert.deepStrictEqual(JSON.parse(o.init.body).response_format, { type: 'json_object' });
  const a = P.buildChatRequest({ provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: 'k' }, prompt);
  assert.equal(a.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(a.init.headers['x-api-key'], 'k');
  assert.equal(JSON.parse(a.init.body).system, 'S');
  const g = P.buildChatRequest({ provider: 'gemini', model: 'gemini-x', apiKey: 'k' }, prompt);
  assert.match(g.url, /models\/gemini-x:generateContent$/);
  assert.equal(JSON.parse(g.init.body).generationConfig.responseMimeType, 'application/json');
  const l = P.buildChatRequest({ provider: 'ollama', model: 'qwen', base: 'http://localhost:11434/' }, prompt);
  assert.equal(l.url, 'http://localhost:11434/api/chat');
  const c = P.buildChatRequest({ provider: 'custom', model: 'm', base: 'http://localhost:1234/v1' }, prompt);
  assert.equal(c.init.headers.authorization, undefined);
  assert.throws(() => P.buildChatRequest({ provider: 'openai', model: 'm' }, prompt), /API 키/);
  assert.throws(() => P.buildChatRequest({ provider: 'openai', apiKey: 'k' }, prompt), /모델/);
});

test('모델 답에서 JSON 꺼내기', () => {
  assert.deepStrictEqual(P.extractJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepStrictEqual(P.extractJSON('여기 있어요: {"a":{"b":"}"}} 끝'), { a: { b: '}' } });
  assert.throws(() => P.extractJSON('{"a":'), /끊겼어요/);
  assert.equal(P.readChatResponse('anthropic', { content: [{ type: 'text', text: 'x' }] }), 'x');
  assert.equal(P.readChatResponse('gemini', { candidates: [{ content: { parts: [{ text: 'y' }] } }] }), 'y');
});

test('chatJSON: 429면 다시 시도하고, 401이면 바로 멈춘다', async () => {
  let n = 0;
  const fetch429 = async () => (++n < 2 ? { ok: false, status: 429, text: async () => '{"error":{"message":"slow"}}' }
    : { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }) });
  const cfg = { provider: 'groq', model: 'm', apiKey: 'k' };
  const r = await P.chatJSON(cfg, { system: 's', user: 'u' }, { fetchImpl: fetch429, tries: 3 });
  assert.deepStrictEqual(r, { ok: true }); assert.equal(n, 2);
  let m = 0;
  const fetch401 = async () => { m++; return { ok: false, status: 401, text: async () => 'bad key' }; };
  await assert.rejects(P.chatJSON(cfg, { system: 's', user: 'u' }, { fetchImpl: fetch401 }), /키가 맞지/);
  assert.equal(m, 1);
});

test('요청 문구와 답 다듬기', () => {
  const pr = sentencesPrompt([{ id: 's1', text: 'Hi.' }], { level: 'beginner', before: 'x' });
  assert.match(pr.user, /"id": "s1"/); assert.match(pr.user, /초급/);
  assert.match(overviewPrompt([{ text: 'a b' }]).user, /keywords/);
  const n = normalizeAnalysis({ translation: '안녕', words: [{ word: 'hi' }, { meaning: 'x' }], chunks: 'bad' });
  assert.equal(n.words.length, 1); assert.deepStrictEqual(n.chunks, []); assert.equal(n.pronunciation, '');
});

test('파이프라인: 자막 → 개요 → 묶음 해석, 중간 실패 뒤 이어서 하기', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-'));
  const store = new Store(path.join(root, 'projects'));
  const sub = path.join(root, 'a.srt');
  fs.writeFileSync(sub, '1\n00:00:00,000 --> 00:00:04,000\nFirst one here. Second one now.\n\n2\n00:00:04,000 --> 00:00:08,000\nThird sentence comes. Fourth is last.\n');
  const p = store.create({ videoPath: path.join(root, 'video.mp4'), subtitlePath: sub });
  let fail = true;
  const chat = async (cfg, prompt) => {
    if (/keywords/.test(prompt.user)) return { title_ko: '테스트', keywords: [{ word: 'one', meaning: '하나' }] };
    const items = JSON.parse(prompt.user.split('문장:\n').pop()).map(x => ({ id: x.id, translation: '해석 ' + x.id }));
    if (fail && items.some(x => x.id === 's3')) { fail = false; throw new Error('잠깐 실패'); }
    return { items };
  };
  const events = [];
  const pipe = new Pipeline({ store, chat, emit: (c, x) => events.push([c, x]), getSettings: () => ({ asr: {}, level: 'intermediate', batchSize: 2, autoAnalyze: true }), llmConfig: () => ({}), ffmpeg: () => null });
  await pipe.run(p.id);
  let q = store.load(p.id);
  assert.equal(q.sentences.length, 4);
  assert.equal(q.overview.title_ko, '테스트');
  assert.equal(q.status, 'partial'); assert.match(q.error, /잠깐 실패/);
  assert.equal(q.sentences.filter(s => s.analysis).length, 2, '첫 묶음은 저장됨');
  await pipe.run(p.id, { analyzeAll: true });
  q = store.load(p.id);
  assert.equal(q.status, 'ready');
  assert.deepStrictEqual(q.sentences.map(s => s.analysis.translation), ['해석 s1', '해석 s2', '해석 s3', '해석 s4']);
  assert.ok(events.some(([c]) => c === 'sentences'));
  // 한 문장 다시 풀기 실패 시 원래 해석 유지
  pipe.chat = async () => { throw new Error('x'); };
  await assert.rejects(pipe.reanalyze(p.id, 's2'));
  assert.equal(store.load(p.id).sentences[1].analysis.translation, '해석 s2');
  // 목록·삭제
  assert.equal(store.list()[0].done, 4);
  store.remove(p.id); assert.equal(store.list().length, 0);
});

test('점검 반영: no. 문장 끝, 쉼표 없는 41단어, 자막 단어 경계, 따옴표 경로', () => {
  assert.equal(fromWords(W('I said no. Then she left the room.')).length, 2);
  const s = fromWords(W(Array.from({ length: 41 }, (_, i) => 'w' + i).join(' '), 0, 0.2));
  assert.ok(s.every(x => x.text.split(' ').length >= 3), '1단어짜리 문장 없음');
  const segs = parseSubtitles('1\n00:00:00,000 --> 00:00:01,000\nSo\n\n2\n00:00:01,000 --> 00:00:03,000\nSorry about that\n');
  assert.deepStrictEqual(segs.map(x => x.text), ['So', 'Sorry about that']);
  const { splitCmd, validPython } = require('../src/core/transcribe');
  assert.deepStrictEqual(splitCmd(String.raw`"C:\Program Files\Python312\python.exe" -u`), [String.raw`C:\Program Files\Python312\python.exe`, ['-u']]);
  assert.deepStrictEqual(splitCmd('py -3'), ['py', ['-3']]);
  assert.ok(validPython('py -3')); assert.ok(validPython('py -3.12-64')); assert.ok(validPython('python'));
  assert.ok(!validPython('cmd /c calc'));
  assert.ok(!validPython('py -c "import os"'), '인자로 코드 실행 금지');
  assert.ok(!validPython('python -m pip install evil'), '모듈 실행 금지');
  assert.ok(!validPython(String.raw`C:\Windows\System32\calc.exe`), 'python이 아닌 실행 파일 금지');
});

test('점검 반영: 실행 중 stop은 작업이 끝날 때까지 기다린다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-'));
  const store = new Store(path.join(root, 'projects'));
  const sub = path.join(root, 'a.srt');
  fs.writeFileSync(sub, '1\n00:00:00,000 --> 00:00:02,000\nOne two three. Four five six.\n');
  const p = store.create({ videoPath: path.join(root, 'v.mp4'), subtitlePath: sub });
  const chat = (cfg, prompt, { signal }) => new Promise((res, rej) => { signal.addEventListener('abort', () => setTimeout(() => rej(new Error('취소했어요.')), 50)); });
  const pipe = new Pipeline({ store, chat, emit: () => {}, getSettings: () => ({ asr: {}, batchSize: 2, autoAnalyze: true }), llmConfig: () => ({}), ffmpeg: () => null });
  pipe.run(p.id);
  await new Promise(r => setTimeout(r, 30));
  assert.ok(pipe.running(p.id));
  await pipe.stop(p.id);
  assert.ok(!pipe.running(p.id));
  store.remove(p.id);
  assert.equal(fs.existsSync(path.join(root, 'projects', p.id)), false, '지운 뒤 다시 저장되지 않음');
  assert.throws(() => pipe.run('zz-missing-1'), /찾지 못했어요/); assert.ok(!pipe.running('zz-missing-1'));
});

// ── 2차 점검 반영 ──────────────────────────────────────────
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const chatOk = content => res(200, { choices: [{ message: { content }, finish_reason: 'stop' }] });

test('chatJSON: 400(요청 형식 오류)은 다시 시도하지 않는다', async () => {
  let n = 0;
  await assert.rejects(P.chatJSON({ provider: 'openai', model: 'm', apiKey: 'k' }, { system: 's', user: 'u' },
    { fetchImpl: async () => { n++; return res(400, { error: { message: 'Invalid value for temperature' } }); } }), /오류 400/);
  assert.equal(n, 1);
});

test('chatJSON: 출력 한도 초과 400이면 한도를 낮춰(8192 → 4096) 다시 보낸다', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body); seen.push(b.max_tokens);
    if (b.max_tokens > 4096) return res(400, { error: { message: 'max_tokens: 11800 > 4096, which is the maximum allowed' } });
    return res(200, { content: [{ type: 'text', text: '{"ok":1}' }], stop_reason: 'end_turn' });
  };
  const r = await P.chatJSON({ provider: 'anthropic', model: 'claude-old', apiKey: 'k' }, { system: 's', user: 'u', maxTokens: 11800 }, { fetchImpl });
  assert.deepStrictEqual(r, { ok: 1 });
  assert.deepStrictEqual(seen, [11800, 8192, 4096]);
});

test('Claude 요청은 temperature를 보내지 않고, 다른 회사도 temperature 미지원 400이면 빼고 다시 보낸다', async () => {
  const anth = JSON.parse(P.buildChatRequest({ provider: 'anthropic', model: 'claude-opus-4-7', apiKey: 'k' }, { system: 's', user: 'u' }).init.body);
  assert.equal('temperature' in anth, false);

  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const b = JSON.parse(init.body);
    bodies.push(b);
    if ('temperature' in b) return res(400, { error: { message: 'temperature is deprecated for this model' } });
    return chatOk('{"ok":true}');
  };
  const r = await P.chatJSON({ provider: 'openrouter', model: 'anthropic/claude-next', apiKey: 'k' }, { system: 's', user: 'u' }, { fetchImpl });
  assert.deepStrictEqual(r, { ok: true });
  assert.equal(bodies.length, 2);
  assert.equal('temperature' in bodies[0], true);
  assert.equal('temperature' in bodies[1], false);
});

test('chatJSON: 답이 잘렸으면 다시 보내지 않고 TRUNCATED, JSON이 아니면 다시 시도', async () => {
  let n = 0;
  const cut = async () => { n++; return res(200, { choices: [{ message: { content: '{"items":[{"id":"s1","translation":"안' }, finish_reason: 'length' }] }); };
  await assert.rejects(P.chatJSON({ provider: 'openai', model: 'm', apiKey: 'k' }, { system: 's', user: 'u' }, { fetchImpl: cut }), e => e.code === 'TRUNCATED');
  assert.equal(n, 1);
  let m = 0;
  const nul = async () => (++m < 2 ? chatOk('null') : chatOk('{"a":1}'));
  assert.deepStrictEqual(await P.chatJSON({ provider: 'openai', model: 'm', apiKey: 'k' }, { system: 's', user: 'u' }, { fetchImpl: nul }), { a: 1 });
  assert.equal(m, 2, 'null 답은 다시 시도');
});

test('chatJSON: 취소하면 재시도 대기 중이어도 바로 끝난다', async () => {
  const ctrl = new AbortController();
  const t0 = Date.now();
  const p = P.chatJSON({ provider: 'groq', model: 'm', apiKey: 'k' }, { system: 's', user: 'u' },
    { signal: ctrl.signal, fetchImpl: async () => res(429, 'slow') });
  setTimeout(() => ctrl.abort(), 100);
  await assert.rejects(p, /취소/);
  assert.ok(Date.now() - t0 < 2000, '4.5초 대기를 기다리지 않음');
});

test('요청 만들기: DeepSeek·Groq 출력 8192 상한, Ollama 입력 창 넓히기', () => {
  const big = { system: 's', user: 'u', maxTokens: 11800 };
  assert.equal(JSON.parse(P.buildChatRequest({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'k' }, big).init.body).max_tokens, 8192);
  assert.equal(JSON.parse(P.buildChatRequest({ provider: 'openai', model: 'gpt-x', apiKey: 'k' }, big).init.body).max_completion_tokens, 11800);
  const o = JSON.parse(P.buildChatRequest({ provider: 'ollama', model: 'qwen' }, big).init.body);
  assert.ok(o.options.num_ctx >= 16384); assert.equal(o.options.num_predict, 11800);
});

test('모델 목록: Claude는 limit, 대화 모델이 아닌 것은 뺀다', async () => {
  let asked;
  const fetchImpl = async url => { asked = url; return res(200, { data: [{ id: 'gpt-4o' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'tts-1' }, { id: 'gpt-4o-mini' }] }); };
  assert.deepStrictEqual(await P.listModels({ provider: 'openai', apiKey: 'k' }, { fetchImpl }), ['gpt-4o', 'gpt-4o-mini']);
  await P.listModels({ provider: 'anthropic', apiKey: 'k' }, { fetchImpl: async url => { asked = url; return res(200, { data: [] }); } });
  assert.match(asked, /limit=1000/);
});

test('파이프라인: 답이 잘리면 묶음을 반으로 나눠 다시 보낸다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-'));
  const store = new Store(path.join(root, 'projects'));
  const sub = path.join(root, 'a.srt');
  fs.writeFileSync(sub, '1\n00:00:00,000 --> 00:00:08,000\nOne is here. Two is here. Three is here. Four is here.\n');
  const p = store.create({ videoPath: path.join(root, 'v.mp4'), subtitlePath: sub });
  const sizes = [];
  const chat = async (cfg, prompt) => {
    if (/keywords/.test(prompt.user)) return { title_ko: 't' };
    const items = JSON.parse(prompt.user.split('문장:\n').pop());
    sizes.push(items.length);
    if (items.length > 1) { const e = new Error('잘림'); e.code = 'TRUNCATED'; throw e; }
    return { items: [null, 'x', { id: items[0].id, translation: 'ok ' + items[0].id }] };
  };
  const pipe = new Pipeline({ store, chat, emit: () => {}, getSettings: () => ({ asr: {}, batchSize: 4, autoAnalyze: true }), llmConfig: () => ({}), ffmpeg: () => null });
  await pipe.run(p.id);
  const q = store.load(p.id);
  assert.equal(q.status, 'ready');
  assert.deepStrictEqual(sizes, [4, 2, 1, 1, 2, 1, 1]);
  assert.ok(q.sentences.every(s => s.analysis.translation.startsWith('ok')), 'null·글자 항목은 무시');
});

test('파이프라인: 기본(수동) 모드에서는 받아쓰기까지만 하고 선택한 문장만 AI로 푼다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-manual-'));
  const store = new Store(path.join(root, 'projects'));
  const sub = path.join(root, 'a.srt');
  fs.writeFileSync(sub, '1\n00:00:00,000 --> 00:00:06,000\nFirst sentence is here. Second sentence is now.\n');
  const p = store.create({ videoPath: path.join(root, 'v.mp4'), subtitlePath: sub });
  let calls = 0;
  const chat = async (_cfg, prompt) => {
    calls++;
    const items = JSON.parse(prompt.user.split('문장:\n').pop());
    return { items: items.map(x => ({ id: x.id, translation: '해석 ' + x.id })) };
  };
  const pipe = new Pipeline({ store, chat, emit: () => {}, getSettings: () => ({ asr: {}, batchSize: 4, autoAnalyze: false }), llmConfig: () => ({}), ffmpeg: () => null });
  await pipe.run(p.id);
  let q = store.load(p.id);
  assert.equal(q.status, 'transcribed');
  assert.equal(calls, 0, 'AI를 자동으로 부르지 않음');
  assert.equal(q.sentences.length, 2);
  await pipe.reanalyze(p.id, 's2');
  q = store.load(p.id);
  assert.equal(calls, 1, '선택한 한 문장만 호출');
  assert.equal(q.sentences[0].analysis, undefined);
  assert.equal(q.sentences[1].analysis.translation, '해석 s2');
  store.remove(p.id);
});

test('자막: HTML 기호 풀기, UTF-8이 아닌 파일 읽기', () => {
  const { decodeEntities, decodeSubtitleBytes } = require('../src/core/sentences');
  assert.equal(decodeEntities('Tom &amp; Jerry &#39;hi&#39; &lt;b&gt; &unknown;'), "Tom & Jerry 'hi' <b> &unknown;");
  const segs = parseSubtitles('1\n00:00:00,000 --> 00:00:02,000\nRock &amp; roll &lt;3\n');
  assert.equal(segs[0].text, 'Rock & roll <3');
  const cp1252 = Buffer.from([0x49, 0x74, 0x92, 0x73, 0x20, 0x93, 0x6f, 0x6b, 0x94]); // It’s “ok”
  assert.equal(decodeSubtitleBytes(cp1252), 'It’s “ok”');
  assert.equal(decodeSubtitleBytes(Buffer.from('café', 'utf8')), 'café');
});

test('화면 글자 처리(text.js): 단어 밑줄이 HTML을 깨지 않는다', () => {
  const vm = require('vm');
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'text.js'), 'utf8'), ctx);
  const { markWords, esc } = ctx.EVT_TEXT;
  // 앞에서 넣은 <mark title=…> 안을 다음 단어가 다시 찾지 않는다
  const h = markWords('He remembered to mark it', [{ word: 'remembered', meaning: '기억했다' }, { word: 'mark', meaning: '표시' }, { word: 'title', meaning: 'x' }]);
  assert.equal(h, 'He <mark title="기억했다">remembered</mark> to <mark title="표시">mark</mark> it');
  // 뜻·단어에 HTML이 섞여 있어도 글자로만 들어간다
  const x = markWords('<b>Hi</b> there', [{ word: 'there', meaning: '"><img src=x onerror=alert(1)>' }]);
  assert.ok(!/<img|<b>/.test(x)); assert.match(x, /&quot;&gt;&lt;img/);
  // 단어 일부에는 치지 않는다 (don ≠ don't, art ≠ start)
  assert.equal(markWords("I don't start", [{ word: 'don', meaning: 'a' }, { word: 'art', meaning: 'b' }]), 'I don&#39;t start');
  assert.equal(esc(null), '');
});
