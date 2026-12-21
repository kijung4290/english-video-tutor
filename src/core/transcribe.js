'use strict';
// 받아쓰기: 이 PC의 Whisper(무료·오프라인) 또는 OpenAI 호환 받아쓰기 API.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { providerInfo } = require('./providers');
const { killTree } = require('./media');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'transcribe.py');
// 앱을 설치하면 스크립트는 asar 밖(app.asar.unpacked)에 있어야 파이썬이 읽을 수 있다
const scriptPath = () => SCRIPT.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);

/**
 * 파이썬 명령을 나눈다. 'py -3' → ['py', ['-3']]
 * 공백이 든 경로는 통째로 파일이 있으면 그대로 쓰고, 아니면 따옴표로 묶은 부분을 한 덩어리로 본다.
 */
function splitCmd(cmd) {
  const raw = String(cmd || 'py -3').trim();
  const whole = raw.replace(/^"|"$/g, '');
  if (fs.existsSync(whole)) return [whole, []];
  const parts = [...raw.matchAll(/"([^"]+)"|(\S+)/g)].map(m => m[1] || m[2]);
  return [parts[0], parts.slice(1)];
}

// 파이썬 뒤에 붙일 수 있는 것은 버전 고르기(-3, -3.12, -3.12-64)와 몇 가지 안전한 옵션뿐이다.
// (-c "코드" 같은 인자를 허용하면 설정만으로 아무 코드나 실행할 수 있다)
const SAFE_ARG = /^-(\d+(\.\d+)?(-(32|64))?|[uBEIsS])$/;

/** 파이썬 명령으로 받을 수 있는 것: py·python·python3 또는 실제 있는 python*.exe, 뒤에는 안전한 옵션만 */
function validPython(cmd) {
  const [exe, pre] = splitCmd(cmd);
  if (!exe) return false;
  const okExe = /^(py|python|python3)(\.exe)?$/i.test(exe) || (/^python[\d.]*\.exe$|^py\.exe$/i.test(path.basename(exe)) && fs.existsSync(exe));
  return okExe && pre.every(a => SAFE_ARG.test(a));
}

/** faster-whisper가 설치돼 있는지 확인한다. 메인 프로세스가 멈추지 않게 비동기로 실행한다. */
function checkLocal(pythonCmd) {
  if (!validPython(pythonCmd)) return Promise.resolve({ ok: false, message: '파이썬 명령을 다시 적어 주세요.' });
  const [exe, pre] = splitCmd(pythonCmd);
  return new Promise(resolve => {
    execFile(exe, [...pre, '-c', 'import faster_whisper,numpy;print(faster_whisper.__version__)'], { windowsHide: true, timeout: 30000, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) return resolve({ ok: true, version: String(stdout).trim() });
      resolve({ ok: false, message: String(stderr || err.message).split('\n').filter(Boolean).slice(-1)[0] || '파이썬을 찾지 못했어요.' });
    });
  });
}

/** 이 PC에서 받아쓰기. 16kHz 모노 WAV를 받는다. */
function runLocal({ python, model = 'small', wavPath, outPath, lang = 'en', onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (!validPython(python)) return reject(new Error('설정의 파이썬 명령을 다시 적어 주세요.'));
    const [exe, pre] = splitCmd(python);
    try { fs.unlinkSync(outPath); } catch (_) { /* 지난 결과가 없으면 그만 */ }
    // 표준출력은 쓰지 않으므로 버린다 (읽지 않으면 버퍼가 차서 멈출 수 있다)
    const p = spawn(exe, [...pre, scriptPath(), '--audio', wavPath, '--out', outPath, '--model', model, '--lang', lang],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    let err = '', buf = '';
    const onAbort = () => killTree(p);
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', t => {
      err = (err + t).slice(-6000);
      // 한 줄이 두 조각으로 나뉘어 올 수 있어 줄 단위로 모아 읽는다 (내려받기 막대는 \r로 갱신된다)
      buf += t;
      const lines = buf.split(/\r\n|\n|\r/);
      buf = lines.pop();
      for (const line of lines) {
        const m = line.match(/^PROGRESS ([\d.]+)/);
        if (m && onProgress) onProgress(+m[1]);
        if (/^STAGE model/.test(line) && onProgress) onProgress(0, 'Whisper ' + model + ' 모델을 준비하고 있어요 (처음 한 번은 내려받느라 오래 걸려요)');
      }
    });
    p.on('error', e => reject(new Error('파이썬을 실행하지 못했어요 (' + exe + '): ' + e.message)));
    p.on('close', code => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(new Error('취소했어요.'));
      if (code !== 0 || !fs.existsSync(outPath)) {
        const last = err.split(/\r?\n/).filter(l => l.trim() && !/^PROGRESS|^STAGE/.test(l)).slice(-3).join(' ');
        return reject(new Error('받아쓰기에 실패했어요: ' + (last || '종료 코드 ' + code)));
      }
      try { resolve(JSON.parse(fs.readFileSync(outPath, 'utf8'))); } catch (e) { reject(new Error('받아쓰기 결과를 읽지 못했어요: ' + e.message)); }
    });
  });
}

/** OpenAI 호환 /audio/transcriptions (OpenAI whisper-1, Groq whisper-large-v3 등) */
async function runApi({ provider, base, apiKey, model, audioPath, lang = 'en', fetchImpl = fetch, signal }) {
  const p = providerInfo(provider, { base });
  if (p.kind !== 'openai') throw new Error(p.label + '은(는) 받아쓰기 API를 지원하지 않아요. OpenAI나 Groq를 골라 주세요.');
  if (p.needsKey && !apiKey) throw new Error(p.label + ' 받아쓰기 API 키를 설정에 넣어 주세요.');
  const size = fs.statSync(audioPath).size;
  if (size > 24 * 1024 * 1024) throw new Error('소리 파일이 ' + Math.round(size / 1048576) + 'MB라 API 한도(25MB)를 넘어요. 영상을 나누거나 이 PC 받아쓰기를 써 주세요.');
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(audioPath)], { type: 'audio/mpeg' }), path.basename(audioPath));
  form.append('model', model || 'whisper-1');
  form.append('response_format', 'verbose_json');
  if (lang) form.append('language', lang);
  form.append('timestamp_granularities[]', 'word');
  form.append('timestamp_granularities[]', 'segment');
  let res;
  try {
    res = await fetchImpl(p.base + '/audio/transcriptions', { method: 'POST', headers: apiKey ? { authorization: 'Bearer ' + apiKey } : {}, body: form, signal });
  } catch (e) {
    if (signal && signal.aborted) throw new Error('취소했어요.');
    throw new Error(p.label + ' 받아쓰기 API에 연결하지 못했어요: ' + e.message);
  }
  const body = await res.text();
  if (!res.ok) throw new Error(p.label + ' 받아쓰기 오류 ' + res.status + ': ' + body.slice(0, 300));
  const data = JSON.parse(body);
  return {
    language: data.language || lang,
    duration: data.duration || 0,
    words: (data.words || []).map(w => ({ w: w.word, s: w.start, e: w.end })),
    segments: (data.segments || []).map(s => ({ start: s.start, end: s.end, text: String(s.text || '').trim() })),
    text: data.text || '',
  };
}

module.exports = { checkLocal, runLocal, runApi, splitCmd, validPython };
