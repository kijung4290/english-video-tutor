'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseYoutubeUrl, parseProgressPercent, pickBestEnglishSub, friendlyYtError } = require('../src/core/youtube');

test('유튜브 URL 검증: watch·youtu.be·shorts·live·embed를 정규화하고 잘못된 주소를 거부한다', () => {
  assert.deepStrictEqual(parseYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30'), {
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepStrictEqual(parseYoutubeUrl('https://youtu.be/dQw4w9WgXcQ?si=abc'), {
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepStrictEqual(parseYoutubeUrl('https://m.youtube.com/shorts/dQw4w9WgXcQ'), {
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepStrictEqual(parseYoutubeUrl('youtube.com/live/dQw4w9WgXcQ'), {
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.throws(() => parseYoutubeUrl(''), /입력해/);
  assert.throws(() => parseYoutubeUrl('--exec=calc'), /https:\/\//);
  assert.throws(() => parseYoutubeUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), /유튜브 링크/);
  assert.throws(() => parseYoutubeUrl('https://www.youtube.com/watch?v=short'), /영상 ID/);
});

test('유튜브 진행률 파싱 및 영어 자막 우선순위 선택', () => {
  assert.equal(parseProgressPercent('[download]  42.3% of  15.20MiB at  3.10MiB/s ETA 00:02'), 0.423);
  assert.equal(parseProgressPercent('[download] 100% of 15.20MiB'), 1);
  assert.equal(parseProgressPercent('[Merger] Merging formats'), null);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-sub-'));
  fs.writeFileSync(path.join(tmp, 'sub.en-GB.vtt'), 'WEBVTT');
  fs.writeFileSync(path.join(tmp, 'sub.en-orig.vtt'), 'WEBVTT');
  assert.equal(path.basename(pickBestEnglishSub(tmp)), 'sub.en-orig.vtt');
  fs.writeFileSync(path.join(tmp, 'sub.en.vtt'), 'WEBVTT');
  assert.equal(path.basename(pickBestEnglishSub(tmp)), 'sub.en.vtt');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('유튜브 오류 메시지 한글 안내 변환', () => {
  assert.match(friendlyYtError('ERROR: Private video'), /비공개/);
  assert.match(friendlyYtError("ERROR: Sign in to confirm you're not a bot"), /봇 확인/);
  assert.match(friendlyYtError('ERROR: HTTP Error 429: Too Many Requests'), /429/);
});
