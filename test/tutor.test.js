'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writingTutorPrompt, normalizeTutorResult } = require('../src/core/prompts');
const { TutorStore } = require('../src/core/tutorStore');

test('쓰기·말하기 튜터 프롬프트: 상황·의도·수준·JSON 형식을 포함한다', () => {
  const p = writingTutorPrompt({
    text: 'I want ask can we change time.',
    intent: '시간을 바꿀 수 있을지 물어보고 싶어요',
    situation: 'email',
    level: 'beginner',
  });
  assert.match(p.user, /이메일·메시지/);
  assert.match(p.user, /시간을 바꿀 수 있을지/);
  assert.match(p.user, /초급/);
  assert.match(p.user, /alternatives/);
});

test('쓰기·말하기 튜터 응답 정규화: 잘못된 항목은 거르고 빈 값은 문자열로 채운다', () => {
  const r = normalizeTutorResult({
    summary_ko: ' 잘 썼어요 ',
    corrected: 'Could we reschedule the meeting?',
    corrections: [null, 'bad', { from: 'want ask', to: 'would like to ask', explain: '정중한 표현' }, {}],
    alternatives: [{ style: '캐주얼', en: 'Can we move it to tomorrow?' }, { ko: '없는 문장' }],
    speaking_tip: null,
  });
  assert.equal(r.summary_ko, '잘 썼어요');
  assert.equal(r.corrections.length, 1);
  assert.equal(r.corrections[0].type, '표현');
  assert.equal(r.alternatives.length, 1);
  assert.equal(r.speaking_tip, '');
});

test('TutorStore: 추가·조회·별표·삭제·영속 저장이 동작한다', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evt-tutor-'));
  const file = path.join(root, 'tutor-history.json');
  const store = new TutorStore(file);
  const a = store.add({ text: 'Hello there', intent: '인사', situation: 'daily', result: { corrected: 'Hi there!' } });
  const b = store.add({ text: 'Please check', situation: 'work', result: { corrected: 'Could you check this?' } });
  assert.deepStrictEqual(store.list().map(x => x.id), [b.id, a.id]);

  store.setStar(a.id, true);
  const reloaded = new TutorStore(file);
  assert.equal(reloaded.list().find(x => x.id === a.id).star, true);

  reloaded.remove(b.id);
  assert.equal(reloaded.list().length, 1);
  fs.rmSync(root, { recursive: true, force: true });
});
