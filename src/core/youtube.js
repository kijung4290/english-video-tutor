'use strict';
// 유튜브 링크 검증, yt-dlp 탐색, 영상·영어 자막 내려받기.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { killTree } = require('./media');
const { splitCmd, validPython } = require('./transcribe');

const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** 유튜브 주소를 검증하고 정규화된 watch 주소와 11자 videoId를 돌려준다. */
function parseYoutubeUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) throw new Error('유튜브 링크를 입력해 주세요.');
  if (text.startsWith('-')) throw new Error('유튜브 주소는 https:// 로 시작해야 해요.');
  const withScheme = /^https?:\/\//i.test(text) ? text : (/^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(text) ? 'https://' + text : text);
  let url;
  try {
    url = new URL(withScheme);
  } catch (_) {
    throw new Error('올바른 유튜브 링크가 아니에요.');
  }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('유튜브 주소는 http:// 또는 https:// 만 쓸 수 있어요.');
  const host = url.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) throw new Error('유튜브 링크(youtube.com 또는 youtu.be)만 넣을 수 있어요.');

  let videoId = '';
  if (host === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] || '';
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v') || '';
  } else {
    const m = url.pathname.match(/^\/(shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    if (m) videoId = m[2];
  }
  if (!VIDEO_ID_RE.test(videoId)) throw new Error('유튜브 영상 주소에서 영상 ID를 찾지 못했어요.');
  return { videoId, url: `https://www.youtube.com/watch?v=${videoId}` };
}

/** 사용자 지정 경로 → PATH → Python Scripts → WinGet → `python -m yt_dlp` 순서로 찾는다. */
function findYtDlp({ custom = '', python = 'py -3' } = {}) {
  const probe = (cmd, pre = []) => {
    try {
      const r = spawnSync(cmd, [...pre, '--version'], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
      if (r.status === 0) {
        const ver = String(r.stdout || '').trim().split(/\r?\n/)[0] || 'ok';
        return { cmd, pre, version: ver };
      }
    } catch (_) { /* 다음 후보 확인 */ }
    return null;
  };

  if (custom && fs.existsSync(custom) && /yt-dlp(\.exe)?$/i.test(path.basename(custom))) {
    const hit = probe(custom);
    if (hit) return hit;
  }
  const fromPath = probe('yt-dlp');
  if (fromPath) return fromPath;

  if (process.env.LOCALAPPDATA) {
    // Python 기본 설치 경로의 Scripts\yt-dlp.exe
    const pyRoot = path.join(process.env.LOCALAPPDATA, 'Programs', 'Python');
    if (fs.existsSync(pyRoot)) {
      for (const dir of fs.readdirSync(pyRoot)) {
        const exe = path.join(pyRoot, dir, 'Scripts', 'yt-dlp.exe');
        if (fs.existsSync(exe)) {
          const hit = probe(exe);
          if (hit) return hit;
        }
      }
    }
    // WinGet 패키지 경로
    const wgRoot = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wgRoot)) {
      for (const pkg of fs.readdirSync(wgRoot).filter(n => /yt[-_]?dlp/i.test(n))) {
        const pkgDir = path.join(wgRoot, pkg);
        const direct = path.join(pkgDir, 'yt-dlp.exe');
        if (fs.existsSync(direct)) {
          const hit = probe(direct);
          if (hit) return hit;
        }
        try {
          for (const sub of fs.readdirSync(pkgDir)) {
            const exe = path.join(pkgDir, sub, 'yt-dlp.exe');
            if (fs.existsSync(exe)) {
              const hit = probe(exe);
              if (hit) return hit;
            }
          }
        } catch (_) { /* 무시 */ }
      }
    }
  }

  if (validPython(python)) {
    const [exe, pre] = splitCmd(python);
    const hit = probe(exe, [...pre, '-m', 'yt_dlp']);
    if (hit) return hit;
  }
  return null;
}

