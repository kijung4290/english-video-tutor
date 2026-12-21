'use strict';
// 영상 하나를 공부 자료로 만드는 흐름: 소리 추출 → 받아쓰기 → 문장 나누기 → 전체 개요 → 문장별 해석
// 해석은 몇 문장씩 묶어 보내고, 묶음이 끝날 때마다 저장한다(중간에 꺼도 이어서 한다).
const fs = require('fs');
const path = require('path');
const { extractAudio } = require('./media');
const { runLocal, runApi } = require('./transcribe');
const { fromWords, fromSegments, parseSubtitles, decodeSubtitleBytes } = require('./sentences');
const { overviewPrompt, sentencesPrompt, normalizeAnalysis } = require('./prompts');
const { chatJSON } = require('./providers');
const { downloadYoutube } = require('./youtube');

class Pipeline {
  /**
   * deps: { store, getSettings(), llmConfig(), asrKey(provider), ffmpeg(), emit(channel, payload), chat? }
   */
  constructor(deps) {
    this.d = deps;
    this.jobs = new Map(); // projectId → { ctrl, done }
    this.chat = deps.chat || chatJSON;
  }

  running(id) { return this.jobs.has(id); }

  cancel(id) {
    const job = this.jobs.get(id);
    if (job) job.ctrl.abort();
  }

  /** 멈추고, ffmpeg·파이썬이 실제로 끝나 저장까지 마칠 때까지 기다린다. */
  async stop(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.ctrl.abort();
    await job.done;
  }

  async stopAll() {
    await Promise.all([...this.jobs.keys()].map(id => this.stop(id)));
  }

  progress(p, stage, pct, message, extra = {}) {
    this.d.emit('progress', { id: p.id, stage, pct: Math.max(0, Math.min(1, pct || 0)), message, ...extra });
  }

  /** 끝나지 않은 단계부터 이어서 한다. analyzeAll이 거짓이고 autoAnalyze 설정도 꺼져 있으면 받아쓰기까지만 한다. */
  run(id, opts = {}) {
    if (this.jobs.has(id)) return this.jobs.get(id).done;
    const p = this.d.store.load(id); // 못 불러오면 여기서 오류 (작업 표시를 남기지 않는다)
    const ctrl = new AbortController();
    const job = { ctrl, done: null };
    job.done = this.work(p, ctrl, opts).finally(() => this.jobs.delete(id));
    this.jobs.set(id, job);
    return job.done;
  }

  async work(p, ctrl, { analyzeAll = false } = {}) {
    const { store } = this.d;
    try {
      p.error = '';
      if (p.sourceUrl && (!p.videoPath || !fs.existsSync(p.videoPath))) await this.downloadSource(p, ctrl.signal);
      if (!p.sentences.length) await this.transcribe(p, ctrl.signal);
      const shouldAnalyze = analyzeAll || Boolean(this.d.getSettings().autoAnalyze);
      if (!shouldAnalyze) {
        p.status = p.sentences.every(s => s.analysis) ? 'ready' : (p.sentences.some(s => s.analysis) ? 'partial' : 'transcribed');
        store.save(p);
        this.progress(p, 'done', 1, '받아쓰기 완료 · 풀 문장을 선택해 주세요.');
        return;
      }
      if (!p.overview) await this.overview(p, ctrl.signal);
      await this.analyzeAll(p, ctrl.signal);
      p.status = 'ready';
      store.save(p);
      this.progress(p, 'done', 1, '모든 문장을 풀었어요.');
    } catch (e) {
      const canceled = ctrl.signal.aborted;
      p.status = p.sentences.length ? 'partial' : 'error';
      p.error = canceled ? '' : e.message;
      store.save(p);
      this.progress(p, canceled ? 'canceled' : 'error', 0, canceled ? '멈췄어요. 다시 시작하면 이어서 해요.' : e.message);
    } finally {
      this.d.emit('project', { id: p.id });
    }
  }

