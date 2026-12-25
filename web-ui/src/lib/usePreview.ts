import { useCallback, useEffect, useRef, useState } from 'react';

let stopActivePreview: (() => void) | null = null;

export const sampleUrl = (voice: string, style?: string) =>
  `/api/sample?voice=${encodeURIComponent(voice)}${style ? `&style=${encodeURIComponent(style)}` : ''}`;

export function usePreview() {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingId(null);
    setLoadingId(null);
  }, []);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (stopActivePreview === stop) stopActivePreview = null;
    };
  }, [stop]);

  const toggle = useCallback((id: string, url: string) => {
    if (playingId === id) {
      stop();
      return;
    }

    if (stopActivePreview && stopActivePreview !== stop) stopActivePreview();
    stop();
    stopActivePreview = stop;
    setLoadingId(id);

    try {
      const audio = new Audio(url);
      audioRef.current = audio;

      audio.onended = () => {
        if (audioRef.current === audio) {
          setPlayingId(null);
          setLoadingId(null);
        }
      };

      audio.oncanplaythrough = () => {
        if (audioRef.current === audio) {
          setLoadingId(null);
          setPlayingId(id);
          audio.play().catch(err => {
            console.error("Playback failed", err);
            if (audioRef.current === audio) {
              setPlayingId(null);
            }
          });
        }
      };

      audio.onerror = (e) => {
        console.error("Audio error", e);
        if (audioRef.current === audio) {
          setLoadingId(null);
          setPlayingId(null);
        }
      };
    } catch (err) {
      console.error(err);
      setLoadingId(null);
    }
  }, [playingId, stop]);

  return { playingId, loadingId, toggle, stop };
}
