# 영상 영어 공부 (english-video-tutor)

영상을 넣으면 **받아쓰기 → 한 문장씩 나누기 → 영상 전체 개요 → 문장별 해석·끊어 읽기·단어·문법·표현·발음**까지 풀어 주는 Windows 로컬 프로그램(Electron).
해석 AI는 여러 회사 모델을 골라 연결한다. 화면은 박주임 디자인(Clay Kit).

## 실행

```bash
npm install
npm start          # 개발 실행
npm test           # 핵심 로직·업데이터 시험 (node --test)
npm run dist:win   # 설치 파일 (dist/EnglishVideoTutor-Setup-<버전>-x64.exe)
```

## 자동 업데이트 및 릴리스

- 설치본은 시작 3초 후 및 4시간마다 `kijung4290/english-video-tutor` GitHub Releases(`latest.yml`)를 확인해 새 버전이 있으면 백그라운드로 내려받습니다.
- **설정 → 업데이트**에서 현재 버전 확인·수동 업데이트 확인·즉시 재시작 설치가 가능하며, 상단 배지에서도 진행률과 설치 대기 상태를 바로 알 수 있습니다.
- 새 버전을 배포할 때는 `package.json` 버전을 올리고 커밋한 뒤 `v<버전>` 태그를 푸시하면 GitHub Actions(`.github/workflows/windows-release.yml`)가 테스트·빌드·릴리스 업로드를 자동으로 수행합니다.

처음 실행하면 ⚙ 설정에서 **해석 AI의 회사·키·모델**을 정한다. 모델 이름은 [목록]으로 그 회사의 모델 목록을 불러와 고르고, [연결 시험]으로 확인한다.

## 필요한 것

| 무엇 | 왜 | 확인 |
|---|---|---|
| ffmpeg | 영상에서 소리 뽑기 | PATH 또는 winget 설치 위치를 자동으로 찾음. 설정에서 직접 지정 가능 |
| yt-dlp | 유튜브 링크로 영상·영어 자막 내려받기 (선택) | `py -3 -m pip install -U yt-dlp` · 설정 창에 ✓ 표시 |
| 파이썬 + `faster-whisper` | 이 PC 받아쓰기(무료·오프라인) | `py -3 -m pip install faster-whisper` · 설정 창에 ✓ 표시 |
| AI API 키 | 해석 (Ollama·LM Studio는 키 없이 내 PC에서) | 설정 → 키 저장 |

자막 파일(.srt·.vtt)이 있으면 홈에서 "자막 파일도 함께 쓰기"를 켜서 받아쓰기를 건너뛸 수 있다.

## 연결할 수 있는 AI

| 해석 (대화 모델) | 방식 |
|---|---|
| OpenAI | `/chat/completions`, JSON 모드 |
| Claude (Anthropic) | `/v1/messages` |
| Google Gemini | `:generateContent`, JSON 응답 |
| OpenRouter · Groq · DeepSeek | OpenAI 호환 |
| Ollama (내 PC) | `/api/chat`, `format: json` |
| OpenAI 호환 주소 직접 입력 | LM Studio 등 |

| 받아쓰기 | 방식 |
|---|---|
| 이 PC Whisper | `scripts/transcribe.py` (faster-whisper, 단어별 시각) — base·small·medium·large-v3 |
| 받아쓰기 API | OpenAI `whisper-1`, Groq `whisper-large-v3`, OpenAI 호환 주소 (`verbose_json` + 단어 시각, 25MB 이하) |

## 구조

```
main.js              창, 설정·키 저장(safeStorage 암호화), IPC, 내보내기(Markdown·CSV)
preload.js           화면에 여는 기능 목록 (contextIsolation + sandbox)
src/core/
  providers.js       회사별 요청 만들기·응답 읽기·JSON 꺼내기·재시도·모델 목록
  transcribe.js      이 PC Whisper 실행 / 받아쓰기 API
  media.js           ffmpeg 찾기·소리 추출
  sentences.js       단어 시각 → 문장, 자막 파싱(SRT·VTT, 유튜브식 되풀이 정리)
  prompts.js         개요·문장 묶음 요청 문구, 답 다듬기
  pipeline.js        소리 → 받아쓰기 → 문장 → 개요 → 묶음 해석 (묶음마다 저장, 이어서 하기)
  store.js           공부 묶음 저장 (사용자 폴더/projects/<id>/project.json)
renderer/            화면 (vendor/에 clay.css·Pretendard·박주임 그림)
scripts/transcribe.py  설치본에서는 asar 밖(asarUnpack)에 둔다
test/core.test.js
```

