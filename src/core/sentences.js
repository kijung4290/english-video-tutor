'use strict';
// 받아쓰기 결과(단어별 시각 또는 구간)와 자막 파일을 "한 문장씩" 나눈다.

const END = /[.?!]["')\]]*$/;                       // 문장이 끝나는 단어
const ABBR = /^(mr|mrs|ms|dr|vs|e\.g|i\.e)\.$/i; // 끝처럼 보이지만 아닌 줄임말 (no.·etc.·U.S.는 말에서 문장 끝인 경우가 많아 넣지 않는다)
const MAX_WORDS = 40;                                // 너무 긴 문장은 쉼표에서 한 번 더 나눈다
const MIN_WORDS = 3;                                 // "Yeah." 같은 아주 짧은 조각은 앞 문장에 붙인다

const clean = s => String(s).replace(/\s+/g, ' ').trim();
const round = n => Math.round(n * 100) / 100;

/**
 * 단어 목록 [{ w, s, e }] (초 단위) → 문장 목록 [{ id, start, end, text }]
 * 문장 부호에서 끊고, 너무 길면 쉼표에서, 쉼표도 없으면 MAX_WORDS마다 끊는다.
 * 말이 1.2초 넘게 멈추면 문장 부호가 없어도 끊는다(받아쓰기가 마침표를 빼먹는 경우).
 */
function fromWords(words) {
  const list = (words || []).filter(w => w && clean(w.w));
  const groups = [];
  let cur = [];
  const flush = () => { if (cur.length) groups.push(cur); cur = []; };
  list.forEach((w, i) => {
    const next = list[i + 1];
    cur.push(w);
    const token = clean(w.w);
    const pause = next ? next.s - w.e : 0;
    if ((END.test(token) && !ABBR.test(token)) || pause > 1.2) flush();
  });
  flush();
  const split = [];
  groups.forEach(g => {
    while (g.length > MAX_WORDS) {
      // 가운데 근처의 쉼표에서 나눈다
      let cut = -1;
      for (let i = Math.floor(MAX_WORDS * 0.4); i < Math.min(g.length - MIN_WORDS, MAX_WORDS); i++) if (/[,;:]$/.test(clean(g[i].w))) cut = i;
      // 쉼표가 없으면 남는 조각이 너무 짧지 않게 자른다 (41단어 → 40 + 1 이 되지 않게)
      if (cut < 0) cut = Math.min(MAX_WORDS, g.length - MIN_WORDS) - 1;
      split.push(g.slice(0, cut + 1)); g = g.slice(cut + 1);
    }
    split.push(g);
  });
  // 아주 짧은 조각은 앞 문장에 붙인다
  const merged = [];
  split.forEach(g => {
    const prev = merged[merged.length - 1];
    if (prev && g.length < MIN_WORDS && g[0].s - prev[prev.length - 1].e < 0.6 && prev.length + g.length <= MAX_WORDS) prev.push(...g);
    else merged.push(g);
  });
  return merged.map((g, i) => ({ id: 's' + (i + 1), start: round(g[0].s), end: round(g[g.length - 1].e), text: joinWords(g.map(w => clean(w.w))) }));
}

/** 단어를 이어 붙인다. 받아쓰기는 단어 앞에 공백을 붙여 주기도 해서 정리한다. */
function joinWords(tokens) {
  return clean(tokens.join(' ').replace(/\s+([,.?!;:%)\]'"])(?=\s|$)/g, '$1').replace(/([(\[])\s+/g, '$1').replace(/\s+n't\b/g, "n't").replace(/\s+'(s|re|ve|ll|d|m)\b/gi, "'$1"));
}

/**
 * 구간 목록 [{ start, end, text }] → 문장 목록. 단어별 시각이 없을 때 쓴다(자막 파일, 일부 API).
 * 구간들을 이어 붙인 뒤 문장 부호로 나누고, 시각은 글자 수 비율로 나눠 어림한다.
 */
function fromSegments(segments) {
  const words = [];
  (segments || []).forEach(seg => {
    const text = clean(seg.text);
    if (!text) return;
    const tokens = text.split(' ');
    const total = tokens.reduce((n, t) => n + t.length + 1, 0);
    let pos = 0;
    tokens.forEach(t => {
      const s = seg.start + (seg.end - seg.start) * (pos / total);
      pos += t.length + 1;
      const e = seg.start + (seg.end - seg.start) * (pos / total);
      words.push({ w: t, s, e });
    });
  });
  return fromWords(words);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };
/** 자막 안의 HTML 기호(&amp; &#39; 등)를 글자로 바꾼다. */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// Windows-1252의 0x80~0x9F 자리 글자 (나머지는 latin1과 같다).
// 일부 Node 버전의 TextDecoder('windows-1252')는 이 구간을 latin1처럼 읽어 ’ “ ” 가 깨져서 직접 바꾼다.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

/** 자막 파일 바이트 → 글자. UTF-8로 읽어 깨진 글자가 생기면 Windows-1252로 다시 읽는다. */
function decodeSubtitleBytes(buf) {
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('�')) return utf8.replace(/^﻿/, '');
  let out = '';
  for (const b of buf) out += b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : String.fromCharCode(b);
  return out;
}

/** SRT·VTT 자막 → 구간 목록. 태그·[음악] 같은 효과음 표시는 지운다. */
function parseSubtitles(text) {
  const src = String(text).replace(/^﻿/, '').replace(/\r/g, '');
  const blocks = src.split(/\n{2,}/);
  const out = [];
  const time = t => {
    const m = t.trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{1,3})/);
    if (!m) return null;
    return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
  };
  blocks.forEach(b => {
    const lines = b.split('\n').filter(Boolean);
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) return;
    const [a, z] = lines[i].split('-->');
    const start = time(a), end = time(z.split(' ').filter(Boolean)[0] || '');
    if (start === null || end === null) return;
    // 태그를 먼저 지우고 HTML 기호를 푼다 (풀린 '<'를 태그로 오해하지 않게)
    const textPart = clean(decodeEntities(lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '')).replace(/\[[^\]]*\]|\([^)]*\)|♪/g, ''));
    if (textPart) out.push({ start, end, text: textPart });
  });
  // 유튜브 자동 자막처럼 앞 줄을 되풀이하는 자막은 겹치는 부분을 지운다
  const dedup = [];
  out.forEach(seg => {
    const prev = dedup[dedup.length - 1];
    if (prev && seg.text.startsWith(prev.text + ' ')) {
      dedup.push({ start: prev.end, end: seg.end, text: clean(seg.text.slice(prev.text.length)) });
    } else if (!prev || seg.text !== prev.text) dedup.push(seg);
    else prev.end = seg.end; // 같은 글자가 이어지면 시간만 늘린다
  });
  return dedup.filter(s => s.text);
}

module.exports = { fromWords, fromSegments, parseSubtitles, joinWords, decodeEntities, decodeSubtitleBytes };
