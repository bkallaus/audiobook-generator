import axios, { isAxiosError } from 'axios';

// OpenAI-compatible speech endpoint served by mlx-audio (see tts-server/).
const TTS_BASE_URL = process.env.TTS_BASE_URL || 'http://localhost:8000/v1';
const TTS_MODEL = process.env.TTS_MODEL || 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit';

// Qwen3-TTS emits 12 audio tokens per second and mlx-audio defaults to 2048
// (~170s). Raise the ceiling so a long chunk is never silently truncated.
const MAX_AUDIO_TOKENS = 4096;

const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
const RETRY_DELAYS_MS = [1000, 4000];

const isRetryable = (error: unknown) => {
    if (!isAxiosError(error)) return false;
    if (error.code === 'ERR_CANCELED') return false;
    const status = error.response?.status;
    if (status === undefined) return true;
    return status === 429 || status >= 500;
};

const describeFailure = (error: unknown, baseUrl: string) => {
    if (isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
            return new Error(`Could not reach the TTS server at ${baseUrl}. Is it running?`);
        }
        return new Error(`TTS server error: ${error.response?.status ?? error.message}`);
    }
    return error instanceof Error ? error : new Error(`TTS server error: ${String(error)}`);
};

const wait = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });

export class TtsClient {
    constructor(
        private baseUrl: string = TTS_BASE_URL,
        private model: string = TTS_MODEL,
        private retryDelays: number[] = RETRY_DELAYS_MS,
    ) {}

    /**
     * Generates speech at natural speed. Qwen3-TTS has no native speed control
     * (and non-1.0 speeds disable server-side batching), so playback speed is
     * applied afterwards with ffmpeg in AudioProcessor.
     */
    async generateAudio(text: string, voice: string, signal?: AbortSignal, instruct?: string): Promise<Buffer> {
        for (let attempt = 0; ; attempt++) {
            try {
                return await this.request(text, voice, signal, instruct);
            } catch (error) {
                if (signal?.aborted || !isRetryable(error) || attempt >= this.retryDelays.length) {
                    console.error('Error generating audio from TTS server:', error);
                    throw describeFailure(error, this.baseUrl);
                }
                await wait(this.retryDelays[attempt], signal);
            }
        }
    }

    private async request(text: string, voice: string, signal?: AbortSignal, instruct?: string): Promise<Buffer> {
        const response = await axios.post(
            `${this.baseUrl}/audio/speech`,
            {
                model: this.model,
                input: text,
                voice,
                lang_code: 'english',
                response_format: 'mp3',
                max_tokens: MAX_AUDIO_TOKENS,
                ...(instruct ? { instruct } : {}),
            },
            {
                responseType: 'arraybuffer',
                signal,
                timeout: REQUEST_TIMEOUT_MS,
            }
        );

        return Buffer.from(response.data);
    }
}