- 설정·키·공부 기록은 `%APPDATA%\영상 영어 공부\` 에 있다. 영상 파일은 복사하지 않고 경로만 기억한다(옮기면 [영상 다시 연결]).
- 해석은 고른 문장 근처부터 먼저 묶어 보낸다. 중간에 멈추거나 앱을 꺼도 [이어서 풀기]로 남은 문장만 푼다.
- 답이 모델의 출력 한도에 걸려 잘리면 문장 묶음을 반으로 나눠 다시 보낸다(한 문장까지). 출력 한도를 넘었다는 400 오류가 오면 한도를 8192 → 4096으로 낮춰 다시 보낸다. 키·모델·요청 형식 오류(4xx)는 다시 시도하지 않는다.
- DeepSeek·Groq는 출력 8192 토큰까지만 받아서 그 이상 요청하지 않는다. Ollama는 입력 창(num_ctx)을 16K로 넓혀 긴 받아쓰기가 잘리지 않게 한다.
- 이 PC의 faster-whisper는 PyAV 버전 문제로 파일을 직접 못 여는 경우가 있어서, ffmpeg로 만든 16kHz WAV를 숫자 배열로 넘긴다. 기본은 CPU(int8).
- 받아쓰기·소리 추출을 멈출 때는 `taskkill /T`로 자식까지 끈다(py 런처만 끄면 python.exe가 남을 수 있음).
- Node 23.x는 한글 경로에서 `fs.rmSync(recursive)`가 프로세스를 죽인다. 설정 폴더 이름에 한글이 있어 `store.rmTree`로 하나씩 지운다.
- 같은 Node는 `TextDecoder('windows-1252')`를 latin1처럼 읽어 ’ “ ”가 깨진다. UTF-8이 아닌 자막은 `decodeSubtitleBytes`가 Windows-1252 표로 직접 읽는다.

## 보안

- 화면(renderer)은 contextIsolation + sandbox + nodeIntegration 끔. 화면에 여는 기능은 `preload.js`에 적힌 것뿐이다.
- AI 답·자막 글자는 모두 이스케이프한다. 단어 밑줄(`renderer/text.js`의 `markWords`)은 원문 위치로 범위를 찾고 조각마다 이스케이프한다.
- 설정 값은 메인 프로세스가 다시 검사한다: 주소는 Ollama·직접 입력만 바꿀 수 있고(저장된 클라우드 키가 다른 주소로 가지 않게), 파이썬 명령은 `py`·`python`·실제 python.exe 뒤에 `-3` 같은 안전한 옵션만, ffmpeg는 실제 ffmpeg.exe만 받는다.
- 앱은 하나만 실행되고(같은 기록을 두 곳에서 고치지 않게), 카메라·마이크 등 권한 요청은 모두 거절한다.

## 화면

- 홈: 영상 끌어다 놓기·고르기, 지난 공부 목록(진행률·난이도·별표 수), **쓰기 · 말하기 튜터** 이동
- 쓰기 · 말하기 튜터: **오늘의 과제**(60문장 내장·힌트·연속 출석 기록), 상황 선택(일상·업무·이메일·여행·발표), 영어 문장 작성 + 한국어 의도 메모 → AI 문법 교정·다양한 원어민 표현 예시·말하기 팁, 발음 듣기(TTS `1×`/`0.75×`), 연습 기록(별표·삭제)
- 공부: 영상(문장 자막 겹쳐 보기) · ⏮ ▶ ⏭ · 문장 반복 · 문장마다 멈춤(멈춘 뒤 ▶를 누르면 다음 문장) · 자막 가리기(받아쓰기 연습) · 속도 0.75/1/1.25 · 영상 한눈에 보기 · 문장 목록(별표) · 오른쪽 풀이(단어는 문장에 밑줄)
- 단축키: Space 재생/멈춤, ←/→ 이전·다음 문장, R 반복, D 자막 가리기, S 별표 (자판 위치로 읽어서 한글 입력 상태에서도 된다)
- 받아쓰기 API 키는 설정의 [받아쓰기 API] 아래 칸에 따로 넣는다 (해석 AI와 같은 회사면 같은 키를 쓴다)
- 내보내기: 공부 노트(Markdown), 단어장(CSV, 엑셀·Anki), 별표 문장만

## 시험

`node --test test/core.test.js` (21개) — 문장 나누기, 자막(HTML 기호·인코딩), 회사별 요청·출력 한도, JSON 꺼내기, 재시도·취소, 잘린 답 나누기, 파이프라인 이어서 하기, 파이썬 명령 검사, 단어 밑줄 HTML 안전성.

앱을 띄워 하는 시험 (`tmp/evt/`, git 제외):
- `e2e.js` — 가짜 OpenAI 호환 서버 + 실제 Whisper로 영상 → 풀이 → 별표 → 내보내기
- `e2e-extra.js` — 설정 검증, 단축키, 문장마다 멈춤 → 다음 문장, 키 저장, 받아쓰기 API 키, 한 개만 실행
- `e2e-scroll-kill.js` — 해석 도착 뒤 목록 스크롤 유지, 받아쓰기 취소 때 python.exe 정리
