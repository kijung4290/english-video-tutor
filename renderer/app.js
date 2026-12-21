'use strict';
// 영상 영어 공부 — 화면 동작
(function () {
  const $ = id => document.getElementById(id);
  const { esc, markWords } = window.EVT_TEXT; // renderer/text.js
  const fmt = sec => { sec = Math.max(0, sec || 0); const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return m + ':' + String(s).padStart(2, '0'); };

  let cfg = null;          // 설정 + 키 여부 + 회사 목록
  let project = null;      // 지금 공부 중인 묶음
  let cur = -1;            // 지금 문장 번호
  let filter = 'all';
  let loop = false, stopEach = false, dict = false, revealed = false;
  let heldEnd = false;     // "문장마다 멈춤"으로 문장 끝에서 멈춰 있는 상태 (▶를 누르면 다음 문장으로)
  let runState = null;     // 진행 상황
  const video = $('video');

  /* ── 공통 ── */
  let toastTimer;
  function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2800); }
  async function guard(fn) { try { return await fn(); } catch (e) { toast(e.message); return undefined; } }
  function pref(k, v) { try { if (v === undefined) return localStorage.getItem(k) === '1'; localStorage.setItem(k, v ? '1' : '0'); } catch (_) { return false; } }
  function applyTheme() {
    const n = pref('evt-night');
    document.body.classList.toggle('night-mode', n);
    const label = n ? '낮 모드' : '밤 모드';
    ['themeBtn', 'themeBtn2', 'themeBtn3'].forEach(id => {
      const b = $(id);
      if (!b) return;
      b.textContent = n ? '☀' : '☾';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-pressed', String(n));
    });
  }
  ['themeBtn', 'themeBtn2', 'themeBtn3'].forEach(id => $(id).addEventListener('click', () => { pref('evt-night', !pref('evt-night')); applyTheme(); }));

  /* ── 홈 ── */
  async function showHome() {
    stopSpeech();
    project = null; video.pause(); video.removeAttribute('src'); video.load();
    $('study').hidden = true; $('tutor').hidden = true; $('home').hidden = false;
    await renderProjects();
    renderEngineLine();
  }
  const STATUS = { new: '준비 중', downloading: '내려받는 중', transcribing: '받아쓰는 중', transcribed: '받아쓰기 완료', analyzing: '푸는 중', ready: '완료', partial: '일부 완료', error: '오류' };
  async function renderProjects() {
    const list = await guard(() => window.api.listProjects()) || [];
    $('projCount').textContent = list.length ? list.length + '개' : '';
    $('projects').innerHTML = list.length ? list.map(p => {
      const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
      const st = p.running ? (STATUS[p.status] || '푸는 중') : STATUS[p.status] || p.status;
      return `<div class="clay-surface proj" role="button" tabindex="0" data-open="${esc(p.id)}">
        <button class="del" type="button" data-del="${esc(p.id)}" data-yt="${p.sourceUrl ? '1' : ''}" title="목록에서 지우기" aria-label="지우기">✕</button>
        <strong>${esc(p.title)}</strong><span class="file">${p.sourceUrl ? '▶ ' : '🎬 '}${esc(p.file)}${p.exists ? '' : ' · 파일 없음'}</span>
        <span class="meta"><span class="badge ${p.status === 'ready' ? 'badge-green' : p.status === 'error' ? 'badge-red' : 'badge-blue'}">${esc(st)}</span>
          ${p.level ? `<span class="badge badge-yellow">${esc(p.level)}</span>` : ''}<span>${p.done} / ${p.total} 문장</span>${p.stars ? `<span>⭐ ${p.stars}</span>` : ''}</span>
        <div class="clay-sunken progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`;
    }).join('') : `<div class="empty"><img src="vendor/park-7.png" alt=""><p>아직 공부한 영상이 없어요. 위에 영상을 넣어 시작해 보세요.</p></div>`;
  }
  // 진행 소식은 1초에 여러 번 오므로 홈 목록은 모아서 한 번만 다시 그린다
  let projTimer = 0;
  function renderProjectsSoon() {
    if (projTimer) return;
    projTimer = setTimeout(() => { projTimer = 0; if (!$('home').hidden) renderProjects(); }, 800);
  }
  function renderEngineLine() {
    if (!cfg) return;
    const s = cfg.settings, p = cfg.providers[s.llm.provider] || { label: s.llm.provider, needsKey: true };
    const asr = s.asr.engine === 'api' ? '받아쓰기 API (' + s.asr.apiProvider + ' · ' + (s.asr.apiModel || '') + ')' : '이 PC Whisper ' + s.asr.localModel;
    const mode = s.autoAnalyze ? '자동 전체 풀이' : '선택한 문장만 풀이';
    const ready = s.llm.model && (!p.needsKey || cfg.keys[s.llm.provider]);
    $('engineLine').innerHTML = `받아쓰기 <b>${esc(asr)}</b> · 해석 <b>${esc(p.label)}${s.llm.model ? ' · ' + esc(s.llm.model) : ''}</b> · <b>${mode}</b>` +
      (ready ? '' : ` — <span class="bad">설정에서 해석 AI의 키와 모델을 먼저 정해 주세요</span>`);
  }
  $('projects').addEventListener('click', async e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const msg = del.dataset.yt ? '이 공부 기록과 내려받은 유튜브 영상을 지울까요?' : '이 공부 기록을 지울까요? 영상 파일은 지우지 않아요.';
      if (!confirm(msg)) return;
      await guard(() => window.api.deleteProject(del.dataset.del)); return renderProjects();
    }
    const card = e.target.closest('[data-open]');
    if (card) openProject(card.dataset.open);
  });
  $('projects').addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.open) { e.preventDefault(); openProject(e.target.dataset.open); }
  });

  async function startWith(videoPath) {
    if (!videoPath) return;
    let subtitlePath = '';
    if ($('withSub').checked) { subtitlePath = await guard(() => window.api.pickSubtitle()); if (!subtitlePath) return; }
    const r = await guard(() => window.api.createProject({ videoPath, subtitlePath }));
    if (r) openProject(r.id);
  }
  $('pickBtn').addEventListener('click', async () => startWith(await guard(() => window.api.pickVideo())));
  async function startYoutube() {
    const url = $('ytUrl').value.trim();
    if (!url) { toast('유튜브 링크를 먼저 붙여 넣어 주세요.'); $('ytUrl').focus(); return; }
    $('ytBtn').disabled = true;
    try {
      const r = await guard(() => window.api.createYoutube({ url, useSubs: $('ytUseSub').checked }));
      if (r) { $('ytUrl').value = ''; openProject(r.id); }
    } finally {
      $('ytBtn').disabled = false;
    }
  }
  $('ytBtn').addEventListener('click', startYoutube);
  $('ytUrl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); startYoutube(); } });
  const drop = $('drop');
  drop.addEventListener('keydown', e => {
    if (e.target === drop && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('pickBtn').click(); }
  });
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) startWith(window.api.pathForFile(f)); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => e.preventDefault());

  /* ── 공부 화면 ── */
  async function openProject(id) {
    const p = await guard(() => window.api.getProject(id));
    if (!p) return;
    project = p; revealed = false;
    $('home').hidden = true; $('tutor').hidden = true; $('study').hidden = false;
    $('pTitle').textContent = (p.overview && p.overview.title_ko) || p.title;
    $('pFile').textContent = p.sourceUrl || p.videoPath;
    const downloading = p.status === 'downloading' && !p.videoUrl;
    const ytPending = !!p.sourceUrl && !p.videoUrl;
    $('missing').querySelector('p').textContent = downloading ? '유튜브 영상을 내려받는 중이에요…' : ytPending ? '영상을 아직 내려받지 못했어요. 위의 [다시 시작]을 눌러 주세요.' : '영상 파일을 찾지 못했어요.';
    $('relinkBtn').hidden = ytPending;
    $('missing').hidden = !!p.videoUrl; video.hidden = !p.videoUrl;
    if (p.videoUrl && video.getAttribute('src') !== p.videoUrl) video.src = p.videoUrl;
    const last = p.sentences.findIndex(s => s.id === p.lastSentence);
    cur = last >= 0 ? last : (p.sentences.length ? 0 : -1);
    runState = p.running ? { stage: p.status === 'downloading' ? 'download' : p.status === 'transcribing' ? 'transcribe' : 'analyze', pct: 0, message: p.status === 'downloading' ? '유튜브 영상을 내려받는 중이에요' : '진행 중이에요' } : null;
    $('overviewBox').open = window.innerHeight > 800;
    renderAll();
    if (cur >= 0) video.addEventListener('loadedmetadata', () => { if (project && project.sentences[cur]) video.currentTime = project.sentences[cur].start; }, { once: true });
  }
  async function reload() {
    if (!project) return;
    const p = await guard(() => window.api.getProject(project.id));
    if (!p) return;
    const keepUrl = project.videoUrl;
    project = p;
    const downloading = p.status === 'downloading' && !p.videoUrl;
    const ytPending = !!p.sourceUrl && !p.videoUrl;
    $('missing').querySelector('p').textContent = downloading ? '유튜브 영상을 내려받는 중이에요…' : ytPending ? '영상을 아직 내려받지 못했어요. 위의 [다시 시작]을 눌러 주세요.' : '영상 파일을 찾지 못했어요.';
    $('relinkBtn').hidden = ytPending;
    $('missing').hidden = !!p.videoUrl; video.hidden = !p.videoUrl;
    if (p.videoUrl !== keepUrl && p.videoUrl) { video.src = p.videoUrl; }
    $('pTitle').textContent = (p.overview && p.overview.title_ko) || p.title;
    $('pFile').textContent = p.sourceUrl || p.videoPath;
    if (cur < 0 && p.sentences.length) cur = 0;
    renderAll();
  }
  function renderAll() { renderRun(); renderOverview(); renderList(); renderPanel(); }

  function renderRun() {
    const p = project;
    const done = p.sentences.filter(s => s.analysis).length, total = p.sentences.length;
    let text, pct, btn;
    if (p.running || (runState && ['download', 'audio', 'transcribe', 'overview', 'analyze'].includes(runState.stage))) {
      text = runState ? runState.message : '진행 중이에요';
      pct = runState && runState.stage === 'analyze' ? done / Math.max(1, total) : runState ? runState.pct : 0;
      btn = '멈추기';
    } else if (total && done === total) { text = '모든 문장을 풀었어요 ✓'; pct = 1; btn = ''; }
    else if (p.error) { text = '⚠ ' + p.error; pct = total ? done / total : 0; btn = total ? '나머지 풀기' : '다시 시작'; }
    else if (total && done === 0) { text = '받아쓰기 완료 · 문장을 골라 풀어 보세요'; pct = 0; btn = '전체 풀기'; }
    else if (total) { text = done + ' / ' + total + ' 문장 풀었어요'; pct = done / total; btn = '나머지 풀기'; }
    else { text = '아직 시작 전이에요'; pct = 0; btn = '다시 시작'; }
    $('runText').textContent = text; $('runText').title = text;
    $('runText').classList.toggle('err', !!(p.error && !p.running));
    $('runFill').style.width = Math.round(pct * 100) + '%';
    $('runBtn').textContent = btn; $('runBtn').hidden = !btn;
  }
  $('runBtn').addEventListener('click', async () => {
    if (!project) return;
    if ($('runBtn').textContent === '멈추기') { await guard(() => window.api.cancel(project.id)); return; }
    const analyzeAll = $('runBtn').textContent !== '다시 시작';
    runState = { stage: analyzeAll ? 'analyze' : 'download', pct: 0, message: analyzeAll ? '전체 풀기를 시작하는 중이에요' : '다시 시작하는 중이에요' }; project.running = true; project.error = ''; renderRun();
    await guard(() => window.api.start(project.id, { analyzeAll }));
  });

  function renderOverview() {
    const o = project.overview;
    const hasSentences = project.sentences && project.sentences.length > 0;
    $('overviewBox').hidden = !o && !hasSentences;
    $('ovLevel').hidden = !(o && o.level);
    if (o && o.level) $('ovLevel').textContent = o.level;
    if (!o) {
      $('overview').innerHTML = `<div class="row-btns" style="margin-top:8px;justify-content:space-between"><span class="muted small">필요할 때만 영상 전체 요약·핵심 단어를 AI로 만들 수 있어요 (1회 호출).</span><button class="btn btn-weak btn-sm" type="button" id="mkOverviewBtn">개요 만들기</button></div>`;
      const btn = $('mkOverviewBtn');
      if (btn) btn.addEventListener('click', async () => {
        btn.disabled = true; btn.textContent = '만드는 중…';
        const r = await guard(() => window.api.buildOverview(project.id));
        if (r) { project.overview = r; $('pTitle').textContent = r.title_ko || project.title; renderOverview(); toast('개요를 만들었어요.'); }
        else { btn.disabled = false; btn.textContent = '개요 만들기'; }
      });
      return;
    }
    $('overview').innerHTML = `<div class="ov">
      <div><span class="badge badge-yellow">${esc(o.level || '?')}</span> <span class="muted">${esc(o.level_reason || '')}</span></div>
      <p>${esc(o.summary_ko)}</p>
      ${o.speakers ? `<p class="muted small">🎙 ${esc(o.speakers)}</p>` : ''}
      ${(o.keywords || []).length ? `<div class="kw">${o.keywords.map(k => `<span class="badge badge-blue" title="${esc(k.meaning + (k.why ? ' — ' + k.why : ''))}">${esc(k.word)} · ${esc(k.meaning)}</span>`).join('')}</div>` : ''}
      ${(o.study_tips || []).length ? `<p class="muted small">💡 ${o.study_tips.map(esc).join(' · ')}</p>` : ''}</div>`;
  }

  /** scroll: 지금 문장이 보이게 목록을 움직일지 (해석이 도착해 다시 그릴 때는 움직이지 않는다) */
  function renderList({ scroll = true } = {}) {
    const list = project.sentences;
    const box = $('sentences'), keepTop = box.scrollTop;
    $('sCount').textContent = list.length ? '(' + list.length + ')' : '';
    const items = list.map((s, i) => ({ s, i })).filter(x => filter === 'all' || x.s.star);
    $('sentences').innerHTML = items.length ? items.map(({ s, i }) => `<li class="sen${i === cur ? ' cur' : ''}" data-i="${i}" tabindex="0">
      <span class="t">${fmt(s.start)}</span>
      <span><span class="en">${esc(s.text)}</span><span class="ko${s.analysis ? '' : ' wait'}">${s.analysis ? esc(s.analysis.translation) : '선택해서 풀기'}</span></span>
      <button class="star${s.star ? ' on' : ''}" type="button" data-star="${i}" aria-label="별표" aria-pressed="${!!s.star}">⭐</button></li>`).join('')
      : `<li class="empty">${list.length ? '별표한 문장이 없어요.' : project.status === 'error' ? '받아쓰기에 실패했어요. 위의 오류를 확인해 주세요.' : '받아쓰기가 끝나면 문장이 여기에 나와요.'}</li>`;
    if (scroll) scrollCur(); else box.scrollTop = keepTop;
  }
  function scrollCur() {
    const el = $('sentences').querySelector('.sen.cur');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }
  function setCur(i, { seek = true, play = false } = {}) {
    if (!project || i < 0 || i >= project.sentences.length) return;
    const changed = i !== cur;
    cur = i; revealed = false; heldEnd = false;
    $('sentences').querySelectorAll('.sen').forEach(li => li.classList.toggle('cur', +li.dataset.i === i));
    scrollCur();
    renderPanel();
    const s = project.sentences[i];
    if (seek && video.src) { video.currentTime = s.start; if (play) video.play().catch(() => {}); }
    if (changed) saveLastSoon(s.id);
  }
  // 재생하면서 문장이 바뀔 때마다 저장하지 않고, 1.5초 동안 그대로면 한 번 저장한다
  let lastTimer;
  function saveLastSoon(sid) {
    clearTimeout(lastTimer);
    const id = project.id;
    lastTimer = setTimeout(() => window.api.markProject(id, { lastSentence: sid }).catch(() => {}), 1500);
  }
  $('sentences').addEventListener('click', async e => {
    const st = e.target.closest('[data-star]');
    if (st) {
      const s = project.sentences[+st.dataset.star]; s.star = !s.star;
      await guard(() => window.api.markProject(project.id, { star: { id: s.id, on: s.star } }));
      renderList(); if (+st.dataset.star === cur) renderPanel();
      return;
    }
    const li = e.target.closest('[data-i]');
    if (li) setCur(+li.dataset.i, { play: true });
  });
  $('sentences').addEventListener('keydown', e => {
    const li = e.target.closest('.sen');
    if (!li) return;
    if (e.key === 'Enter' && e.target === li) { e.preventDefault(); setCur(+li.dataset.i, { play: true }); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); li.nextElementSibling?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); li.previousElementSibling?.focus(); }
  });
  document.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach(x => x.classList.toggle('active', x === b));
    renderList();
  }));

  function renderPanel() {
    const panel = $('panel');
    if (!project || cur < 0) {
      panel.innerHTML = `<div class="waiting"><img src="vendor/park-11.png" alt=""><p>${project && project.running ? '받아쓰는 중이에요. 문장이 나오면 여기서 한 문장씩 풀어 드려요.' : '문장을 고르면 해석·단어·문법이 여기에 나와요.'}</p></div>`;
      return;
    }
    const s = project.sentences[cur], a = s.analysis;
    const head = `<div class="head"><span class="muted">${cur + 1} / ${project.sentences.length} · ${fmt(s.start)}–${fmt(s.end)}</span>
      <span class="row-btns"><button class="btn btn-secondary btn-sm" type="button" data-act="hear">🔊 듣기</button>
      <button class="btn btn-secondary btn-sm" type="button" data-act="star">${s.star ? '⭐ 별표 해제' : '☆ 별표'}</button>
      ${a ? '<button class="btn btn-weak btn-sm" type="button" data-act="redo">다시 풀기</button>' : ''}</span></div>`;
    const hidden = dict && !revealed;
    if (!a) {
      panel.innerHTML = head + `<p class="big-en">${hidden ? '🙈 들리는 대로 받아 적어 보세요' : esc(s.text)}</p>` +
        `<div class="waiting"><img src="vendor/park-7.png" alt=""><p>${project.running ? '이 문장도 곧 풀려요. 기다리지 않고 지금 이 문장만 먼저 풀 수 있어요.' : '선택한 문장만 AI API로 풀어요. 필요한 문장에서 아래 버튼을 눌러 주세요.'}</p>
        <button class="btn btn-primary" type="button" data-act="redo">이 문장 풀기</button></div>`;
      return;
    }
    const sec = (title, body) => body ? `<div class="blk"><h3>${title}</h3>${body}</div>` : '';
    panel.innerHTML = head +
      (hidden ? `<p class="big-en">🙈 들리는 대로 받아 적어 보세요</p><div class="reveal"><button class="btn btn-primary" type="button" data-act="reveal">정답 보기</button></div>`
        : `<p class="big-en">${markWords(s.text, a.words)}</p><p class="big-ko">${esc(a.translation)}</p>`) +
      (hidden ? '' :
        sec('끊어 읽기', a.chunks.length ? `<div class="chunks">${a.chunks.map(c => `<div class="clay-sunken chunk"><b>${esc(c.en)}</b><span>${esc(c.ko)}</span></div>`).join('')}</div>` : '') +
        sec('단어', a.words.length ? `<div class="words">${a.words.map(w => `<div class="clay-sunken word"><div class="w"><b>${esc(w.word)}</b><span>${esc([w.lemma && w.lemma !== w.word ? w.lemma : '', w.pos].filter(Boolean).join(' · '))}</span></div><div class="m">${esc(w.meaning)}${w.note ? `<small>${esc(w.note)}</small>` : ''}</div></div>`).join('')}</div>` : '') +
        sec('문법', a.grammar.map(g => `<div class="clay-sunken gram"><b>${esc(g.point)}</b> ${g.part ? `<code>${esc(g.part)}</code>` : ''}<p>${esc(g.explain)}</p></div>`).join('')) +
        sec('표현', a.expressions.map(e => `<div class="exp"><b>${esc(e.phrase)}</b>${esc(e.meaning)}</div>`).join('')) +
        sec('들을 때 주의', a.pronunciation ? `<div class="clay-sunken tip">🎧 ${esc(a.pronunciation)}</div>` : '') +
        sec('받아쓰기 메모', a.note ? `<div class="clay-sunken tip">✏️ ${esc(a.note)}</div>` : ''));
  }
  $('panel').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b || !project) return;
    const s = project.sentences[cur];
    if (b.dataset.act === 'hear') { heldEnd = false; video.currentTime = s.start; video.play().catch(() => {}); }
    if (b.dataset.act === 'reveal') { revealed = true; renderPanel(); }
    if (b.dataset.act === 'star') { s.star = !s.star; await guard(() => window.api.markProject(project.id, { star: { id: s.id, on: s.star } })); renderList(); renderPanel(); }
    if (b.dataset.act === 'redo') {
      b.disabled = true; b.textContent = '푸는 중…';
      const a = await guard(() => window.api.reanalyze(project.id, s.id));
      if (a) { s.analysis = a; renderRun(); renderList(); renderPanel(); toast('풀었어요.'); } else { b.disabled = false; b.textContent = s.analysis ? '다시 풀기' : '이 문장 풀기'; }
    }
  });

  /* ── 영상 조작 ── */
  const playBtn = $('playBtn');
  let raf = 0;
  // 재생 중에는 화면 그릴 때마다(약 60번/초) 위치를 확인한다. timeupdate(약 4번/초)만 쓰면 문장 끝에서
  // 0.25초쯤 늦게 멈춰 다음 문장 첫 단어가 새어 나온다.
  function follow() { tick(); if (!video.paused && !video.ended) raf = requestAnimationFrame(follow); }
  video.addEventListener('play', () => { playBtn.textContent = '⏸'; playBtn.setAttribute('aria-label', '일시정지'); cancelAnimationFrame(raf); raf = requestAnimationFrame(follow); });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '재생'); cancelAnimationFrame(raf); });
  video.addEventListener('error', () => { if (project && project.videoUrl) toast('이 영상은 앱에서 재생할 수 없는 형식이에요. 풀이는 그대로 볼 수 있어요.'); });
  playBtn.addEventListener('click', () => {
    if (!video.src) return;
    if (!video.paused) { video.pause(); return; }
    // 문장 끝에서 멈춰 있었다면 다음 문장부터 이어서 재생한다
    if (heldEnd && project && cur < project.sentences.length - 1) { setCur(cur + 1, { play: true }); return; }
    heldEnd = false;
    video.play().catch(() => {});
  });
  $('prevBtn').addEventListener('click', () => setCur(cur - 1, { play: true }));
  $('nextBtn').addEventListener('click', () => setCur(cur + 1, { play: true }));
  function toggle(btn, val) { btn.setAttribute('aria-pressed', String(val)); return val; }
  $('loopBtn').addEventListener('click', () => { loop = toggle($('loopBtn'), !loop); });
  $('stopBtn').addEventListener('click', () => { stopEach = toggle($('stopBtn'), !stopEach); });
  $('dictBtn').addEventListener('click', () => { dict = toggle($('dictBtn'), !dict); revealed = false; document.body.classList.toggle('dict', dict); renderPanel(); });
  document.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => {
    video.playbackRate = +b.dataset.rate;
    document.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('active', x === b));
  }));
  // 재생 위치에 맞춰 지금 문장을 따라가고, 반복·문장마다 멈춤을 처리한다
  function tick() {
    if (!project || !project.sentences.length) return;
    const t = video.currentTime, list = project.sentences, s = list[cur];
    if (s && !video.paused && t >= s.end - 0.05) {
      if (loop) { video.currentTime = s.start; return; }
      if (stopEach && t < s.end + 0.4) { video.pause(); video.currentTime = Math.min(s.end, video.duration || s.end); heldEnd = true; return; }
    }
    if (heldEnd) return; // 멈춘 문장을 그대로 보여 준다
    const i = list.findIndex((x, k) => t >= x.start - 0.05 && (k === list.length - 1 || t < list[k + 1].start - 0.05));
    if (i >= 0 && i !== cur && !(loop && s)) setCur(i, { seek: false });
    const now = list[i >= 0 ? i : cur];
    const text = now && t >= now.start - 0.1 && t <= now.end + 0.3 ? now.text : '';
    if ($('overlay').textContent !== text) $('overlay').textContent = text;
  }
  video.addEventListener('timeupdate', tick);
  video.addEventListener('seeked', tick);
  // 단축키는 e.code(자판 위치)로 본다. 한글 입력 상태에서는 e.key가 'ㄱ'·'ㅇ'·'ㄴ'으로 들어와서다.
  let kbNav = false;
  document.addEventListener('keydown', e => { if (e.key === 'Tab') kbNav = true; }, true);
  document.addEventListener('pointerdown', () => { kbNav = false; }, true);
  function closeExportMenu(restoreFocus = false) {
    if ($('exportMenu').hidden) return;
    $('exportMenu').hidden = true;
    $('exportBtn').setAttribute('aria-expanded', 'false');
    if (restoreFocus) $('exportBtn').focus();
  }
  document.addEventListener('keydown', e => {
    if ($('study').hidden || e.target.closest('input,select,textarea') || document.querySelector('.modal-backdrop.open')) return;
    if (!$('exportMenu').hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeExportMenu(true); }
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === 'Space') {
      if (e.repeat) return;
      // 키보드(Tab)로 버튼에 이동했거나 요약/메뉴/링크에 포커스가 있으면 그 요소의 기본 동작을 지킨다
      if (e.target.closest('summary, a, [role=menuitem]') || (kbNav && e.target.closest('button'))) return;
      e.preventDefault(); playBtn.click();
    }
    else if (e.code === 'ArrowRight') { e.preventDefault(); $('nextBtn').click(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); $('prevBtn').click(); }
    else if (e.code === 'KeyR' && !e.repeat) $('loopBtn').click();
    else if (e.code === 'KeyD' && !e.repeat) $('dictBtn').click();
    else if (e.code === 'KeyS' && !e.repeat && cur >= 0) $('panel').querySelector('[data-act=star]')?.click();
  });
  $('relinkBtn').addEventListener('click', async () => {
    const f = await guard(() => window.api.pickVideo());
    if (!f) return;
    if (await guard(() => window.api.markProject(project.id, { relink: f }))) reload();
  });
  $('backBtn').addEventListener('click', showHome);
  $('exportBtn').addEventListener('click', e => {
    e.stopPropagation();
    const open = $('exportMenu').hidden;
    $('exportMenu').hidden = !open;
    $('exportBtn').setAttribute('aria-expanded', String(open));
    if (open) $('exportMenu').querySelector('button')?.focus();
  });
  document.addEventListener('click', () => closeExportMenu(false));
  $('exportMenu').addEventListener('click', async e => {
    const b = e.target.closest('[data-export]');
    if (!b) return;
    closeExportMenu(false);
    const out = await guard(() => window.api.exportStudy(project.id, b.dataset.export, !!b.dataset.stars));
    if (out) toast('저장했어요: ' + out.split(/[\\/]/).pop());
  });

  /* ── 진행 소식 ── */
  window.api.onEvent(msg => {
    if (msg.type === 'progress') {
      if (project && msg.id === project.id) {
        runState = msg;
        if (['done', 'error', 'canceled'].includes(msg.stage)) { project.running = false; if (msg.stage === 'error') project.error = msg.message; }
        else project.running = true;
        renderRun();
        if (msg.stage === 'canceled') toast(msg.message);
      } else if (!$('home').hidden) renderProjectsSoon();
    }
    if (msg.type === 'sentences' && project && msg.id === project.id) {
      msg.items.forEach(it => { const s = project.sentences.find(x => x.id === it.id); if (s) s.analysis = it.analysis; });
      renderList({ scroll: false }); renderRun();
      if (msg.items.some(it => project.sentences[cur] && it.id === project.sentences[cur].id)) renderPanel();
    }
    if (msg.type === 'project') {
      if (project && msg.id === project.id) reload();
      else if (!$('home').hidden) renderProjectsSoon();
    }
  });

  /* ── 설정 ── */
  const layer = $('settingsLayer');
  let lastFocus = null;
  function openSettings() {
    lastFocus = document.activeElement;
    layer.inert = false; layer.classList.add('open'); fillSettings(); checkTools();
    $('llmProvider').focus();
  }
  async function closeSettings() {
    // 모델 칸은 칸을 벗어나야(change) 저장되므로, 쓰던 채로 닫으면 여기서 저장한다
    const model = $('llmModel').value.trim();
    if (cfg && model !== (cfg.settings.llm.model || '')) await saveSet({ llm: { provider: $('llmProvider').value, model } });
    layer.classList.remove('open'); layer.inert = true; renderEngineLine();
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }
  ['settingsBtn', 'settingsBtn2', 'settingsBtn3'].forEach(id => $(id).addEventListener('click', openSettings));
  layer.addEventListener('click', e => { if (e.target === layer || e.target.closest('[data-close]')) closeSettings(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && layer.classList.contains('open')) closeSettings(); });

  function fillSettings() {
    const s = cfg.settings;
    $('llmProvider').innerHTML = Object.entries(cfg.providers).map(([id, p]) => `<option value="${esc(id)}"${id === s.llm.provider ? ' selected' : ''}>${esc(p.label)}</option>`).join('');
    $('llmModel').value = s.llm.model || '';
    $('level').innerHTML = Object.entries(cfg.levels).map(([k, v]) => `<option value="${esc(k)}"${k === s.level ? ' selected' : ''}>${esc(v.split(' (')[0])} — ${esc(v.split('). ')[0].split('(')[1] || '')}</option>`).join('');
    $('batch').value = String(s.batchSize);
    $('autoAnalyze').checked = Boolean(s.autoAnalyze);
    $('ffmpeg').value = s.ffmpeg || '';
    $('ytdlp').value = s.ytdlp || '';
    $('asrModel').value = s.asr.localModel; $('asrPython').value = s.asr.python;
    $('asrApiProvider').value = s.asr.apiProvider; $('asrApiModel').value = s.asr.apiModel;
    document.querySelectorAll('[data-engine]').forEach(b => b.classList.toggle('active', b.dataset.engine === s.asr.engine));
    $('asrLocal').hidden = s.asr.engine !== 'local'; $('asrApi').hidden = s.asr.engine !== 'api';
    fillProvider();
    fillAsrKey();
  }
  function fillAsrKey() {
    const id = $('asrApiProvider').value;
    $('asrKeyState').innerHTML = cfg.keys[id] ? '<span class="ok">✓ 저장됨</span>' : id === 'custom' ? '(필요하면)' : '<span class="bad">아직 없음</span>';
    $('asrKey').value = '';
  }
  function fillProvider() {
    const id = $('llmProvider').value, p = cfg.providers[id];
    $('keyGroup').hidden = !p.needsKey && id !== 'custom';
    $('keyState').innerHTML = cfg.keys[id] ? '<span class="ok">✓ 저장됨</span>' : p.needsKey ? '<span class="bad">아직 없음</span>' : '(필요하면)';
    $('keyLink').hidden = !p.keyUrl;
    $('baseGroup').hidden = !['ollama', 'custom'].includes(id);
    $('llmBase').value = cfg.settings.bases[id] || p.base;
    $('llmKey').value = '';
    $('testResult').textContent = '';
  }
  async function saveSet(patch) { const r = await guard(() => window.api.setSettings(patch)); if (r) cfg = r; return r; }
  $('llmProvider').addEventListener('change', async () => {
    const id = $('llmProvider').value;
    $('llmModel').value = cfg.settings.models[id] || '';
    $('modelList').innerHTML = '';
    await saveSet({ llm: { provider: id, model: $('llmModel').value } });
    fillProvider();
  });
  $('llmModel').addEventListener('change', () => saveSet({ llm: { provider: $('llmProvider').value, model: $('llmModel').value.trim() } }));
  $('llmBase').addEventListener('change', () => saveSet({ bases: { [$('llmProvider').value]: $('llmBase').value.trim() } }));
  $('saveKey').addEventListener('click', async () => {
    const key = $('llmKey').value.trim(); // 칸을 비우기 전에 읽어 둔다 (알림 문구를 고를 때 씀)
    const r = await guard(() => window.api.setKey($('llmProvider').value, key));
    if (r) { cfg = r; fillProvider(); fillAsrKey(); toast(key ? '키를 저장했어요.' : '키를 지웠어요.'); }
  });
  $('saveAsrKey').addEventListener('click', async () => {
    const key = $('asrKey').value.trim();
    const r = await guard(() => window.api.setKey($('asrApiProvider').value, key));
    if (r) { cfg = r; fillAsrKey(); fillProvider(); checkTools(); toast(key ? '받아쓰기 키를 저장했어요.' : '받아쓰기 키를 지웠어요.'); }
  });
  $('keyLink').addEventListener('click', () => { const p = cfg.providers[$('llmProvider').value]; if (p.keyUrl) window.api.openExternal(p.keyUrl); });
  $('loadModels').addEventListener('click', async () => {
    $('loadModels').disabled = true;
    const names = await guard(() => window.api.listModels($('llmProvider').value));
    $('loadModels').disabled = false;
    if (!names) return;
    $('modelList').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
    toast(names.length + '개 모델을 불러왔어요. 모델 칸을 눌러 고르세요.');
    $('llmModel').focus();
  });
  $('testLlm').addEventListener('click', async () => {
    $('testResult').textContent = '시험 중…';
    await saveSet({ llm: { provider: $('llmProvider').value, model: $('llmModel').value.trim() } });
    try { const r = await window.api.testLlm(); $('testResult').innerHTML = '<span class="ok">✓ 연결됐어요</span> ' + esc(JSON.stringify(r).slice(0, 80)); }
    catch (e) { $('testResult').innerHTML = '<span class="bad">✕</span> ' + esc(e.message); }
  });
  document.querySelectorAll('[data-engine]').forEach(b => b.addEventListener('click', async () => { await saveSet({ asr: { engine: b.dataset.engine } }); fillSettings(); checkTools(); }));
  $('asrModel').addEventListener('change', () => saveSet({ asr: { localModel: $('asrModel').value } }));
  $('asrPython').addEventListener('change', async () => { await saveSet({ asr: { python: $('asrPython').value.trim() || 'py -3' } }); checkTools(); });
  $('asrApiProvider').addEventListener('change', async () => {
    const v = $('asrApiProvider').value;
    $('asrApiModel').value = v === 'groq' ? 'whisper-large-v3' : v === 'openai' ? 'whisper-1' : $('asrApiModel').value;
    await saveSet({ asr: { apiProvider: v, apiModel: $('asrApiModel').value } });
    fillAsrKey(); checkTools();
  });
  $('asrApiModel').addEventListener('change', () => saveSet({ asr: { apiModel: $('asrApiModel').value.trim() } }));
  $('level').addEventListener('change', () => saveSet({ level: $('level').value }));
  $('batch').addEventListener('change', () => saveSet({ batchSize: +$('batch').value }));
  $('autoAnalyze').addEventListener('change', () => saveSet({ autoAnalyze: $('autoAnalyze').checked }));
  $('ffmpeg').addEventListener('change', async () => { await saveSet({ ffmpeg: $('ffmpeg').value.trim() }); checkTools(); });
  $('ytdlp').addEventListener('change', async () => { await saveSet({ ytdlp: $('ytdlp').value.trim() }); checkTools(); });
  async function checkTools() {
    $('toolState').textContent = '도구 확인 중…';
    const t = await guard(() => window.api.checkTools());
    if (!t) return;
    const s = cfg.settings;
    const ff = t.ffmpeg ? '<span class="ok">✓ ffmpeg</span>' : '<span class="bad">✕ ffmpeg 없음 — 설치하거나 위치를 적어 주세요</span>';
    const yt = t.ytdlp ? `<span class="ok">✓ yt-dlp ${esc(t.ytdlp.version)}</span>` : `<span class="bad">✕ yt-dlp 없음</span> (유튜브용: <code>${esc(s.asr.python)} -m pip install -U yt-dlp</code>)`;
    let asr;
    if (s.asr.engine === 'local') asr = t.whisper.ok ? `<span class="ok">✓ faster-whisper ${esc(t.whisper.version)}</span>` : `<span class="bad">✕ faster-whisper 없음</span> — 명령 창에서 <code>${esc(s.asr.python)} -m pip install faster-whisper</code>`;
    else asr = cfg.keys[s.asr.apiProvider] || s.asr.apiProvider === 'custom' ? '<span class="ok">✓ 받아쓰기 API 키 있음</span>' : `<span class="bad">✕ ${esc(cfg.providers[s.asr.apiProvider].label)} 받아쓰기 키가 없어요 — 바로 위 칸에 넣어 주세요</span>`;
    $('toolState').innerHTML = ff + ' · ' + yt + ' · ' + asr;
  }

  /* ── 쓰기 · 말하기 튜터 ── */
  const SIT_LABELS = { daily: '일상 대화', work: '업무·비즈니스', email: '이메일·메시지', travel: '여행·외출', presentation: '발표·설명' };
  let tutorSit = 'daily';
  let tutorItems = [];
  let tutorCur = null;
  let tutorFilter = 'all';
  let tutorBusy = false;
  let dailyOffset = 0;
  let dailyState = null;
  let activeDailyKey = '';

  function stopSpeech() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (_) { /* 무시 */ }
  }
  function speakEnglish(text, rate = 1) {
    if (!('speechSynthesis' in window)) { toast('이 환경에서는 음성 읽기를 지원하지 않아요.'); return; }
    const s = String(text || '').trim();
    if (!s) return;
    stopSpeech();
    const u = new SpeechSynthesisUtterance(s);
    u.lang = 'en-US';
    u.rate = rate;
    const voices = window.speechSynthesis.getVoices();
    const enVoice = voices.find(v => /^en-US/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
    if (enVoice) u.voice = enVoice;
    window.speechSynthesis.speak(u);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      toast('복사했어요.');
    } catch (_) {
      toast('복사에 실패했어요.');
    }
  }
  async function loadDaily(offset = dailyOffset) {
    dailyOffset = offset;
    const d = await guard(() => window.api.getDailyTutor(offset));
    if (!d) return;
    dailyState = d;
    const c = d.challenge;
    $('dailySit').textContent = SIT_LABELS[c.situation] || c.situation;
    $('dailyKo').textContent = c.ko;
    $('dailyHint').textContent = c.hint || '';
    $('dailyHintBox').open = false;
    $('dailyDone').hidden = !d.doneToday;
    $('dailyStreak').hidden = !(d.streak > 0);
    if (d.streak > 0) $('dailyStreak').textContent = `🔥 ${d.streak}일 연속`;
  }
  async function showTutor() {
    video.pause();
    $('home').hidden = true; $('study').hidden = true; $('tutor').hidden = false;
    const [items] = await Promise.all([guard(() => window.api.listTutor()), loadDaily(dailyOffset)]);
    tutorItems = items || [];
    if (!tutorCur && tutorItems.length) tutorCur = tutorItems[0];
    renderTutorList();
    renderTutorPanel();
    $('tutorInput').focus();
  }
  function renderTutorList() {
    const list = tutorItems.filter(it => tutorFilter === 'all' || it.star);
    $('tutorHistCount').textContent = tutorItems.length ? '(' + tutorItems.length + ')' : '';
    $('tutorList').innerHTML = list.length ? list.map(it => {
      const r = it.result || {};
      const active = tutorCur && tutorCur.id === it.id ? ' cur' : '';
      return `<li class="sen tutor-hist-item${active}" data-tutor-open="${esc(it.id)}" tabindex="0">
        <span>
          <span class="tutor-hist-top"><span class="badge badge-blue">${esc(SIT_LABELS[it.situation] || it.situation)}</span>${it.dailyKey ? `<span class="badge badge-yellow">오늘의 과제</span>` : ''}</span>
          <span class="en">${esc(it.text)}</span>
          <span class="ko">${esc(r.corrected || '')}</span>
        </span>
        <button class="star${it.star ? ' on' : ''}" type="button" data-tutor-star="${esc(it.id)}" aria-label="별표" aria-pressed="${!!it.star}">⭐</button>
        <button class="del" type="button" data-tutor-del="${esc(it.id)}" title="지우기" aria-label="지우기">✕</button>
      </li>`;
    }).join('') : `<li class="empty">${tutorItems.length ? '별표한 연습 기록이 없어요.' : '아직 연습 기록이 없어요. 위에서 문장을 적어 물어보세요.'}</li>`;
  }
  function renderTutorPanel() {
    const panel = $('tutorPanel');
    if (tutorBusy) {
      panel.innerHTML = `<div class="waiting"><img src="vendor/park-11.png" alt=""><p>튜터가 문법과 다양한 원어민 표현을 정리하고 있어요…</p></div>`;
      return;
    }
    if (!tutorCur || !tutorCur.result) {
      panel.innerHTML = `<div class="waiting"><img src="vendor/park-11.png" alt=""><p>왼쪽에 하고 싶은 말을 영어로 적고<br><b>[튜터에게 물어보기]</b>를 눌러 보세요.</p></div>`;
      return;
    }
    const it = tutorCur, r = it.result;
    const when = it.createdAt ? new Date(it.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const head = `<div class="head">
      <span class="row-btns"><span class="badge badge-blue">${esc(SIT_LABELS[it.situation] || it.situation)}</span><span class="muted">${esc(when)}</span></span>
      <span class="row-btns">
        <button class="btn btn-secondary btn-sm" type="button" data-tts="${esc(r.corrected)}" data-rate="1">🔊 듣기</button>
        <button class="btn btn-secondary btn-sm" type="button" data-tts="${esc(r.corrected)}" data-rate="0.75">🐢 느리게</button>
        <button class="btn btn-secondary btn-sm" type="button" data-copy="${esc(r.corrected)}">복사</button>
        <button class="btn btn-secondary btn-sm" type="button" data-tcur-star="1">${it.star ? '⭐ 별표 해제' : '☆ 별표'}</button>
      </span>
    </div>`;
    const fixes = (r.corrections || []).length
      ? `<div class="blk"><h3>문법 · 표현 교정 포인트</h3>${r.corrections.map(c => `<div class="clay-sunken tutor-fix">
          <div class="diff"><span class="badge badge-yellow">${esc(c.type || '교정')}</span>${c.from ? `<del>${esc(c.from)}</del><span>→</span>` : ''}${c.to ? `<ins>${esc(c.to)}</ins>` : ''}</div>
          ${c.explain ? `<p>${esc(c.explain)}</p>` : ''}
        </div>`).join('')}</div>`
      : `<div class="blk"><h3>문법 · 표현 교정 포인트</h3><div class="clay-sunken tip">✅ 문법적으로 아주 자연스러워요! 아래 다양한 표현으로 뉘앙스를 넓혀 보세요.</div></div>`;
    const alts = (r.alternatives || []).length
      ? `<div class="blk"><h3>실제로 다르게 표현하는 예시</h3>${r.alternatives.map(a => `<div class="clay-sunken tutor-alt">
          <div class="tutor-alt-head">
            <span class="badge badge-blue">${esc(a.style || '다른 표현')}</span>
            <span class="row-btns">
              <button class="btn btn-secondary btn-sm" type="button" data-tts="${esc(a.en)}" data-rate="1" aria-label="발음 듣기">🔊</button>
              <button class="btn btn-secondary btn-sm" type="button" data-copy="${esc(a.en)}">복사</button>
            </span>
          </div>
          <div class="en">${esc(a.en)}</div>
          ${a.ko ? `<div class="ko">${esc(a.ko)}</div>` : ''}
          ${a.note ? `<div class="note">💡 ${esc(a.note)}</div>` : ''}
        </div>`).join('')}</div>`
      : '';
    const tip = r.speaking_tip ? `<div class="blk"><h3>말할 때 팁</h3><div class="clay-sunken tip">🎤 ${esc(r.speaking_tip)}</div></div>` : '';
    panel.innerHTML = head +
      (r.summary_ko ? `<p class="tutor-summary">${esc(r.summary_ko)}</p>` : '') +
      `<p class="big-en">${esc(r.corrected || it.text)}</p>` +
      (r.corrected_ko ? `<p class="big-ko">${esc(r.corrected_ko)}</p>` : '') +
      `<div class="clay-sunken tutor-orig"><b>내가 쓴 문장${it.intent ? ' · 의도: ' + esc(it.intent) : ''}</b>${esc(it.text)}</div>` +
      fixes + alts + tip;
  }
  async function askTutorNow() {
    if (tutorBusy) return;
    const text = $('tutorInput').value.trim();
    const intent = $('tutorIntent').value.trim();
    if (!text) { toast('하고 싶은 말을 영어로 먼저 적어 주세요.'); $('tutorInput').focus(); return; }
    tutorBusy = true;
    $('tutorAskBtn').disabled = true;
    $('tutorAskBtn').textContent = '피드백 받는 중…';
    renderTutorPanel();
    try {
      const dailyKey = activeDailyKey || (dailyState && $('tutorIntent').value.trim() === dailyState.challenge.ko ? dailyState.dateKey : '');
      const saved = await guard(() => window.api.askTutor({ text, intent, situation: tutorSit, dailyKey }));
      if (saved) {
        tutorItems.unshift(saved);
        tutorCur = saved;
        if (saved.dailyKey) {
          activeDailyKey = '';
          loadDaily(dailyOffset);
          toast('오늘의 과제 완료! 피드백을 확인해 보세요.');
        } else {
          toast('피드백이 도착했어요.');
        }
      }
    } finally {
      tutorBusy = false;
      $('tutorAskBtn').disabled = false;
      $('tutorAskBtn').textContent = '튜터에게 물어보기';
      renderTutorList();
      renderTutorPanel();
    }
  }
  $('openTutorBtn').addEventListener('click', showTutor);
  $('tutorBackBtn').addEventListener('click', showHome);
  $('dailyNextBtn').addEventListener('click', () => loadDaily(dailyOffset + 1));
  $('dailyUseBtn').addEventListener('click', () => {
    if (!dailyState || !dailyState.challenge) return;
    const c = dailyState.challenge;
    tutorSit = c.situation;
    document.querySelectorAll('[data-sit]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.sit === c.situation)));
    $('tutorIntent').value = c.ko;
    activeDailyKey = dailyState.dateKey;
    $('tutorInput').focus();
    toast('오늘의 과제를 불러왔어요. 영어로 적어 보세요!');
  });
  $('tutorIntent').addEventListener('input', () => {
    if (dailyState && $('tutorIntent').value.trim() !== dailyState.challenge.ko) activeDailyKey = '';
  });
  $('tutorAskBtn').addEventListener('click', askTutorNow);
  $('tutorInput').addEventListener('input', () => {
    $('tutorCount').textContent = `${$('tutorInput').value.length.toLocaleString()} / 2,000자 · Ctrl+Enter 전송`;
  });
  $('tutorInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); askTutorNow(); }
  });
  document.querySelectorAll('[data-sit]').forEach(b => b.addEventListener('click', () => {
    tutorSit = b.dataset.sit;
    document.querySelectorAll('[data-sit]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
  document.querySelectorAll('[data-tfilter]').forEach(b => b.addEventListener('click', () => {
    tutorFilter = b.dataset.tfilter;
    document.querySelectorAll('[data-tfilter]').forEach(x => x.classList.toggle('active', x === b));
    renderTutorList();
  }));
  $('tutorList').addEventListener('click', async e => {
    const del = e.target.closest('[data-tutor-del]');
    if (del) {
      e.stopPropagation();
      const id = del.dataset.tutorDel;
      if (!confirm('이 연습 기록을 지울까요?')) return;
      await guard(() => window.api.deleteTutor(id));
      tutorItems = tutorItems.filter(x => x.id !== id);
      if (tutorCur && tutorCur.id === id) tutorCur = tutorItems[0] || null;
      renderTutorList(); renderTutorPanel();
      return;
    }
    const st = e.target.closest('[data-tutor-star]');
    if (st) {
      e.stopPropagation();
      const item = tutorItems.find(x => x.id === st.dataset.tutorStar);
      if (!item) return;
      const updated = await guard(() => window.api.starTutor(item.id, !item.star));
      if (updated) { item.star = updated.star; renderTutorList(); if (tutorCur && tutorCur.id === item.id) renderTutorPanel(); }
      return;
    }
    const li = e.target.closest('[data-tutor-open]');
    if (li) {
      tutorCur = tutorItems.find(x => x.id === li.dataset.tutorOpen) || null;
      renderTutorList(); renderTutorPanel();
    }
  });
  $('tutorList').addEventListener('keydown', e => {
    const li = e.target.closest('[data-tutor-open]');
    if (!li) return;
    if (e.key === 'Enter' && e.target === li) {
      e.preventDefault();
      tutorCur = tutorItems.find(x => x.id === li.dataset.tutorOpen) || null;
      renderTutorList(); renderTutorPanel();
    }
  });
  $('tutorPanel').addEventListener('click', async e => {
    const tts = e.target.closest('[data-tts]');
    if (tts) { speakEnglish(tts.dataset.tts, +tts.dataset.rate || 1); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) { copyText(cp.dataset.copy); return; }
    const st = e.target.closest('[data-tcur-star]');
    if (st && tutorCur) {
      const updated = await guard(() => window.api.starTutor(tutorCur.id, !tutorCur.star));
      if (updated) {
        tutorCur.star = updated.star;
        const found = tutorItems.find(x => x.id === tutorCur.id);
        if (found) found.star = updated.star;
        renderTutorList(); renderTutorPanel();
      }
    }
  });

  /* ── 업데이트 ── */
  let updateState = null;
  function renderUpdate(state) {
    updateState = state;
    const badges = [$('updateBadge'), $('updateBadge2'), $('updateBadge3')].filter(Boolean);
    const info = $('updateState');
    const checkBtn = $('checkUpdateBtn');
    const installBtn = $('installUpdateBtn');
    if (!state) {
      badges.forEach(b => { b.hidden = true; });
      info.textContent = '버전 정보를 확인하지 못했어요.';
      checkBtn.disabled = true;
      installBtn.hidden = true;
      return;
    }
    const ver = state.currentVersion ? `v${state.currentVersion}` : '';
    if (!state.available) {
      badges.forEach(b => { b.hidden = true; });
      info.textContent = `${ver} · 개발 실행 중이라 자동 업데이트가 꺼져 있어요.`;
      checkBtn.disabled = true;
      installBtn.hidden = true;
      return;
    }
    checkBtn.disabled = state.phase === 'checking' || state.phase === 'downloading';
    installBtn.hidden = state.phase !== 'downloaded';
    if (state.phase === 'downloading') {
      const pct = Math.max(0, Math.min(100, Math.round(state.percent || 0)));
      const label = state.version ? `v${state.version} 받는 중 ${pct}%` : `업데이트 받는 중 ${pct}%`;
      badges.forEach(b => { b.hidden = false; b.classList.remove('ready'); b.textContent = label; });
      info.textContent = `${ver} · ${label}`;
    } else if (state.phase === 'downloaded') {
      const label = state.version ? `v${state.version} 설치 준비` : '새 버전 설치 준비';
      badges.forEach(b => { b.hidden = false; b.classList.add('ready'); b.textContent = label; });
      info.innerHTML = `${esc(ver)} · <span class="ok">✓ ${esc(state.version ? 'v' + state.version : '새 버전')} 준비 완료</span> (종료 시 자동 설치)`;
    } else if (state.phase === 'checking') {
      badges.forEach(b => { b.hidden = true; });
      info.textContent = `${ver} · 새 버전을 확인하는 중…`;
    } else if (state.phase === 'latest') {
      badges.forEach(b => { b.hidden = true; });
      info.innerHTML = `${esc(ver)} · <span class="ok">최신 버전이에요</span>`;
    } else if (state.phase === 'error') {
      badges.forEach(b => { b.hidden = true; });
      info.innerHTML = `${esc(ver)} · <span class="bad">확인 실패 (${esc(state.errorCode || '오류')})</span>`;
    } else {
      badges.forEach(b => { b.hidden = true; });
      info.textContent = `${ver} · 자동 업데이트 켜짐`;
    }
  }
  async function handleUpdateBadgeClick() {
    if (updateState && updateState.phase === 'downloaded') {
      if (confirm('새 버전을 설치하려고 앱을 다시 시작할까요? 진행 중인 작업은 멈춥니다.')) {
        await window.api.installUpdate();
      }
      return;
    }
    openSettings();
  }
  ['updateBadge', 'updateBadge2', 'updateBadge3'].forEach(id => $(id).addEventListener('click', handleUpdateBadgeClick));
  $('checkUpdateBtn').addEventListener('click', async () => {
    const next = await guard(() => window.api.checkUpdate());
    if (next) {
      renderUpdate(next);
      if (next.phase === 'latest') toast('이미 최신 버전이에요.');
      else if (next.phase === 'error') toast('업데이트 확인에 실패했어요.');
    }
  });
  $('installUpdateBtn').addEventListener('click', async () => {
    if (confirm('새 버전을 설치하려고 앱을 다시 시작할까요?')) await window.api.installUpdate();
  });

  /* ── 시작 ── */
  (async () => {
    applyTheme();
    if (window.api.onUpdateState) window.api.onUpdateState(renderUpdate);
    if (window.api.getUpdateState) window.api.getUpdateState().then(renderUpdate).catch(() => renderUpdate(null));
    cfg = await guard(() => window.api.getSettings());
    await showHome();
    if (cfg && !cfg.settings.llm.model) setTimeout(() => toast('먼저 ⚙ 설정에서 해석에 쓸 AI 키와 모델을 정해 주세요.'), 600);
  })();
})();
