'use strict';
// 모델에게 보내는 요청 문구. 답은 항상 JSON 하나로 받는다.

const LEVELS = {
  beginner: '초급 (중학교 영어 정도). 기초 단어도 설명하고 문법은 아주 쉽게 풀어 준다.',
  intermediate: '중급 (수능·토익 600~800 정도). 고등학교 수준 이상의 단어와 헷갈리기 쉬운 구문을 설명한다.',
  advanced: '고급 (원어민 영상을 대부분 이해함). 관용 표현·뉘앙스·구어체·문화적 맥락 위주로 설명한다.',
};

function levelText(level) { return LEVELS[level] || LEVELS.intermediate; }

const SYSTEM = [
  '당신은 한국인 학습자를 돕는 친절한 영어 선생님입니다.',
  '설명은 모두 한국어로, 짧고 정확하게 씁니다. 영어 예문은 영어 그대로 둡니다.',
  '받아쓰기 원문에는 오타·빠진 말이 있을 수 있습니다. 원문을 고치지 말고, 이상한 곳은 note에 짧게 알려 줍니다.',
  '답은 설명 없이 JSON 객체 하나만 출력합니다.',
].join('\n');

/** 영상 전체 개요: 주제·요약·난이도·핵심 단어 */
function overviewPrompt(sentences, { level, title } = {}) {
  let text = sentences.map(s => s.text).join(' ');
  const words = text.split(/\s+/);
  if (words.length > 6000) text = words.slice(0, 6000).join(' ') + ' …(이하 생략)';
  return {
    system: SYSTEM,
    maxTokens: 4000,
    user: `아래는 영어 영상의 받아쓰기 전체입니다${title ? ` (파일 이름: ${title})` : ''}.
학습자 수준: ${levelText(level)}

다음 JSON 형식으로 답해 주세요.
{
  "title_ko": "영상 내용을 나타내는 한국어 제목",
  "summary_ko": "3~5문장 한국어 요약",
  "topic": "주제 한두 단어 (한국어)",
  "level": "A1|A2|B1|B2|C1|C2 중 하나 (영상 영어의 난이도)",
  "level_reason": "난이도를 그렇게 본 이유 한 문장",
  "speakers": "말하는 사람·말투 특징 한 문장 (예: 한 명이 빠르게 말하는 강연체)",
  "keywords": [{ "word": "영어 단어나 표현", "meaning": "한국어 뜻", "why": "이 영상에서 왜 중요한지 짧게" }],
  "study_tips": ["이 영상으로 공부할 때 팁 2~3개"]
}
keywords는 이 영상을 이해하는 데 꼭 필요한 것으로 8~15개 고릅니다.

받아쓰기:
${text}`,
  };
}

/** 문장 묶음 해석. 앞뒤 문장을 함께 주어 맥락에 맞게 옮기게 한다. */
function sentencesPrompt(batch, { level, before = '', after = '', overview } = {}) {
  const items = batch.map(s => ({ id: s.id, text: s.text }));
  return {
    system: SYSTEM,
    maxTokens: Math.min(16000, 1800 * batch.length + 1000),
    user: `영어 영상의 문장들을 한 문장씩 공부할 수 있게 풀어 주세요.
학습자 수준: ${levelText(level)}
${overview ? `영상 주제: ${overview.topic || ''} — ${overview.summary_ko || ''}\n` : ''}${before ? `바로 앞 문맥: "${before}"\n` : ''}${after ? `바로 뒤 문맥: "${after}"\n` : ''}
문장마다 아래 형식으로, 받은 id를 그대로 써서 답해 주세요.
{
  "items": [
    {
      "id": "받은 id",
      "translation": "자연스러운 한국어 해석",
      "chunks": [{ "en": "의미 단위로 끊은 영어 덩어리", "ko": "그 덩어리의 직역" }],
      "words": [{ "word": "문장에 나온 형태", "lemma": "사전 표제어", "pos": "품사(한국어: 명사·동사…)", "meaning": "이 문장에서의 뜻", "note": "쓰임·비슷한 말·주의점 (없으면 빈 글자)" }],
      "grammar": [{ "point": "문법 이름 (예: 현재완료, 관계대명사 that)", "part": "문장에서 해당 부분", "explain": "왜 이렇게 쓰였는지 쉽게" }],
      "expressions": [{ "phrase": "관용 표현·구동사·구어체", "meaning": "뜻과 뉘앙스" }],
      "pronunciation": "연음·축약·강세 등 들을 때 주의할 점 (없으면 빈 글자)",
      "note": "받아쓰기가 이상해 보이면 짧게, 아니면 빈 글자"
    }
  ]
}
- chunks는 끊어 읽기용으로 2~6개, 원문 순서 그대로.
- words는 학습자 수준에서 모를 만한 것만 0~6개. 너무 쉬운 단어(the, is…)는 넣지 않습니다.
- grammar는 0~3개, expressions는 0~3개. 없으면 빈 배열.

문장:
${JSON.stringify(items, null, 1)}`,
  };
}

/** 모델 답을 화면이 쓰기 좋은 모양으로 다듬는다. 빠진 칸은 빈 값으로 채운다. */
function normalizeAnalysis(raw) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  return {
    translation: str(raw.translation),
    chunks: arr(raw.chunks).map(c => ({ en: str(c.en), ko: str(c.ko) })).filter(c => c.en),
    words: arr(raw.words).map(w => ({ word: str(w.word), lemma: str(w.lemma), pos: str(w.pos), meaning: str(w.meaning), note: str(w.note) })).filter(w => w.word),
    grammar: arr(raw.grammar).map(g => ({ point: str(g.point), part: str(g.part), explain: str(g.explain) })).filter(g => g.point || g.explain),
    expressions: arr(raw.expressions).map(e => ({ phrase: str(e.phrase), meaning: str(e.meaning) })).filter(e => e.phrase),
    pronunciation: str(raw.pronunciation),
    note: str(raw.note),
  };
}

module.exports = { LEVELS, overviewPrompt, sentencesPrompt, normalizeAnalysis };
