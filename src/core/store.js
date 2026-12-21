'use strict';
// 공부 묶음(영상 하나)을 사용자 폴더의 projects/<id>/project.json 에 저장한다. 영상 파일은 복사하지 않고 경로만 기억한다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * 폴더째 지운다. 일부 Node 버전(23.x)은 한글 경로에서 fs.rmSync(recursive)가 프로세스를 죽여서
 * (앱 설정 폴더 이름에 한글이 들어간다) 파일을 하나씩 지운다.
 */
function rmTree(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) rmTree(p); else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

class Store {
  constructor(root) {
    this.root = root;
    this.cache = new Map();
    fs.mkdirSync(root, { recursive: true });
  }
  dir(id) {
    if (!/^[a-z0-9-]{6,40}$/.test(String(id))) throw new Error('잘못된 공부 묶음이에요.');
    return path.join(this.root, id);
  }
  create({ videoPath, title, subtitlePath, sourceUrl, preferYoutubeSub }) {
    const id = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
    const now = new Date().toISOString();
    const vp = videoPath || '';
    const p = { id, title: title || (vp ? path.basename(vp).replace(/\.[^.]+$/, '') : '유튜브 영상'), videoPath: vp, subtitlePath: subtitlePath || '',
      sourceUrl: sourceUrl || '', preferYoutubeSub: preferYoutubeSub !== undefined ? Boolean(preferYoutubeSub) : false,
      createdAt: now, updatedAt: now, status: 'new', sentences: [], overview: null, error: '', lastSentence: '' };
    fs.mkdirSync(this.dir(id), { recursive: true });
    return this.save(p);
  }
  load(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const file = path.join(this.dir(id), 'project.json');
    if (!fs.existsSync(file)) throw new Error('공부 묶음을 찾지 못했어요.');
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    this.cache.set(id, p);
    return p;
  }
  /** 임시 파일에 쓴 뒤 바꿔 끼워, 쓰는 도중 꺼져도 파일이 깨지지 않게 한다. */
  save(p) {
    p.updatedAt = new Date().toISOString();
    const file = path.join(this.dir(p.id), 'project.json');
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(p));
    try {
      fs.renameSync(tmp, file);
    } catch (e) {
      // 백신·검색 색인이 잠깐 파일을 잡고 있으면 Windows에서 바꿔 끼우기가 실패한다 → 복사로 대신한다
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      fs.copyFileSync(tmp, file);
      try { fs.unlinkSync(tmp); } catch (_) { /* 다음 저장 때 덮어쓴다 */ }
    }
    this.cache.set(p.id, p);
    return p;
  }
  list() {
    return fs.readdirSync(this.root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => {
      try {
        const p = this.load(d.name);
        const done = p.sentences.filter(s => s.analysis).length;
        const hasLocal = !!(p.videoPath && fs.existsSync(p.videoPath));
        return { id: p.id, title: p.overview && p.overview.title_ko ? p.overview.title_ko : p.title,
          file: p.sourceUrl ? 'YouTube · ' + p.sourceUrl.replace(/^https?:\/\/(www\.)?/i, '') : path.basename(p.videoPath || ''),
          videoPath: p.videoPath || '', sourceUrl: p.sourceUrl || '',
          status: p.status, total: p.sentences.length, done, stars: p.sentences.filter(s => s.star).length, level: p.overview ? p.overview.level : '',
          updatedAt: p.updatedAt, exists: hasLocal || !!p.sourceUrl };
      } catch (_) { return null; }
    }).filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  remove(id) {
    rmTree(this.dir(id));
    this.cache.delete(id);
  }
}

module.exports = { Store, rmTree };