  async downloadSource(p, signal) {
    const work = path.join(this.d.store.dir(p.id));
    p.status = 'downloading';
    this.d.store.save(p);
    this.d.emit('project', { id: p.id });
    const tool = this.d.ytdlp ? this.d.ytdlp() : null;
    const ffmpeg = this.d.ffmpeg ? this.d.ffmpeg() : null;
    const res = await downloadYoutube({
      tool,
      url: p.sourceUrl,
      workDir: work,
      ffmpeg,
      useSubs: p.preferYoutubeSub !== false,
      signal,
      onProgress: (f, msg) => this.progress(p, 'download', f, msg || '유튜브 영상을 내려받는 중이에요'),
    });
    p.videoPath = res.videoPath;
    if (res.title) p.title = res.title;
    if (res.subtitlePath && p.preferYoutubeSub !== false) p.subtitlePath = res.subtitlePath;
    p.status = 'transcribing';
    this.d.store.save(p);
    this.d.emit('project', { id: p.id });
  }

  async transcribe(p, signal) {
    const s = this.d.getSettings();
    const work = path.join(this.d.store.dir(p.id));
    p.status = 'transcribing';
    let result;
    if (p.subtitlePath) {
      this.progress(p, 'transcribe', 0.5, '자막 파일을 읽고 있어요');
      if (!fs.existsSync(p.subtitlePath)) throw new Error('자막 파일이 없어요: ' + p.subtitlePath);
      const segs = parseSubtitles(decodeSubtitleBytes(fs.readFileSync(p.subtitlePath)));
      if (!segs.length) throw new Error('자막 파일에서 문장을 찾지 못했어요.');
      result = { words: [], segments: segs, source: 'subtitle' };
    } else {
      const ffmpeg = this.d.ffmpeg();
      if (!ffmpeg) throw new Error('ffmpeg를 찾지 못했어요. 설정에서 ffmpeg.exe 위치를 지정해 주세요.');
      if (!fs.existsSync(p.videoPath)) throw new Error('영상 파일이 없어요: ' + p.videoPath);
      const api = s.asr.engine === 'api';
      const audio = path.join(work, api ? 'audio.mp3' : 'audio.wav');
      await extractAudio(ffmpeg, p.videoPath, audio, { kind: api ? 'mp3' : 'wav', signal,
        onProgress: f => this.progress(p, 'audio', f, '영상에서 소리를 뽑고 있어요') });
      if (api) {
        this.progress(p, 'transcribe', 0.1, '받아쓰기 API로 보내는 중이에요');
        result = await runApi({ provider: s.asr.apiProvider, base: s.asr.apiProvider === 'custom' ? (s.bases || {}).custom : undefined, apiKey: this.d.asrKey(s.asr.apiProvider),
          model: s.asr.apiModel, audioPath: audio, lang: s.asr.lang || 'en', signal });
      } else {
        result = await runLocal({ python: s.asr.python, model: s.asr.localModel, wavPath: audio, outPath: path.join(work, 'transcript.json'), lang: s.asr.lang || 'en', signal,
          onProgress: (f, msg) => this.progress(p, 'transcribe', f, msg || '이 PC에서 받아쓰는 중이에요') });
      }
      result.source = api ? 'api' : 'local';
      try { fs.unlinkSync(audio); } catch (_) { /* 지워지지 않아도 괜찮다 */ }
    }
    const sentences = result.words && result.words.length ? fromWords(result.words) : fromSegments(result.segments);
    if (!sentences.length) throw new Error('영상에서 영어 말소리를 찾지 못했어요.');
    p.sentences = sentences;
    p.asrSource = result.source;
    p.status = 'analyzing';
    this.d.store.save(p);
    this.d.emit('project', { id: p.id });
  }

  async overview(p, signal) {
    const s = this.d.getSettings();
    this.progress(p, 'overview', 0.3, '영상 전체를 먼저 훑어보고 있어요');
    const raw = await this.chat(this.d.llmConfig(), overviewPrompt(p.sentences, { level: s.level, title: p.title }), { signal });
    const str = v => (v === null || v === undefined ? '' : String(v));
    p.overview = { title_ko: str(raw.title_ko), summary_ko: str(raw.summary_ko), topic: str(raw.topic), level: str(raw.level), level_reason: str(raw.level_reason), speakers: str(raw.speakers),
      keywords: (Array.isArray(raw.keywords) ? raw.keywords : []).filter(k => k && k.word).map(k => ({ word: str(k.word), meaning: str(k.meaning), why: str(k.why) })),
      study_tips: (Array.isArray(raw.study_tips) ? raw.study_tips : []).filter(t => t !== null && t !== undefined).map(str) };
    this.d.store.save(p);
    this.d.emit('project', { id: p.id });
  }