function runYtDlp(tool, args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool.cmd, [...tool.pre, ...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    let out = '', err = '', buf = '';
    const onAbort = () => killTree(child);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const feed = chunk => {
      buf += chunk;
      const lines = buf.split(/\r\n|\n|\r/);
      buf = lines.pop();
      if (onLine) for (const line of lines) onLine(line);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', t => { out += t; feed(t); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', t => { err = (err + t).slice(-6000); feed(t); });
    child.on('error', e => reject(new Error('yt-dlp를 실행하지 못했어요: ' + e.message)));
    child.on('close', code => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (buf && onLine) onLine(buf);
      if (signal && signal.aborted) return reject(new Error('취소했어요.'));
      resolve({ code, out, err });
    });
  });
}

function friendlyYtError(err) {
  const s = String(err || '');
  if (/Private video/i.test(s)) return '비공개 영상이라 내려받을 수 없어요.';
  if (/Video unavailable|has been removed|does not exist/i.test(s)) return '영상을 찾을 수 없거나 삭제된 영상이에요.';
  if (/Sign in to confirm you.?re not a bot|cookies/i.test(s)) return '유튜브가 봇 확인을 요구했어요. 잠시 뒤 다시 시도하거나 영상 파일을 직접 넣어 주세요.';
  if (/age.?restricted|Sign in to confirm your age/i.test(s)) return '연령 제한 영상은 로그인 없이 내려받을 수 없어요.';
  if (/HTTP Error 429|Too Many Requests/i.test(s)) return '요청이 몰렸어요(429). 잠시 뒤 다시 시도해 주세요.';
  if (/not available in your country|geo/i.test(s)) return '지역 제한이 걸린 영상이라 내려받을 수 없어요.';
  const last = s.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^WARNING:/i.test(l)).slice(-2).join(' ');
  return '유튜브 내려받기에 실패했어요: ' + (last || '알 수 없는 오류');
}

function pickBestEnglishSub(dir) {
  const files = fs.readdirSync(dir).filter(f => /^sub\..*\.vtt$/i.test(f));
  if (!files.length) return '';
  const score = f => {
    const low = f.toLowerCase();
    if (low === 'sub.en.vtt') return 1;
    if (low === 'sub.en-orig.vtt') return 2;
    if (low === 'sub.en-us.vtt') return 3;
    if (low === 'sub.en-gb.vtt') return 4;
    if (/^sub\.en[-.]/.test(low)) return 5;
    return 9;
  };
  files.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  return path.join(dir, files[0]);
}

function parseProgressPercent(line) {
  const m = String(line || '').match(/\[download\]\s+([\d.]+)%/);
  return m ? Math.max(0, Math.min(1, parseFloat(m[1]) / 100)) : null;
}

/**
 * 유튜브 영상을 workDir/video.mp4 로 내려받고, useSubs가 참이면 영어 자막(수동 우선 → 자동)도 시도한다.
 */
