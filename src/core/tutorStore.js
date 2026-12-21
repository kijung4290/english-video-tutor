'use strict';
// 글쓰기·말하기 튜터 연습 기록 저장소 (사용자 폴더/tutor-history.json, 최대 200건 보관)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ITEMS = 200;

class TutorStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.items = null;
  }

  _load() {
    if (this.items) return this.items;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.items = Array.isArray(raw) ? raw : [];
    } catch (_) {
      this.items = [];
    }
    return this.items;
  }

  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.items || [], null, 2), 'utf8');
    try {
      fs.renameSync(tmp, this.filePath);
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      fs.copyFileSync(tmp, this.filePath);
      try { fs.unlinkSync(tmp); } catch (_) { /* 무시 */ }
    }
  }

  list() {
    return [...this._load()];
  }

  add({ text, intent = '', situation = 'daily', dailyKey = '', result }) {
    const list = this._load();
    const cleanDay = /^\d{4}-\d{2}-\d{2}$/.test(String(dailyKey || '')) ? String(dailyKey) : '';
    const item = {
      id: Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
      createdAt: new Date().toISOString(),
      text: String(text || '').trim(),
      intent: String(intent || '').trim(),
      situation: String(situation || 'daily'),
      dailyKey: cleanDay,
      star: false,
      result,
    };
    list.unshift(item);
    // 별표한 항목은 최대한 보존하면서 최대 보관 수를 유지한다
    while (list.length > MAX_ITEMS) {
      let dropIdx = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        if (!list[i].star) { dropIdx = i; break; }
      }
      list.splice(dropIdx >= 0 ? dropIdx : list.length - 1, 1);
    }
    this._save();
    return item;
  }

  setStar(id, on) {
    const list = this._load();
    const found = list.find(x => x.id === id);
    if (!found) throw new Error('연습 기록을 찾지 못했어요.');
    found.star = Boolean(on);
    this._save();
    return found;
  }

  remove(id) {
    const list = this._load();
    const idx = list.findIndex(x => x.id === id);
    if (idx >= 0) {
      list.splice(idx, 1);
      this._save();
    }
    return true;
  }
}

module.exports = { TutorStore, MAX_ITEMS };
