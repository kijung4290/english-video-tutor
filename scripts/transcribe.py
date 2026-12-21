# 영상 영어 공부 — 이 PC에서 Whisper(faster-whisper)로 받아쓰기한다.
# 사용법: python transcribe.py --audio 16k.wav --out result.json [--model small] [--lang en]
# 진행률은 stderr에 "PROGRESS 0.42" 줄로, 결과는 --out 파일에 UTF-8 JSON으로 쓴다.
# 오디오는 앱이 ffmpeg로 만든 16kHz 모노 WAV를 직접 읽어 넘긴다(일부 PC의 PyAV 버전 문제를 피함).
import argparse, json, sys, wave
import numpy as np

sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')

ap = argparse.ArgumentParser()
ap.add_argument('--audio', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--model', default='small')
ap.add_argument('--lang', default='en')
ap.add_argument('--device', default='cpu')  # GPU를 쓰려면 cuda (CUDA 12·cuDNN 필요)
args = ap.parse_args()

with wave.open(args.audio, 'rb') as w:
    if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
        sys.exit('16kHz 모노 16비트 WAV가 필요해요.')
    pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

from faster_whisper import WhisperModel

print('STAGE model ' + args.model, file=sys.stderr, flush=True)
compute = 'int8' if args.device in ('auto', 'cpu') else 'float16'
try:
    model = WhisperModel(args.model, device=args.device, compute_type=compute)
except Exception:
    model = WhisperModel(args.model, device='cpu', compute_type='int8')

duration = len(pcm) / 16000.0
segments, info = model.transcribe(pcm, language=args.lang or None, beam_size=5, word_timestamps=True,
                                  vad_filter=True, condition_on_previous_text=False)
out = {'language': info.language, 'duration': duration, 'words': [], 'segments': []}
for seg in segments:
    out['segments'].append({'start': round(seg.start, 3), 'end': round(seg.end, 3), 'text': seg.text.strip()})
    for wd in (seg.words or []):
        out['words'].append({'w': wd.word.strip(), 's': round(wd.start, 3), 'e': round(wd.end, 3)})
    if duration:
        print('PROGRESS %.3f' % min(1.0, seg.end / duration), file=sys.stderr, flush=True)

with open(args.out, 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False)
print('DONE', file=sys.stderr, flush=True)
