'use strict';
// ffmpeg를 찾아 영상에서 소리만 뽑는다.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

/**
 * 프로세스를 자식까지 끈다. Windows에서 py 런처(py.exe)만 끄면 실제 python.exe가 남을 수 있어
 * taskkill /T 로 트리째 끈다.
 */
function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill()); }
    catch (_) { child.kill(); }
  } else child.kill();
}

/** 설정 → PATH → winget 설치 위치 순서로 ffmpeg.exe를 찾는다. */
function findFfmpeg(custom) {
  const tryRun = p => { try { return spawnSync(p, ['-version'], { windowsHide: true, timeout: 8000, stdio: 'ignore' }).status === 0; } catch (_) { return false; } };
  if (custom && fs.existsSync(custom) && tryRun(custom)) return custom;
  if (tryRun('ffmpeg')) return 'ffmpeg';
  const base = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  if (base && fs.existsSync(base)) {
    for (const pkg of fs.readdirSync(base).filter(n => /ffmpeg/i.test(n))) {
      const dir = path.join(base, pkg);
      for (const sub of fs.readdirSync(dir)) {
        const exe = path.join(dir, sub, 'bin', 'ffmpeg.exe');
        if (fs.existsSync(exe) && tryRun(exe)) return exe;
      }
    }
  }
  return null;
}

const parseTime = s => { const m = String(s).match(/(\d+):(\d+):(\d+(?:\.\d+)?)/); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null; };

/**
 * 영상 → 소리 파일. kind 'wav'는 이 PC 받아쓰기용(16kHz 모노), 'mp3'는 API 업로드용(작게).
 * onProgress(0~1), signal로 취소한다.
 */
function extractAudio(ffmpeg, input, output, { kind = 'wav', onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const codec = kind === 'wav' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'libmp3lame', '-b:a', '48k'];
    // -nostdin: 표준입력을 기다리지 않게 (앱에서 실행할 때 멈추는 일을 막는다)
    const args = ['-hide_banner', '-nostdin', '-y', '-i', input, '-vn', '-ac', '1', '-ar', '16000', ...codec, output];
    const p = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let duration = null, err = '';
    const onAbort = () => killTree(p);
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', t => {
      err = (err + t).slice(-4000);
      if (duration === null) { const m = err.match(/Duration:\s*([\d:.]+)/); if (m) duration = parseTime(m[1]); }
      const all = t.match(/time=([\d:.]+)/g);
      if (all && duration && onProgress) onProgress(Math.min(1, parseTime(all[all.length - 1].slice(5)) / duration));
    });
    p.on('error', e => reject(new Error('ffmpeg를 실행하지 못했어요: ' + e.message)));
    p.on('close', code => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(new Error('취소했어요.'));
      if (code !== 0) return reject(new Error(/does not contain any stream|Output file .* does not contain|matches no streams/i.test(err) ? '이 파일에서 소리를 찾지 못했어요.' : 'ffmpeg 오류: ' + err.split('\n').filter(Boolean).slice(-2).join(' ')));
      resolve({ output, duration });
    });
  });
}

module.exports = { findFfmpeg, extractAudio, killTree };