  /** 아직 안 풀린 문장을 묶어서 차례로 푼다. 사용자가 고른 문장(p.lastSentence) 근처부터 먼저 한다. */
  async analyzeAll(p, signal) {
    const s = this.d.getSettings();
    const size = Math.max(1, Math.min(12, +s.batchSize || 6));
    p.status = 'analyzing';
    const total = p.sentences.length;
    for (;;) {
      if (signal.aborted) throw new Error('취소했어요.');
      const todo = p.sentences.filter(x => !x.analysis);
      if (!todo.length) return;
      const pivot = Math.max(0, p.sentences.findIndex(x => x.id === p.lastSentence));
      const first = todo.find(x => p.sentences.indexOf(x) >= pivot) || todo[0];
      const start = p.sentences.indexOf(first);
      const batch = p.sentences.slice(start, start + size).filter(x => !x.analysis);
      this.progress(p, 'analyze', (total - todo.length) / total, '문장을 풀고 있어요 (' + (total - todo.length) + ' / ' + total + ')', { done: total - todo.length, total });
      await this.analyzeSplit(p, batch, signal);
    }
  }

  /** 답이 출력 한도에 걸려 잘리면 묶음을 반으로 나눠 다시 보낸다 (한 문장까지). */
  async analyzeSplit(p, batch, signal) {
    try {
      await this.analyzeBatch(p, batch, signal);
    } catch (e) {
      if (e.code !== 'TRUNCATED' || batch.length < 2) throw e;
      const half = Math.ceil(batch.length / 2);
      await this.analyzeSplit(p, batch.slice(0, half), signal);
      await this.analyzeSplit(p, batch.slice(half), signal);
    }
  }

  async analyzeBatch(p, batch, signal) {
    const s = this.d.getSettings();
    const i0 = p.sentences.indexOf(batch[0]), i1 = p.sentences.indexOf(batch[batch.length - 1]);
    const before = p.sentences.slice(Math.max(0, i0 - 2), i0).map(x => x.text).join(' ');
    const after = p.sentences.slice(i1 + 1, i1 + 3).map(x => x.text).join(' ');
    const raw = await this.chat(this.d.llmConfig(), sentencesPrompt(batch, { level: s.level, before, after, overview: p.overview }), { signal });
    // 모델이 null·글자 같은 이상한 항목을 섞어 보내도 객체만 쓴다
    const items = (Array.isArray(raw.items) ? raw.items : Array.isArray(raw) ? raw : []).filter(it => it && typeof it === 'object' && !Array.isArray(it));
    const byId = new Map(items.map(it => [String(it.id), it]));
    let got = 0;
    batch.forEach((sen, k) => {
      // id를 빠뜨린 모델도 있어서, 순서가 맞으면 순서로도 맞춘다
      const it = byId.get(sen.id) || (items.length === batch.length ? items[k] : null);
      if (it) { sen.analysis = normalizeAnalysis(it); sen.error = ''; got++; }
    });
    if (!got) throw new Error('모델 답에 문장 해석이 없었어요. 다른 모델을 써 보거나 한 번에 보내는 문장 수를 줄여 주세요.');
    // 일부만 빠졌으면 빠진 문장은 다음 묶음에서 다시 시도된다
    this.d.store.save(p);
    this.d.emit('sentences', { id: p.id, items: batch.filter(x => x.analysis).map(x => ({ id: x.id, analysis: x.analysis })) });
  }

  /** 한 문장만 다시 풀기 (화면의 [이 문장 풀기]·[다시 풀기]) */
  async reanalyze(id, sid) {
    const p = this.d.store.load(id);
    const sen = p.sentences.find(x => x.id === sid);
    if (!sen) throw new Error('문장을 찾지 못했어요.');
    // 기존 해석은 새 답이 올 때까지 그대로 둔다 (그 사이 다른 저장이 일어나도 해석이 사라지지 않게)
    await this.analyzeBatch(p, [sen], undefined);
    return sen.analysis;
  }

  /** 개요만 따로 만들기 (수동 모드에서 사용자가 원할 때 1회 호출) */
  async buildOverview(id) {
    const p = this.d.store.load(id);
    if (!p.sentences.length) throw new Error('아직 받아쓰기가 끝나지 않았어요.');
    await this.overview(p, new AbortController().signal);
    return p.overview;
  }
}

module.exports = { Pipeline };
