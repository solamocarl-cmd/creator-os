#!/usr/bin/env bash
# Generates synthetic test media with FFmpeg into tests/e2e/fixtures.
set -euo pipefail
cd "$(dirname "$0")"
here="$(pwd)"
mkdir -p fixtures && cd fixtures
q="-hide_banner -loglevel error -y"
# 20 s talking clip at 30000/1001 with pauses at 6-7.5 s and 11-12.2 s and a loud stretch at 14-17 s
ffmpeg $q -f lavfi -i "testsrc=s=1280x720:r=30000/1001:d=20" \
  -f lavfi -i "aevalsrc='if(between(t,6,7.5)+between(t,11,12.2),0,if(between(t,14,17),0.8,0.25)*sin(2*PI*330*t))':s=48000:d=20" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest talk2.mp4
# 8 s B-roll, 25 fps, no audio
ffmpeg $q -f lavfi -i "mandelbrot=s=640x360:r=25" -t 8 -c:v libvpx-vp9 -b:v 1M -an city-broll.webm
# 30 s music bed
ffmpeg $q -f lavfi -i "sine=f=110:d=30" -f lavfi -i "sine=f=165:d=30" -filter_complex amix=inputs=2 -c:a aac music.m4a
# Reference: five 1.5 s shots
ffmpeg $q -f lavfi -i "color=red:s=720x1280:r=30:d=1.5" -f lavfi -i "color=blue:s=720x1280:r=30:d=1.5" \
  -f lavfi -i "testsrc2=s=720x1280:r=30:d=1.5" -f lavfi -i "color=green:s=720x1280:r=30:d=1.5" \
  -f lavfi -i "color=yellow:s=720x1280:r=30:d=1.5" -f lavfi -i "sine=f=300:d=7.5" \
  -filter_complex "[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0[v]" -map "[v]" -map 5:a \
  -c:v libx264 -pix_fmt yuv420p -c:a aac reference.mp4
# Real speech (needs espeak-ng) for transcription: 30000/1001 with two long pauses
if command -v espeak-ng >/dev/null; then
  espeak-ng -m -s 150 -w speech.wav '<speak>Hi, welcome back to the channel. <break time="1500ms"/> Today I am walking through the city at night. <break time="1200ms"/> The lights downtown are incredible. This is the best view of the skyline. <break time="900ms"/> If you like this video, subscribe for more city walks.</speak>'
  ffmpeg $q -f lavfi -i "testsrc2=s=1280x720:r=30000/1001" -i speech.wav -af "apad=pad_dur=0.5" -shortest \
    -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 speech.mp4
  rm -f speech.wav
  # About a minute of talk with three topics, each opening on a strong line, and one restarted
  # sentence (a retake): for making several shorts from one recording.
  espeak-ng -m -s 150 -w long.wav '<speak>Why do your videos stop getting views after a week? <break time="600ms"/> The first second decides everything. People scroll past a slow start. Open on the most surprising thing you say. <break time="1500ms"/> Three mistakes beginners make with lighting. <break time="500ms"/> The light is behind them. The light. <break time="400ms"/> The light is too far away from the face. And they mix warm and cold bulbs in one room. <break time="1500ms"/> How I plan a whole week of posts in one hour. <break time="600ms"/> I write five ideas on Sunday. I record them all in one go. Then I post one every other day. <break time="1500ms"/> Thanks for watching, see you tomorrow.</speak>'
  ffmpeg $q -f lavfi -i "testsrc2=s=720x1280:r=30" -i long.wav -af "apad=pad_dur=0.5" -shortest \
    -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 talk-long.mp4
  rm -f long.wav
  # A "myth vs fact" video that follows the template's script: for the templates test.
  espeak-ng -s 150 -g 6 -w myth.wav 'Fitness myths you still believe. Myth: cardio burns the most fat. Fact: muscle burns more fat all day long. Myth: you have to train every single day. Fact: your muscles grow when you rest. Follow for more fitness tips.'
  ffmpeg $q -f lavfi -i "testsrc2=s=540x960:r=30" -i myth.wav -shortest \
    -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 myth.mp4
  rm -f myth.wav
else
  echo "espeak-ng not found: skipping speech.mp4 (transcription test)"
