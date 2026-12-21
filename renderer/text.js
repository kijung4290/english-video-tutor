'use strict';
// 화면 글자 처리 — app.js보다 먼저 읽는다. 시험(test/core.test.js)에서도 이 파일을 그대로 불러 쓴다.
(function (root) {
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** HTML에 넣을 글자는 모두 이걸 거친다. */
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);

  // 단어 안쪽으로 이어지는 글자 (영문·숫자·악센트 글자·아포스트로피). 이 글자가 앞뒤에 붙어 있으면 다른 단어의 일부다.
  const INNER = /[\p{L}\p{N}'’]/u;

  /**
   * 문장 안에서 풀이된 단어에 밑줄(<mark>)을 친다.
   * 원문 글자에서 범위를 먼저 찾고(겹치지 않게, 긴 단어 먼저) 조각마다 이스케이프해서 붙인다.
   * 이미 만든 HTML 안을 다시 찾지 않으므로, AI 답에 어떤 글자가 있어도 태그·속성이 깨지지 않는다.
   */
  function markWords(text, words) {
    text = String(text || '');
    const lower = text.toLowerCase();
    const ranges = [];
    (words || []).filter(w => w && w.word).slice().sort((a, b) => String(b.word).length - String(a.word).length).forEach(w => {
      const k = String(w.word).toLowerCase().trim();
      if (!k) return;
      for (let from = 0; ;) {
        const i = lower.indexOf(k, from);
        if (i < 0) return;
        const before = i === 0 ? '' : lower[i - 1], after = lower[i + k.length] || '';
        const free = !INNER.test(before) && !INNER.test(after) && !ranges.some(r => i < r.end && i + k.length > r.start);
        if (free) { ranges.push({ start: i, end: i + k.length, title: w.meaning || '' }); return; }
        from = i + 1;
      }
    });
    ranges.sort((a, b) => a.start - b.start);
    let html = '', pos = 0;
    ranges.forEach(r => {
      html += esc(text.slice(pos, r.start)) + '<mark title="' + esc(r.title) + '">' + esc(text.slice(r.start, r.end)) + '</mark>';
      pos = r.end;
    });
    return html + esc(text.slice(pos));
  }

  root.EVT_TEXT = { esc, markWords };
})(typeof window !== 'undefined' ? window : globalThis);
