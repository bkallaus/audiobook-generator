# Audiobook Generator

A local, privacy-focused web application to generate audiobooks from EPUB or Text files using [Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice), running natively on the Apple Silicon GPU via [mlx-audio](https://github.com/Blaizzy/mlx-audio).

## Features

*   **Local Processing**: All audio generation happens on your machine. No data is sent to the cloud.
*   **GPU Accelerated**: The TTS model runs on the Apple Silicon GPU (Metal) through MLX. Concurrent chunks are batched on the GPU (~6x faster than real time on an M5 Pro).
*   **Format Support**:
    *   **Input**: EPUB (`.epub`) and Text (`.txt`) files, or direct text input.
    *   **Output**: M4B Audiobooks (`.m4b`) with chapters, or standard MP3 (`.mp3`) files.
*   **Book Metadata**: EPUB uploads carry their title, author and cover (JPEG or PNG) into the audiobook tags. Without them, the file name is the title. A bad cover is skipped and never fails a job.
*   **Voice Selection**: Qwen3-TTS preset speakers (`aiden`, `ryan`, `serena`, `vivian`, `ono_anna`, `sohee`, `uncle_fu`).
*   **Narration Styles**: Neutral, Storyteller, Dramatic, Calm or Clear. Voice previews play in the chosen style. The lighter 0.6B model may ignore styles.
*   **Chapter Selection**: After you choose an EPUB, tick the chapters to narrate. Front and back matter such as the copyright page and contents start unticked; anything not clearly front or back matter stays ticked.
*   **Custom Narrators** (optional, off by default): turn on the "Custom narrator" switch to pick from more ready-made Phonon voices, or describe your own voice and let Breeze TTS 2 design it once and reuse it for the whole book.
*   **Full Cast** (optional, off by default): turn on the "Full cast" switch to give each character their own voice. The local `gemma4:12b` model finds who is speaking, you approve the cast and its voices, and only then is audio generated. Run `ollama pull gemma4:12b` and `ollama pull phonon` once. Lines without "he said" or "she said" are sometimes given to the wrong character.
*   **Speed Control**: Adjust the playback speed (0.5x to 2.0x), applied pitch-preserving with ffmpeg.
*   **Background Jobs**: Generation runs on the server and is saved to disk. Closing or reloading the tab does not stop it; the page reconnects to the running job and shows its progress.
*   **Resume**: If a chunk fails or the server is restarted, press Resume. Finished chunks are kept and only the missing ones are generated.
*   **Stop Generation**: Cancels the job and deletes its working files. Finished audiobooks are never deleted.

## Custom Narrators

The "Custom narrator" switch is off by default. With it off, nothing below is needed.

*   **Ready-made (fast)**: Phonon voices served by [Ollama](https://ollama.com/). Run `ollama pull phonon` once.
*   **Describe your own (best quality, slow)**: [Breeze TTS 2](https://huggingface.co/mlx-community/Breeze-TTS-2-mlx-8bit) designs a voice from your description, saves a reference clip, and clones it for every chunk so the voice does not drift. A 10-hour book takes about 7 to 9 hours. Breeze is licensed for personal use only, and the first use downloads about 4.6 GB.
*   Described voices pass the path of the reference clip to the TTS server, so the web UI must run on the same machine as the TTS server. They do not work with the web UI inside Docker; run it outside Docker with `npm run dev` or `npm start`.

Environment variables for the web UI:

| Variable | Default | Purpose |
|---|---|---|
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama server used for Phonon voices and speaker detection |
| `CAST_MODEL` | `gemma4:12b` | Ollama model used to detect speakers |
| `BREEZE_MODEL` | `mlx-community/Breeze-TTS-2-mlx-8bit` | Breeze model used on the TTS server |

## Full Cast

The "Full cast" switch is off by default and works with either narrator setting. With it off, nothing below is needed.

*   The model set by `CAST_MODEL` (`gemma4:12b`) reads the book through Ollama and decides who speaks each quotation. This can take a while for a long book. Progress is saved, so a restart picks up where it stopped.
*   You then review the cast: each character gets a suggested Phonon voice that you can change, play, or replace with a voice created from the character's description. Characters with fewer than 4 lines are read by the narrator.
*   No audio is generated until you press "Generate with this cast". A voice never changes within a book, including after a restart.
*   Each part of a full-cast book is level-matched and followed by 0.3 seconds of silence so replies do not run into each other.
*   Untagged lines (without "he said" or "she said") are sometimes given to the wrong character.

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
| `DATA_DIR` | web UI | `web-ui/data` (finished audiobooks in `downloads/`, the current job in `jobs/`) |

Lighter/faster alternative: `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` (same voices). Set `TTS_MODEL` for both processes.

## Running the web UI in Docker (optional)

Docker on macOS cannot use the GPU, so only the web UI is containerised. Any Docker runtime works (e.g. [Colima](https://github.com/abiosoft/colima) or OrbStack).

```bash
TTS_HOST=0.0.0.0 ./tts-server/start.sh   # must listen beyond localhost for the container
docker compose up --build
```