fi
# Editing events with known times (30 fps): a hard cut out of fast motion at 2.0 s, a
# 0.6 s dissolve centred on 3.7 s, a 0.6 s fade through black centred on 5.1 s, and a
# two-frame white flash at frames 189-190 (6.3 s) that is not a cut.
ffmpeg $q -f lavfi -i "mandelbrot=s=360x640:r=30,trim=duration=2" -f lavfi -i "testsrc2=s=360x640:r=30:d=2" \
  -f lavfi -i "smptehdbars=s=360x640:r=30:d=2" -f lavfi -i "cellauto=s=360x640:r=30:rule=110,trim=duration=2" \
  -filter_complex "[0:v]setpts=PTS-STARTPTS,fps=30,settb=1/30,format=yuv420p[a];[1:v]fps=30,settb=1/30,format=yuv420p[b];[2:v]fps=30,settb=1/30,format=yuv420p[c];[3:v]setpts=PTS-STARTPTS,fps=30,settb=1/30,format=yuv420p[d];[a][b]concat=n=2:v=1:a=0,settb=1/30[ab];[ab][c]xfade=transition=fade:duration=0.6:offset=3.4,settb=1/30[abc];[abc][d]xfade=transition=fadeblack:duration=0.6:offset=4.8,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(n,189,190)'[v]" \
  -map "[v]" -c:v libx264 -pix_fmt yuv420p -r 30 edits.mp4
# A short HEVC (H.265) clip, like an iPhone "High Efficiency" video.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=360x640:rate=30 -f lavfi -i sine=frequency=440 \
  -t 2 -c:v libx265 -x265-params log-level=error -tag:v hvc1 -pix_fmt yuv420p -c:a aac -shortest hevc.mp4
# An iPhone-style recording: HEVC in a .mov, stored sideways (960x540) with a 90° rotation
# flag so it shows upright (540x960), AAC sound, and a hard cut from a colour test pattern to
# bars at exactly 3.0 s. Most desktop browsers play its sound with a black picture.
ffmpeg $q -f lavfi -i "testsrc2=s=960x540:r=30:d=3" -f lavfi -i "smptebars=s=960x540:r=30:d=3" -f lavfi -i "sine=f=330:d=6" \
  -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]" -map "[v]" -map 2:a \
  -c:v libx265 -x265-params log-level=error -tag:v hvc1 -c:a aac -shortest phone-tmp.mov
ffmpeg $q -display_rotation 90 -i phone-tmp.mov -c copy -tag:v hvc1 phone-hevc.mov
rm -f phone-tmp.mov
# A longer, full-size phone clip (HEVC 1080×1920, 15 s), long enough to watch it convert.
ffmpeg $q -f lavfi -i "testsrc2=s=1080x1920:r=30:d=15" -f lavfi -i "sine=f=330:d=15" \
  -c:v libx265 -x265-params log-level=error -preset ultrafast -tag:v hvc1 -pix_fmt yuv420p -c:a aac -shortest phone-hevc-tall.mp4
# A styled reference (12 s) with known features, for the free reference reader: captions 56%
# down, white with the last word yellow and a thick black outline; a headline at the top for
# 3 s; four shots with cuts at 3, 6 and 9 s, the one at 6 s a 1.2x punch-in; a white flash on
# each cut; a music bed at 120 bpm; a whoosh on each cut.
pat() { echo "geq=lum='128+70*sin(X/$1+$3)*cos(Y/$2)':cb='128+40*sin(Y/90)':cr='128+40*cos(X/70+$3)'"; }
ffmpeg $q -f lavfi -i "color=s=540x960:r=30:d=3,format=yuv420p,$(pat 31 47 0)" \
  -f lavfi -i "color=s=540x960:r=30:d=3,format=yuv420p,$(pat 23 29 1.5)" \
  -f lavfi -i "color=s=540x960:r=30:d=3,format=yuv420p,$(pat 23 29 1.5),crop=450:800,scale=540:960" \
  -f lavfi -i "color=s=540x960:r=30:d=3,format=yuv420p,$(pat 41 19 3)" \
  -f lavfi -i "aevalsrc='0.12*sin(2*PI*220*t)+0.09*sin(2*PI*330*t)+0.5*exp(-30*mod(t,0.5))*sin(2*PI*60*t)+0.5*(random(0)*2-1)*lt(mod(t+0.02,3),0.14)*gt(t,1)':s=44100:d=12" \
  -filter_complex "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0,setsar=1,$(python3 "$here/make-reference.py")[v]" \
  -map "[v]" -map 4:a -c:v libx264 -pix_fmt yuv420p -r 30 -c:a aac styled.mp4
echo "Fixtures written to $(pwd)"
