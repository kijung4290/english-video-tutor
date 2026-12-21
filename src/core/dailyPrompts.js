'use strict';
// 글쓰기·말하기 튜터 — 매일 한 문장씩 연습하는 오늘의 과제 목록 (오프라인·무료, 60문장)

const DAILY_CHALLENGES = [
  { situation: 'daily', ko: '오늘 좀 피곤해서 집에 가서 일찍 쉬려고 해요.', hint: 'exhausted / head home / turn in early' },
  { situation: 'work', ko: '회의 시간을 내일 오후 2시로 미룰 수 있을까요?', hint: 'reschedule / push back / work for you' },
  { situation: 'email', ko: '확인해 주셔서 감사합니다. 첨부 파일 참고 부탁드립니다.', hint: 'getting back to me / attached / please find' },
  { situation: 'travel', ko: '이 근처에 현지인들이 자주 가는 조용한 카페가 있나요?', hint: 'around here / locals / low-key / quiet' },
  { situation: 'presentation', ko: '오늘 발표에서는 세 가지 핵심 포인트를 공유하겠습니다.', hint: 'walk you through / key takeaways' },
  { situation: 'daily', ko: '오랜만이에요! 요즘 어떻게 지내세요?', hint: 'been a while / how have you been' },
  { situation: 'work', ko: '이 부분은 제가 오늘 퇴근 전까지 마무리해서 보내드릴게요.', hint: 'wrap up / end of the day / EOD' },
  { situation: 'email', ko: '바쁘시겠지만 이번 주 금요일까지 회신 부탁드립니다.', hint: 'when you get a chance / by Friday' },
  { situation: 'travel', ko: '이 옷 다른 색깔이나 한 치수 큰 것도 있나요?', hint: 'come in / a size up' },
  { situation: 'presentation', ko: '지금 보시는 그래프는 지난 6개월간의 변화를 보여 줍니다.', hint: 'illustrates / over the past six months' },
  { situation: 'daily', ko: '방금 말한 표현이 정말 마음에 드네요. 다시 한 번만 말해 줄 수 있어요?', hint: 'love that phrase / catch that / repeat' },
  { situation: 'work', ko: '죄송하지만 방금 말씀하신 부분을 제가 제대로 이해했는지 확인하고 싶어요.', hint: 'make sure I’m on the same page / double-check' },
  { situation: 'email', ko: '혹시 일정이 변경되면 미리 알려 주시면 감사하겠습니다.', hint: 'keep me posted / heads-up / in advance' },
  { situation: 'travel', ko: '여기 와이파이 비밀번호가 뭔지 알 수 있을까요?', hint: 'Could I get / Wi-Fi password' },
  { situation: 'presentation', ko: '질문이 있으시면 언제든지 편하게 말씀해 주세요.', hint: 'feel free to jump in / anytime' },
  { situation: 'daily', ko: '이번 주말에 특별한 계획 있어요? 시간 되면 커피 한잔해요.', hint: 'up to anything / grab a coffee' },
  { situation: 'work', ko: '우선순위를 다시 정해서 중요한 것부터 처리하는 게 좋을 것 같아요.', hint: 'reprioritize / tackle the urgent ones first' },
  { situation: 'email', ko: '지난번에 요청드린 자료를 아직 받지 못해 다시 한번 연락드립니다.', hint: 'following up on / just checking in' },
  { situation: 'travel', ko: '창가 자리로 앉을 수 있을까요? 아니면 예약이 다 찼나요?', hint: 'by the window / fully booked' },
  { situation: 'presentation', ko: '간단히 정리하자면, 이번 프로젝트의 목표는 시간을 절반으로 줄이는 것입니다.', hint: 'in short / cut … in half' },
  { situation: 'daily', ko: '생각보다 훨씬 재미있었어요. 추천해 줘서 고마워요!', hint: 'way better than expected / thanks for the tip' },
  { situation: 'work', ko: '조금 늦을 것 같아요. 10분 안에 회의실에 도착할게요.', hint: 'running a bit behind / be there in 10' },
  { situation: 'email', ko: '늦게 답장드려 죄송합니다. 확인이 조금 늦었습니다.', hint: 'sorry for the delayed response / just catching up' },
  { situation: 'travel', ko: '계산서 따로 계산할 수 있나요? 카드로 할게요.', hint: 'split the bill / pay separately / on my card' },
  { situation: 'presentation', ko: '이 방식의 가장 큰 장점은 누구나 쉽게 따라 할 수 있다는 점입니다.', hint: 'biggest upside / beginner-friendly / easy to follow' },
  { situation: 'daily', ko: '요즘 날씨가 변덕스러워서 감기 걸리지 않게 조심해야 해요.', hint: 'all over the place / catch a cold' },
  { situation: 'work', ko: '좋은 아이디어네요. 현실적으로 어떤 단계부터 시작하면 좋을까요?', hint: 'solid idea / practically speaking / first step' },
  { situation: 'email', ko: '아래 내용을 검토해 보시고 의견 있으면 알려 주세요.', hint: 'take a look at / share your thoughts' },
  { situation: 'travel', ko: '이 버스 시내 중심으로 가는 거 맞나요?', hint: 'head downtown / go to the city center' },
  { situation: 'presentation', ko: '이제 다음 슬라이드로 넘어가서 실제 사례를 살펴보겠습니다.', hint: 'move on to / take a look at a real example' },
  { situation: 'daily', ko: '깜빡하고 우산을 안 가져왔는데 밖에 비가 많이 오네요.', hint: 'left … at home / pouring outside' },
  { situation: 'work', ko: '지금 진행 중인 작업이 있어서 목요일부터 도와드릴 수 있을 것 같아요.', hint: 'tied up with / free up on Thursday' },
  { situation: 'email', ko: '궁금한 점이 있으시면 언제든 편하게 연락 주세요.', hint: 'don’t hesitate to reach out' },
  { situation: 'travel', ko: '체크아웃은 몇 시까지인가요? 짐을 잠깐 맡길 수 있을까요?', hint: 'check-out time / store my luggage' },
  { situation: 'presentation', ko: '시간 관계상 세부 수치는 자료 마지막 페이지에 정리해 두었습니다.', hint: 'in the interest of time / detailed figures / appendix' },
  { situation: 'daily', ko: '솔직히 말해서 처음에는 좀 망설였는데 해 보길 정말 잘했어요.', hint: 'to be honest / hesitant at first / glad I tried' },
  { situation: 'work', ko: '이번 주에 가장 잘된 점과 아쉬웠던 점을 한 가지씩 얘기해 봐요.', hint: 'went well / could be improved' },
  { situation: 'email', ko: '약속드린 대로 수정된 문서를 다시 보내드립니다.', hint: 'as promised / revised version / updated' },
  { situation: 'travel', ko: '메뉴 중에서 맵지 않고 담백한 걸로 추천해 주실 수 있어요?', hint: 'not too spicy / mild / recommend' },
  { situation: 'presentation', ko: '마치기 전에 여러분이 기억해 주셨으면 하는 한 마디가 있습니다.', hint: 'before I wrap up / one last takeaway' },
  { situation: 'daily', ko: '전화하려던 참이었는데 먼저 연락해 줘서 반가워요.', hint: 'about to call / glad you reached out' },
  { situation: 'work', ko: '그 문제는 예상 못 했네요. 원인을 먼저 파악해 볼게요.', hint: 'didn’t see that coming / look into the cause' },
  { situation: 'email', ko: '참고하실 수 있도록 회의 요약 내용을 아래에 정리했습니다.', hint: 'for your reference / quick recap' },
  { situation: 'travel', ko: '혹시 여기서 사진 한 장만 찍어 주실 수 있을까요?', hint: 'take a quick photo / would you mind' },
  { situation: 'presentation', ko: '실제로 적용해 보니 예상보다 반응이 훨씬 좋았습니다.', hint: 'put it into practice / response was much better' },
  { situation: 'daily', ko: '요즘 저녁마다 산책하는 습관을 들이려고 노력 중이에요.', hint: 'build a habit / go for a walk' },
  { situation: 'work', ko: '제 생각에는 일정을 조금 넉넉하게 잡는 게 안전할 것 같아요.', hint: 'build in a buffer / give ourselves extra time' },
  { situation: 'email', ko: '기다리시게 해 드려 죄송합니다. 현재 진행 상황을 공유드립니다.', hint: 'thank you for your patience / quick update' },
  { situation: 'travel', ko: '이 영수증 다시 발급해 주실 수 있나요? 회사에 제출해야 해서요.', hint: 'reissue a receipt / expense report' },
  { situation: 'presentation', ko: '조금 더 쉽게 설명하기 위해 간단한 비유를 들어 보겠습니다.', hint: 'put it simply / quick analogy' },
  { situation: 'daily', ko: '아침을 못 먹어서 벌써 배가 고프네요. 점심 뭐 먹을까요?', hint: 'skipped breakfast / starving / up for lunch' },
  { situation: 'work', ko: '업무가 좀 겹쳐서 이 건은 다음 주로 조정할 수 있을까요?', hint: 'a lot on my plate / push this to next week' },
  { situation: 'email', ko: '함께 협업할 수 있어 기쁩니다. 앞으로 잘 부탁드립니다.', hint: 'looking forward to working with you' },
  { situation: 'travel', ko: '길이 좀 헷갈리는데 지하철역으로 가는 가장 빠른 길이 어디인가요?', hint: 'turned around / quickest way to' },
  { situation: 'presentation', ko: '끝까지 경청해 주셔서 감사합니다. 이제 질문을 받겠습니다.', hint: 'thank you for your attention / open the floor for questions' },
  { situation: 'daily', ko: '덕분에 문제가 금방 해결됐어요. 정말 큰 도움이 됐습니다.', hint: 'couldn’t have done it without you / lifesaver' },
  { situation: 'work', ko: '회의록은 제가 정리해서 오늘 오후 중으로 공유하겠습니다.', hint: 'take notes / send out the recap' },
  { situation: 'email', ko: '말씀하신 조건으로 진행하는 데 문제없음을 확인드립니다.', hint: 'confirm / sounds good / on those terms' },
  { situation: 'travel', ko: '이 자리에 누가 앉아 있나요? 잠깐 앉아도 될까요?', hint: 'is this seat taken / mind if I sit' },
  { situation: 'presentation', ko: '처음과 비교했을 때 우리가 얼마나 성장했는지 분명하게 보입니다.', hint: 'how far we’ve come / clear contrast' },
];