async function downloadYoutube({ tool, url, workDir, ffmpeg, useSubs = true, onProgress, signal }) {
  if (!tool) {
    throw new Error('yt-dlp를 찾지 못했어요. 명령 창에서 "py -3 -m pip install -U yt-dlp"로 설치하거나 설정에서 yt-dlp.exe 위치를 지정해 주세요.');
  }
  const { url: cleanUrl, videoId } = parseYoutubeUrl(url);
  fs.mkdirSync(workDir, { recursive: true });
  const common = ['--no-playlist', '--no-warnings', '--encoding', 'utf-8'];
  if (ffmpeg && ffmpeg !== 'ffmpeg' && fs.existsSync(ffmpeg)) {
    common.push('--ffmpeg-location', path.dirname(ffmpeg));
  }

  // 1) 제목 조회 (실패해도 영상 ID로 계속 진행)
  if (onProgress) onProgress(0.03, '유튜브 영상 정보를 확인하고 있어요');
  let title = '';
  const meta = await runYtDlp(tool, [...common, '--print', '%(title)s', '--skip-download', '--', cleanUrl], { signal });
  if (meta.code === 0) {
    title = meta.out.split(/\r?\n/).map(l => l.trim()).filter(Boolean)[0] || '';
  } else if (/Private video|Video unavailable|Sign in to confirm|age.?restricted|not available in your country/i.test(meta.err)) {
    throw new Error(friendlyYtError(meta.err));
  }

  // 2) 영어 자막 시도 (수동 자막 우선 → 없으면 자동 자막, 실패해도 영상 다운로드는 계속 진행)
  let subtitlePath = '';
  if (useSubs) {
    for (const f of fs.readdirSync(workDir)) {
      if (/^sub\..*\.vtt$/i.test(f)) { try { fs.unlinkSync(path.join(workDir, f)); } catch (_) { /* 무시 */ } }
    }
    const subOut = path.join(workDir, 'sub.%(ext)s');
    if (onProgress) onProgress(0.08, '유튜브 영어 자막을 찾고 있어요');
    await runYtDlp(tool, [...common, '--skip-download', '--write-subs', '--sub-langs', 'en,en-US,en-GB,en-orig', '--sub-format', 'vtt', '-o', subOut, '--', cleanUrl], { signal }).catch(e => {
      if (signal && signal.aborted) throw e;
    });
    subtitlePath = pickBestEnglishSub(workDir);
    if (!subtitlePath) {
      await runYtDlp(tool, [...common, '--skip-download', '--write-auto-subs', '--sub-langs', 'en-orig,en', '--sub-format', 'vtt', '-o', subOut, '--', cleanUrl], { signal }).catch(e => {
        if (signal && signal.aborted) throw e;
      });
      subtitlePath = pickBestEnglishSub(workDir);
    }
  }

  // 3) 영상 내려받기 (Electron 재생 호환성이 높은 MP4 H.264 720p 이하 우선)
  const videoPath = path.join(workDir, 'video.mp4');
  for (const f of fs.readdirSync(workDir)) {
    if (/^video\.(mp4|mkv|webm|part|ytdl)$/i.test(f)) { try { fs.unlinkSync(path.join(workDir, f)); } catch (_) { /* 무시 */ } }
  }
  const format = 'bv*[ext=mp4][vcodec^=avc1][height<=720]+ba[ext=m4a]/bv*[ext=mp4][height<=720]+ba[ext=m4a]/b[ext=mp4][height<=720]/bv*[height<=720]+ba/b';
  if (onProgress) onProgress(0.12, '유튜브 영상을 내려받는 중이에요');
  const dl = await runYtDlp(tool, [
    ...common,
    '--newline', '--progress',
    '-f', format,
    '--merge-output-format', 'mp4',
    '-o', path.join(workDir, 'video.%(ext)s'),
    '--', cleanUrl,
  ], {
    signal,
    onLine: line => {
      const f = parseProgressPercent(line);
      if (f !== null && onProgress) {
        onProgress(0.12 + f * 0.85, `유튜브 영상을 내려받는 중이에요 (${Math.round(f * 100)}%)`);
      } else if (/\[Merger\]/i.test(line) && onProgress) {
        onProgress(0.98, '영상과 소리를 합치는 중이에요');
      }
    },
  });
  if (dl.code !== 0) throw new Error(friendlyYtError(dl.err));

  let finalVideo = fs.existsSync(videoPath) ? videoPath : '';
  if (!finalVideo) {
    const found = fs.readdirSync(workDir).find(f => /^video\.(mp4|mkv|webm|m4a)$/i.test(f));
    if (found) finalVideo = path.join(workDir, found);
  }
  if (!finalVideo) throw new Error('내려받은 영상 파일을 찾지 못했어요.');

  return {
    videoPath: finalVideo,
    subtitlePath,
    title: title || `유튜브 영상 (${videoId})`,
    url: cleanUrl,
    videoId,
  };
}

module.exports = { parseYoutubeUrl, findYtDlp, downloadYoutube, parseProgressPercent, pickBestEnglishSub, friendlyYtError };
