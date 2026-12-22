#!/bin/sh
# One-time setup: system tools, the speech model and the Python environment for frame extraction.
# Safe to run again; it skips anything already present.
set -eu
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

say "1/4  System tools (yt-dlp, gallery-dl, ffmpeg, whisper.cpp)"
if [ "$(uname)" = "Darwin" ]; then
  have brew || { echo "Install Homebrew first: https://brew.sh"; exit 1; }
  for pkg in yt-dlp gallery-dl ffmpeg whisper-cpp; do brew list "$pkg" >/dev/null 2>&1 || brew install "$pkg"; done
else
  missing=""
  for bin in yt-dlp gallery-dl ffmpeg whisper-cli; do have "$bin" || missing="$missing $bin"; done
  if [ -n "$missing" ]; then
    echo "Missing:$missing"
    echo "  yt-dlp:      pipx install yt-dlp"
    echo "  gallery-dl:  pipx install gallery-dl"
    echo "  ffmpeg:      sudo apt install ffmpeg"
    echo "  whisper-cli: build https://github.com/ggml-org/whisper.cpp and put build/bin/whisper-cli on PATH"
    exit 1
  fi
fi

say "2/4  Claude Code CLI"
have claude || { echo "Install Claude Code and sign in: https://claude.com/claude-code"; exit 1; }

say "3/4  Speech model (Whisper large-v3-turbo, ~1.6 GB) and voice detection"
mkdir -p models
[ -f models/ggml-large-v3-turbo.bin ] || curl -L --fail -o models/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
[ -f models/ggml-silero-v5.1.2.bin ] || curl -L --fail -o models/ggml-silero-v5.1.2.bin \
  https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin

say "4/4  Python environment"
if have uv; then
  [ -x .venv/bin/python ] || uv venv -p 3.12 .venv
  uv pip install -p .venv/bin/python -r worker/requirements.txt
else
  [ -x .venv/bin/python ] || python3 -m venv .venv
  .venv/bin/pip install -q -r worker/requirements.txt
fi

[ -f .env ] || cp .env.example .env
say "Done. Start with:  npm start   then open http://127.0.0.1:4747"
