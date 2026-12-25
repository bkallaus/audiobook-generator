#!/usr/bin/env bash
# Runs the Qwen3-TTS model natively on the Apple Silicon GPU (Metal) via mlx-audio,
# exposing an OpenAI-compatible /v1/audio/speech endpoint for the web UI.
set -euo pipefail
cd "$(dirname "$0")"

MODEL="${TTS_MODEL:-mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit}"
HOST="${TTS_HOST:-127.0.0.1}"
PORT="${TTS_PORT:-8000}"

if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
  echo "mlx-audio requires macOS on Apple Silicon." >&2
  exit 1
fi

command -v uv >/dev/null || { echo "Install uv first: brew install uv" >&2; exit 1; }

if [[ ! -x .venv/bin/mlx_audio.server ]]; then
  echo "Creating Python 3.12 environment..."
  uv venv --python 3.12 .venv
fi

if ! cmp -s requirements.txt .venv/requirements.installed; then
  echo "Installing requirements..."
  uv pip install --python .venv/bin/python -r requirements.txt
  cp requirements.txt .venv/requirements.installed
fi

# Download the model ahead of time (~2.9 GB, cached in ~/.cache/huggingface).
.venv/bin/hf download "$MODEL" >/dev/null

echo "Serving $MODEL on http://$HOST:$PORT/v1"
exec .venv/bin/mlx_audio.server --host "$HOST" --port "$PORT"
