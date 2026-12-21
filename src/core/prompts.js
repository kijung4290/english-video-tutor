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

const SITUATIONS = {
  daily: '일상 대화 (친구·지인·동료와 편한 대화)',
  work: '업무·비즈니스 (회의·협업·상사/거래처)',
  email: '이메일·메시지 (간결하고 정중한 서면 표현)',
  travel: '여행·외출 (공항·식당·호텔·쇼핑)',
  presentation: '발표·설명 (논리적이고 또렷한 말하기)',
};

/** 글쓰기·말하기 튜터 요청 문구 */
function writingTutorPrompt({ text, intent = '', situation = 'daily', level = 'intermediate' } = {}) {
  const sit = SITUATIONS[situation] || SITUATIONS.daily;
  return {
    system: [
      '당신은 한국인 학습자를 돕는 친절하고 실전적인 영어 글쓰기·말하기 튜터입니다.',
      '사용자가 적은 영어 문장(또는 한국어가 섞인 초안)을 보고, 문법·어휘·어순·뉘앙스를 짚어 주고 실제 원어민이 상황에 따라 다르게 말하는 다양한 예시를 알려 줍니다.',
      '설명은 모두 한국어로 짧고 명확하게 쓰고, 영어 예문은 자연스러운 영어 그대로 둡니다.',
      '답은 설명 없이 JSON 객체 하나만 출력합니다.',
    ].join('\n'),
    maxTokens: 3500,
    user: `학습자 수준: ${levelText(level)}
상황: ${sit}
${intent ? `원래 하고 싶었던 말(한국어): "${intent}"\n` : ''}학습자가 작성한 문장:
"${text}"

아래 JSON 형식으로 답해 주세요.
{
  "summary_ko": "잘 쓴 점과 고칠 핵심을 담은 한 줄 총평",
  "corrected": "의미는 그대로 살리고 이 상황에 가장 자연스럽게 고친 영어 문장",
  "corrected_ko": "고친 문장의 자연스러운 한국어 뜻",
  "corrections": [
    { "from": "원래 표현", "to": "고친 표현", "type": "문법|어휘|어순|뉘앙스|철자", "explain": "왜 바꾸면 좋은지 쉽게 설명" }
  ],
  "alternatives": [
    { "style": "캐주얼|정중·격식|원어민 구어체|더 간결하게", "en": "실제로 다르게 표현하는 영어 문장", "ko": "한국어 뜻", "note": "어떤 상황·뉘앙스에 어울리는지 한 줄" }
  ],
  "speaking_tip": "말할 때 강세·연음·억양·멈춤 팁 (없으면 빈 글자)"
}
- 이미 완벽하고 자연스러운 문장이라도 corrections는 빈 배열([])로 두고, 더 다양한 표현을 alternatives에 4~5개 채워 주세요.
- alternatives는 캐주얼, 정중·격식, 원어민 구어체, 더 간결하게 등 결이 분명히 다른 예시 4~5개를 제시합니다.`,
  };
}

/** 튜터 응답을 화면에 안전하게 쓸 모양으로 다듬는다. */
function normalizeTutorResult(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  return {
    summary_ko: str(raw.summary_ko),
    corrected: str(raw.corrected),
    corrected_ko: str(raw.corrected_ko),
    corrections: arr(raw.corrections).filter(c => c && typeof c === 'object').map(c => ({
      from: str(c.from),
      to: str(c.to),
      type: str(c.type) || '표현',
      explain: str(c.explain),
    })).filter(c => c.from || c.to || c.explain),
    alternatives: arr(raw.alternatives).filter(a => a && typeof a === 'object').map(a => ({
      style: str(a.style) || '다른 표현',
      en: str(a.en),
      ko: str(a.ko),
      note: str(a.note),
    })).filter(a => a.en),
    speaking_tip: str(raw.speaking_tip),
  };
}

module.exports = { LEVELS, SITUATIONS, overviewPrompt, sentencesPrompt, normalizeAnalysis, writingTutorPrompt, normalizeTutorResult };
