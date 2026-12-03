#!/usr/bin/env bash
# docs/demo.mp4 (1280x720 쇼케이스 영상) 에서 README 용 docs/demo.gif 를 만든다.
# 전체 화면 구성을 그대로 유지해 900x506, UI 텍스트 가독성과 용량 균형을 위해 dither=none 으로 인코딩한다.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=${1:-docs/demo.mp4}
OUT=${2:-docs/demo.gif}
W=${W:-900}
FPS=${FPS:-10}
COLORS=${COLORS:-96}

ffmpeg -v error -y -i "$SRC" -filter_complex "
  fps=$FPS,scale=$W:-1:flags=lanczos,split[a][b];
  [a]palettegen=max_colors=$COLORS:stats_mode=diff[p];
  [b][p]paletteuse=dither=none:diff_mode=rectangle
" "$OUT"
ls -lh "$OUT"
