import axios from 'axios';

// OpenAI-compatible speech endpoint served by mlx-audio (see tts-server/).
const TTS_BASE_URL = process.env.TTS_BASE_URL || 'http://localhost:8000/v1';
const TTS_MODEL = process.env.TTS_MODEL || 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit';

// Qwen3-TTS emits 12 audio tokens per second and mlx-audio defaults to 2048
// (~170s). Raise the ceiling so a long chunk is never silently truncated.
const MAX_AUDIO_TOKENS = 4096;

export class TtsClient {
    constructor(
        private baseUrl: string = TTS_BASE_URL,
        private model: string = TTS_MODEL,
    ) {}

    /**
     * Generates speech at natural speed. Qwen3-TTS has no native speed control
     * (and non-1.0 speeds disable server-side batching), so playback speed is
     * applied afterwards with ffmpeg in AudioProcessor.
     */
    async generateAudio(text: string, voice: string, signal?: AbortSignal): Promise<Buffer> {
        try {
            const response = await axios.post(
                `${this.baseUrl}/audio/speech`,
                {
                    model: this.model,
                    input: text,
                    voice,
                    lang_code: 'english',
                    response_format: 'mp3',
                    max_tokens: MAX_AUDIO_TOKENS,
                },
                {
                    responseType: 'arraybuffer',
                    signal,
                }
            );

            return Buffer.from(response.data);
        } catch (error) {
            console.error('Error generating audio from TTS server:', error);
            throw error;
        }
    }
}