/** 로컬 기준 YYYY-MM-DD */
function getDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return getDateKey(dt);
}

function dayHash(dateKey) {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 날짜와 offset(다른 문장 보기)으로 오늘의 과제 문장을 뽑는다. */
function getDailyChallenge(dateKey = getDateKey(), offset = 0) {
  const n = DAILY_CHALLENGES.length;
  const off = Math.max(0, Math.floor(Number(offset) || 0));
  const idx = (dayHash(dateKey) + off * 7) % n;
  const item = DAILY_CHALLENGES[idx];
  return { id: `${dateKey}#${idx}`, dateKey, offset: off, ...item };
}

/** 연습 기록에서 오늘 완료 여부, 연속 일수(streak), 누적 과제 완료 일수를 계산한다. */
function calcStreak(items = [], todayKey = getDateKey()) {
  const days = new Set();
  for (const it of items) {
    if (it && typeof it.dailyKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.dailyKey)) {
      days.add(it.dailyKey);
    }
  }
  const doneToday = days.has(todayKey);
  let streak = 0;
  let cursor = doneToday ? todayKey : shiftDateKey(todayKey, -1);
  while (days.has(cursor)) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return { doneToday, streak, totalDays: days.size };
}

module.exports = { DAILY_CHALLENGES, getDateKey, shiftDateKey, getDailyChallenge, calcStreak };
