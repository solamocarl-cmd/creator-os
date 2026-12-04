#!/usr/bin/env bash
# Generates synthetic test media with FFmpeg into tests/e2e/fixtures.
set -euo pipefail
cd "$(dirname "$0")"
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
else
  echo "espeak-ng not found: skipping speech.mp4 (transcription test)"
fi
# A short HEVC (H.265) clip, like an iPhone "High Efficiency" video.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=360x640:rate=30 -f lavfi -i sine=frequency=440 \
  -t 2 -c:v libx265 -x265-params log-level=error -tag:v hvc1 -pix_fmt yuv420p -c:a aac -shortest hevc.mp4
echo "Fixtures written to $(pwd)"
