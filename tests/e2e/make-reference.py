# Writes the filter that draws the text and flashes on the styled reference (make-fixtures.sh).
# Writes the ffmpeg filter for a generated reference video (styled.mp4) with known features.
import sys
W, H, FS = 540, 960, 44
CW = FS * 0.6  # DejaVu Sans Mono: each character is 0.6 em wide
font = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
phrases = ['TRAIN HARD TODAY', 'EAT MORE PROTEIN', 'SLEEP EIGHT HOURS', 'DRINK YOUR WATER', 'LIFT HEAVY THINGS', 'REST IS GROWTH', 'STAY VERY CONSISTENT', 'TRUST THE PROCESS']
cy = int(H * 0.56)
parts = []
for i, p in enumerate(phrases):
    a, b = i * 1.5, i * 1.5 + 1.5
    x0 = (W - len(p) * CW) / 2
    en = f"enable='between(t,{a},{b - 0.01})'"
    parts.append(f"drawtext=fontfile={font}:text='{p}':fontsize={FS}:fontcolor=white:borderw=4:bordercolor=black:x={x0:.1f}:y={cy}-ascent:{en}")
    last = p.split(' ')[-1]
    xl = x0 + (len(p) - len(last)) * CW
    parts.append(f"drawtext=fontfile={font}:text='{last}':fontsize={FS}:fontcolor=0xFFD400:borderw=4:bordercolor=black:x={xl:.1f}:y={cy}-ascent:{en}")
# The headline: the first 3 seconds, at the top.
parts.append(f"drawtext=fontfile={font}:text='5 GYM RULES':fontsize=50:fontcolor=white:borderw=5:bordercolor=black:x=(w-text_w)/2:y=130:enable='lt(t,3)'")
# A white flash on each cut.
parts.append("drawbox=x=0:y=0:w=iw:h=ih:color=white@1:t=fill:enable='lt(abs(t-3),0.05)+lt(abs(t-6),0.05)+lt(abs(t-9),0.05)'")
print(','.join(parts))
