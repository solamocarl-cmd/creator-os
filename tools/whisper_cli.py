"""whisper INPUT [--model small] [--language en] [--out DIR] [--max-words N]: transcribe with faster-whisper.
Writes NAME.srt, .vtt, .txt and .json (every word with start/end seconds) to --out."""
import argparse, json, os, sys, time
def ts(t, sep=','):
    t = max(0.0, t); ms = int(round(t * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"
p = argparse.ArgumentParser(prog='whisper', description='Transcribe audio or video with Whisper (faster-whisper), word timestamps included.')
p.add_argument('input'); p.add_argument('--model', default=os.environ.get('WHISPER_MODEL', 'small'), help='tiny, base, small, medium, large-v3, large-v3-turbo')
p.add_argument('--language', default=None); p.add_argument('--out', default='.')
p.add_argument('--max-words', type=int, default=0, help='subtitle lines of at most N words (0 = whole sentences)')
a = p.parse_args()
from faster_whisper import WhisperModel
t0 = time.time(); model = WhisperModel(a.model, device='auto', compute_type='auto')
segs, info = model.transcribe(a.input, language=a.language, word_timestamps=True, vad_filter=True)
segments = []
for s in segs:
    ws = [{'word': w.word.strip(), 'start': round(w.start, 3), 'end': round(w.end, 3), 'probability': round(w.probability, 3)} for w in (s.words or [])]
    segments.append({'start': round(s.start, 3), 'end': round(s.end, 3), 'text': s.text.strip(), 'words': ws})
    print(f"[{ts(s.start, '.')}] {s.text.strip()}", flush=True)
lines = segments
if a.max_words:
    chunks = [s['words'][i:i + a.max_words] for s in segments for i in range(0, len(s['words']), a.max_words)]
    lines = [{'start': c[0]['start'], 'end': c[-1]['end'], 'text': ' '.join(w['word'] for w in c)} for c in chunks]
os.makedirs(a.out, exist_ok=True); base = os.path.join(a.out, os.path.splitext(os.path.basename(a.input))[0])
with open(base + '.srt', 'w', encoding='utf-8') as f: f.write(''.join(f"{i}\n{ts(l['start'])} --> {ts(l['end'])}\n{l['text']}\n\n" for i, l in enumerate(lines, 1)))
with open(base + '.vtt', 'w', encoding='utf-8') as f: f.write('WEBVTT\n\n' + ''.join(f"{ts(l['start'], '.')} --> {ts(l['end'], '.')}\n{l['text']}\n\n" for l in lines))
with open(base + '.txt', 'w', encoding='utf-8') as f: f.write(' '.join(s['text'] for s in segments) + '\n')
with open(base + '.json', 'w', encoding='utf-8') as f: json.dump({'language': info.language, 'duration': info.duration, 'model': a.model, 'segments': segments}, f, ensure_ascii=False, indent=1)
print(f"Done in {time.time() - t0:.1f}s: {base}.srt/.vtt/.txt/.json (language {info.language})", file=sys.stderr)
