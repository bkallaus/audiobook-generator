# Audiobook Generator

A local, privacy-focused web application to generate audiobooks from EPUB or Text files using [Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice), running natively on the Apple Silicon GPU via [mlx-audio](https://github.com/Blaizzy/mlx-audio).

## Features

*   **Local Processing**: All audio generation happens on your machine. No data is sent to the cloud.
*   **GPU Accelerated**: The TTS model runs on the Apple Silicon GPU (Metal) through MLX. Concurrent chunks are batched on the GPU (~6x faster than real time on an M5 Pro).
*   **Format Support**:
    *   **Input**: EPUB (`.epub`) and Text (`.txt`) files, or direct text input.
    *   **Output**: M4B Audiobooks (`.m4b`) with chapters, or standard MP3 (`.mp3`) files.
*   **Voice Selection**: Qwen3-TTS preset speakers (`aiden`, `ryan`, `serena`, `vivian`, `ono_anna`, `sohee`, `uncle_fu`).
*   **Speed Control**: Adjust the playback speed (0.5x to 2.0x), applied pitch-preserving with ffmpeg.
*   **Real-time Progress**: View detailed progress as parallel workers generate audio chunks.
*   **Stop Generation**: Ability to cancel the process at any time.

## Prerequisites

*   macOS on Apple Silicon (M1 or later). 16 GB+ RAM recommended.
*   [Homebrew](https://brew.sh/), then: `brew install uv ffmpeg node`

## Quick Start

1.  **Start the TTS server** (first run creates a Python 3.12 env and downloads the ~2.9 GB model):

    ```bash
    ./tts-server/start.sh
    ```

    This serves an OpenAI-compatible API at `http://127.0.0.1:8000/v1`.

2.  **Start the web UI** in a second terminal:

    ```bash
    cd web-ui
    npm install
    npm run dev
    ```

3.  Open [http://localhost:3000](http://localhost:3000), upload an EPUB/TXT or paste text, pick a voice and speed, and click "Generate Audiobook".

## Configuration

| Variable | Where | Default |
|---|---|---|
| `TTS_MODEL` | `start.sh` and web UI | `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit` |
| `TTS_HOST` / `TTS_PORT` | `start.sh` | `127.0.0.1` / `8000` |
| `TTS_BASE_URL` | web UI | `http://localhost:8000/v1` |

Lighter/faster alternative: `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` (same voices). Set `TTS_MODEL` for both processes.

## Running the web UI in Docker (optional)

Docker on macOS cannot use the GPU, so only the web UI is containerised. Any Docker runtime works (e.g. [Colima](https://github.com/abiosoft/colima) or OrbStack).

```bash
TTS_HOST=0.0.0.0 ./tts-server/start.sh   # must listen beyond localhost for the container
docker compose up --build
```
