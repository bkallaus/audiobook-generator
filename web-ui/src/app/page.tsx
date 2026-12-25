'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useDropzone } from 'react-dropzone';
import { Upload, Play, Loader2, FileAudio, FileText, CheckCircle, Clock, Minus, Plus, RotateCw } from 'lucide-react';
import { VoicePicker } from '@/components/VoicePicker';
import { StylePicker } from '@/components/StylePicker';
import { NarratorPicker } from '@/components/NarratorPicker';
import { CastReview } from '@/components/CastReview';
import { Toggle } from '@/components/Toggle';
import { ChapterPicker } from '@/components/ChapterPicker';
import type { ChapterSummary } from '@/lib/chapterSelection';
import { DEFAULT_STYLE } from '@/lib/styles';
import { DEFAULT_VOICE } from '@/lib/voices';
import { estimateRemaining } from '@/lib/eta';
import { loadSetting, saveSetting } from '@/lib/settings';
import type { JobView } from '@/lib/jobs';

const NARRATOR_ENABLED_KEY = 'narrator:enabled';
const NARRATOR_VOICE_KEY = 'narrator:voice';
const FULL_CAST_KEY = 'cast:enabled';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isNarrator = (value: unknown): value is string | null => value === null || typeof value === 'string';

const notify = (title: string, body: string) => {
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    new Notification(title, { body });
  }
};

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [voice, setVoice] = useState(DEFAULT_VOICE);
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const [customNarrator, setCustomNarrator] = useState(false);
  const [narratorOpened, setNarratorOpened] = useState(false);
  const [narrator, setNarrator] = useState<string | null>(null);
  const [fullCast, setFullCast] = useState(false);
  const [speed, setSpeed] = useState(1.0);
  const [job, setJob] = useState<JobView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusLog, setStatusLog] = useState<{time: Date, msg: string}[]>([]);
  const jobRef = useRef<JobView | null>(null);
  const fileRef = useRef<File | null>(null);
  const [chapters, setChapters] = useState<ChapterSummary[] | null>(null);
  const [readingChapters, setReadingChapters] = useState(false);
  const [chaptersError, setChaptersError] = useState<string | null>(null);

  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');
  const [textInput, setTextInput] = useState('');
  const [format, setFormat] = useState<'m4b' | 'mp3'>('m4b');

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const enabled = loadSetting(NARRATOR_ENABLED_KEY, false, isBoolean);
      setCustomNarrator(enabled);
      setNarratorOpened(enabled);
      setNarrator(loadSetting(NARRATOR_VOICE_KEY, null, isNarrator));
      setFullCast(loadSetting(FULL_CAST_KEY, false, isBoolean));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleNarratorSwitch = (enabled: boolean) => {
    setCustomNarrator(enabled);
    if (enabled) setNarratorOpened(true);
    saveSetting(NARRATOR_ENABLED_KEY, enabled);
  };

  const handleFullCastSwitch = (enabled: boolean) => {
    setFullCast(enabled);
    saveSetting(FULL_CAST_KEY, enabled);
  };

  const handleNarratorSelect = useCallback((id: string | null) => {
    setNarrator(id);
    saveSetting(NARRATOR_VOICE_KEY, id);
  }, []);

  const loading = submitting || job?.status === 'running';
  const reviewing = job?.status === 'review' && !!job.cast && !!job.narrator;
  const jobError = job?.status === 'failed'
    ? job.error ?? 'Generation failed.'
    : job?.status === 'interrupted'
      ? 'Generation was interrupted.'
      : null;
  const shownError = error ?? jobError;
  const progress = job && job.totalChunks > 0 ? Math.round((job.completedChunks / job.totalChunks) * 100) : 0;
  const estimatedTimeRemaining = job && job.status === 'running'
    ? estimateRemaining(
        job.processedCharacters - job.resumedCharacters,
        job.totalCharacters - job.resumedCharacters,
        job.elapsedSeconds
      )
    : null;

  const applyJob = useCallback((next: JobView | null, polled: boolean) => {
    const prev = jobRef.current;
    jobRef.current = next;
    setJob(next);
    if (!next) return;

    const sameJob = prev?.id === next.id;
    if (!sameJob) {
      setStatusLog([{ time: new Date(), msg: next.message }]);
    } else if (prev.message !== next.message) {
      setStatusLog(log => [...log, { time: new Date(), msg: next.message }]);
    }

    if (polled && sameJob && prev.status === 'running') {
      if (next.status === 'done') {
        notify('Audiobook Generation Complete', 'Your audiobook is ready for download.');
      } else if (next.status === 'failed') {
        notify('Audiobook Generation Failed', next.error || 'An error occurred during generation.');
      } else if (next.status === 'review') {
        notify('Cast ready', 'Review the voices before the audio is generated.');
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/jobs')
      .then(res => res.json())
      .then(data => {
        if (!cancelled && data.job && !jobRef.current) applyJob(data.job, false);
      })
      .catch(err => console.error('Could not load job', err));
    return () => {
      cancelled = true;
    };
  }, [applyJob]);

  const jobId = job?.id;
  useEffect(() => {
    if (!loading || !jobId) return;
    let cancelled = false;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`);
        if (cancelled || jobRef.current?.id !== jobId) return;
        if (res.status === 404) {
          applyJob(null, true);
        } else if (res.ok) {
          const next: JobView = await res.json();
          if (!cancelled && jobRef.current?.id === jobId) applyJob(next, true);
        }
      } catch (err) {
        console.error('Could not refresh job', err);
      }
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [loading, jobId, applyJob]);

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    if (acceptedFiles.length === 0) return;
    const dropped = acceptedFiles[0];
    fileRef.current = dropped;
    setFile(dropped);
    setError(null);
    setChapters(null);
    setChaptersError(null);
    if (!dropped.name.endsWith('.epub')) {
      setReadingChapters(false);
      return;
    }

    setReadingChapters(true);
    try {
      const body = new FormData();
      body.append('file', dropped);
      const response = await fetch('/api/chapters', { method: 'POST', body });
      const data = await response.json();
      if (fileRef.current !== dropped) return;
      if (!response.ok) throw new Error(data.error || 'Could not read chapters');
      setChapters(data.chapters);
    } catch (err: unknown) {
      if (fileRef.current !== dropped) return;
      console.error(err);
      setChaptersError(err instanceof Error ? err.message : 'Could not read chapters');
    } finally {
      if (fileRef.current === dropped) setReadingChapters(false);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'application/epub+zip': ['.epub'],
      'text/plain': ['.txt']
    },
    maxFiles: 1
  });

  const selectedCount = chapters ? chapters.filter(chapter => chapter.selected).length : 0;
  const startBlocked = inputMode === 'file'
    ? !file || readingChapters || chaptersError !== null || (chapters !== null && selectedCount === 0)
    : !textInput.trim();
  const narratorBlocked = customNarrator && !narrator;

  const handleGenerate = async () => {
    if (startBlocked || narratorBlocked) return;
    if (inputMode === 'file' && !file) return;
    if (inputMode === 'text' && !textInput.trim()) return;

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }

    setSubmitting(true);
    setError(null);

    const formData = new FormData();
    if (inputMode === 'file' && file) {
      formData.append('file', file);
      if (chapters) {
        formData.append('chapters', JSON.stringify(chapters.filter(chapter => chapter.selected).map(chapter => chapter.index)));
      }
    } else {
      formData.append('text', textInput);
    }
    formData.append('voice', customNarrator && narrator ? narrator : voice);
    formData.append('style', customNarrator ? DEFAULT_STYLE : style);
    formData.append('speed', speed.toString());
    formData.append('format', format);
    if (fullCast) formData.append('fullCast', 'true');

    try {
      const response = await fetch('/api/jobs', { method: 'POST', body: formData });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not start generation');
      applyJob(data, false);
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResume = async () => {
    if (!job) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/jobs/${job.id}/resume`, { method: 'POST' });
      const data = await response.json();
      if (response.status === 404) applyJob(null, false);
      if (!response.ok) throw new Error(data.error || 'Could not resume generation');
      applyJob(data, false);
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveCast = async (voices: Record<string, string>) => {
    if (!job) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/jobs/${job.id}/cast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voices }),
      });
      const data = await response.json();
      if (response.status === 404) applyJob(null, false);
      if (!response.ok) throw new Error(data.error || 'Could not start generation');
      applyJob(data, false);
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStop = async () => {
    if (!job) return;
    try {
      const response = await fetch(`/api/jobs/${job.id}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) throw new Error('Could not stop generation');
      applyJob(null, false);
      setStatusLog(prev => [...prev, { time: new Date(), msg: 'Generation stopped by user.' }]);
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'An error occurred');
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans p-4 sm:p-8">
      <div className="max-w-5xl mx-auto">
        <header className="mb-10 text-center">
          <h1 className="text-4xl font-extrabold text-gray-900 tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-indigo-600">
            Audiobook Generator
          </h1>
          <p className="text-gray-500 mt-3 text-lg">
            Local, GPU-accelerated Qwen3-TTS. Convert EPUBs or Text to Audiobooks with parallel processing.
          </p>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {/* Input Section */}
          <div className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden transform transition-all hover:shadow-xl">
            <div className="p-6 bg-gray-50 border-b border-gray-100">
              <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-500" /> Configuration
              </h2>
            </div>

            {job && reviewing && job.cast && job.narrator && (
              <div className="p-4 sm:p-8">
                <CastReview
                  key={job.id}
                  cast={job.cast}
                  narrator={job.narrator}
                  submitting={submitting}
                  onApprove={handleApproveCast}
                  onCancel={handleStop}
                />
                {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
              </div>
            )}

            <div hidden={reviewing} className="p-4 sm:p-8 space-y-6">
              {/* Input Mode Switch */}
              <div className="flex p-1 bg-gray-100 rounded-lg mb-6">
                <button
                  onClick={() => setInputMode('file')}
                  className={`flex-1 py-2 text-sm font-semibold rounded-md transition-all ${inputMode === 'file' ? 'bg-white shadow text-blue-600' : 'text-gray-500 hover:text-gray-700'
                    }`}
                >
                  File Upload
                </button>
                <button
                  onClick={() => setInputMode('text')}
                  className={`flex-1 py-2 text-sm font-semibold rounded-md transition-all ${inputMode === 'text' ? 'bg-white shadow text-blue-600' : 'text-gray-500 hover:text-gray-700'
                    }`}
                >
                  Text Input
                </button>
              </div>

              {/* Upload / Text Area */}
              {inputMode === 'file' ? (
                <div
                  {...getRootProps()}
                  className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all duration-200
                    ${isDragActive ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-blue-300 hover:bg-gray-50'}
                    ${file ? 'bg-green-50 border-green-400' : ''}
                  `}
                >
                  <input {...getInputProps()} />
                  <div className="flex flex-col items-center justify-center gap-3">
                    <div className={`p-4 rounded-full ${file ? 'bg-green-100' : 'bg-blue-50'}`}>
                      <Upload className={`w-8 h-8 ${file ? 'text-green-600' : 'text-blue-500'}`} />
                    </div>
                    {file ? (
                      <div>
                        <p className="font-semibold text-green-800">{file.name}</p>
                        <p className="text-sm text-green-600">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-gray-700 font-medium">Click to upload or drag and drop</p>
                        <p className="text-xs text-gray-400">EPUB or TXT files supported</p>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="relative">
                  <textarea
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Paste your text here..."
                    className="w-full h-48 p-4 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none resize-none text-sm leading-relaxed"
                  />
                  <div className="absolute bottom-2 right-2 flex gap-2">
                    {textInput.trim().length > 0 && (
                      <span className="text-xs font-medium text-gray-500 bg-white/80 backdrop-blur px-2 py-1 rounded">
                        ~{(() => {
                          const words = textInput.trim().split(/\s+/).filter(w => w.length > 0).length;
                          const secs = (words / 150 * 60) / speed;
                          if (secs < 1) return '< 1s';
                          const m = Math.floor(secs / 60);
                          const s = Math.floor(secs % 60);
                          return m > 0 ? `${m}m ${s}s` : `${s}s`;
                        })()}
                      </span>
                    )}
                    {textInput.length > 0 && (
                      <button
                        onClick={() => setTextInput('')}
                        className="text-xs font-medium text-gray-500 hover:text-red-500 bg-white/80 backdrop-blur px-2 py-1 rounded transition-colors shadow-sm border border-gray-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              {inputMode === 'file' && readingChapters && (
                <p className="text-sm text-gray-500 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Reading chapters...
                </p>
              )}
              {inputMode === 'file' && chaptersError && (
                <p className="text-sm text-red-600">{chaptersError}</p>
              )}
              {inputMode === 'file' && chapters && chapters.length >= 2 && (
                <ChapterPicker chapters={chapters} speed={speed} onChange={setChapters} />
              )}

              <Toggle
                label="Custom narrator"
                description="Choose from more voices, or describe your own."
                checked={customNarrator}
                onChange={handleNarratorSwitch}
              />

              <Toggle
                label="Full cast"
                description="Give each character their own voice. You approve the cast first."
                checked={fullCast}
                onChange={handleFullCastSwitch}
              />

              {/* Options Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2 gap-4">
                <div className={customNarrator ? 'space-y-1 sm:col-span-2 md:col-span-1 xl:col-span-2' : 'space-y-1'}>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    {customNarrator ? 'Narrator' : 'Voice Model'}
                  </label>
                  <div className="mt-2">
                    {!customNarrator && (
                      <VoicePicker selectedVoice={voice} onVoiceSelect={setVoice} style={style} />
                    )}
                    {narratorOpened && (
                      <div hidden={!customNarrator}>
                        <NarratorPicker selected={narrator} onSelect={handleNarratorSelect} active={customNarrator} />
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                                    <div className="flex justify-between items-center">
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Speed</label>
                    <div className="flex items-center gap-2 bg-gray-100 rounded-md p-0.5">
                      <button
                        onClick={() => setSpeed(s => Math.max(0.5, Number((s - 0.1).toFixed(1))))}
                        className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-white hover:shadow-sm rounded transition-all"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-bold text-gray-700 w-8 text-center">{speed.toFixed(1)}x</span>
                      <button
                        onClick={() => setSpeed(s => Math.min(2.0, Number((s + 0.1).toFixed(1))))}
                        className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-white hover:shadow-sm rounded transition-all"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.1"
                    value={speed}
                    onChange={(e) => setSpeed(parseFloat(e.target.value))}
                    className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600 mt-3"
                  />
                  {!customNarrator && (
                    <div className="space-y-2 pt-4">
                      <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Narration Style</label>
                      <StylePicker selectedStyle={style} onStyleSelect={setStyle} />
                    </div>
                  )}
                </div>
              </div>

              {/* Format Selection */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Output Format</label>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 cursor-pointer p-3 border border-gray-200 rounded-lg w-full hover:bg-gray-50 transition-colors">
                    <input
                      type="radio"
                      name="format"
                      value="m4b"
                      checked={format === 'm4b'}
                      onChange={(e) => setFormat(e.target.value as 'm4b' | 'mp3')}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="font-medium text-gray-700">M4B (Audiobook)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer p-3 border border-gray-200 rounded-lg w-full hover:bg-gray-50 transition-colors">
                    <input
                      type="radio"
                      name="format"
                      value="mp3"
                      checked={format === 'mp3'}
                      onChange={(e) => setFormat(e.target.value as 'm4b' | 'mp3')}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="font-medium text-gray-700">MP3 (Flat)</span>
                  </label>
                </div>
              </div>

              {/* Action Button */}
              {!loading ? (
                <div className="space-y-3">
                  {(job?.status === 'failed' || job?.status === 'interrupted') && (
                    <button
                      onClick={handleResume}
                      className="w-full py-4 rounded-xl font-bold text-white shadow-lg flex items-center justify-center gap-2 transition-all transform hover:-translate-y-0.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 hover:shadow-blue-200"
                    >
                      <RotateCw className="w-5 h-5" /> Resume
                    </button>
                  )}
                  <button
                    onClick={handleGenerate}
                    disabled={startBlocked || narratorBlocked}
                    className={`w-full py-4 rounded-xl font-bold text-white shadow-lg flex items-center justify-center gap-2 transition-all transform hover:-translate-y-0.5
                      ${startBlocked || narratorBlocked
                        ? 'bg-gray-300 cursor-not-allowed shadow-none'
                        : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 hover:shadow-blue-200'}
                    `}
                  >
                    <Play className="w-5 h-5 fill-current" /> Start Generation
                  </button>
                </div>
              ) : (
                <button
                  onClick={handleStop}
                  disabled={!job}
                  className="w-full py-4 rounded-xl font-bold text-white bg-red-500 hover:bg-red-600 shadow-lg flex items-center justify-center gap-2 transition-all hover:-translate-y-0.5 disabled:opacity-60"
                >
                  <Loader2 className="w-5 h-5 animate-spin" /> Stop Generation
                </button>
              )}
            </div>
          </div>

          {/* Output Section */}
          <div className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden flex flex-col h-full">
            <div className="p-6 bg-gray-50 border-b border-gray-100">
              <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                <FileAudio className="w-5 h-5 text-indigo-500" /> Output Console
              </h2>
            </div>

            <div className="p-4 sm:p-8 flex-1 flex flex-col">
              {/* Progress Card */}
              <div className="bg-gray-900 rounded-xl p-6 mb-6 shadow-inner flex-1 flex flex-col justify-between min-h-[300px]">
                <div className="space-y-4">
                  <div className="flex justify-between items-center border-b border-gray-800 pb-2">
                    <span className="text-gray-400 text-xs font-mono uppercase">Status Log</span>
                    <div className="flex gap-4">
                      {loading && (
                        <span className="text-blue-400 text-xs font-mono flex items-center gap-1">
                          <Clock className="w-3 h-3" /> Elapsed: {Math.floor((job?.elapsedSeconds ?? 0) / 60)}:{((job?.elapsedSeconds ?? 0) % 60).toString().padStart(2, '0')}
                        </span>
                      )}
                      {estimatedTimeRemaining && (
                        <span className="text-green-400 text-xs font-mono flex items-center gap-1">
                          <Clock className="w-3 h-3" /> ETA: {estimatedTimeRemaining}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="font-mono text-sm space-y-2 flex flex-col justify-end overflow-hidden min-h-[80px]">
                    {statusLog.length > 0 ? (
                      <>
                        {statusLog.slice(-6).map((log, i, arr) => (
                          <p key={i} className={i === arr.length - 1 && !shownError && loading ? 'text-blue-300 typing-effect' : 'text-gray-500'}>
                            <span className="text-gray-600 text-xs mr-2">[{log.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}]</span>
                            {log.msg}
                          </p>
                        ))}
                        {shownError && (
                          <p className="text-red-400 mt-2">Error: {shownError}</p>
                        )}
                      </>
                    ) : (
                      <p className="text-gray-600 italic">Waiting for job...</p>
                    )}
                  </div>
                </div>

                {loading && (
                  <div className="mt-8 space-y-2">
                    <div className="flex justify-between text-xs text-gray-400">
                      <span>Progress</span>
                      <span>{progress}%</span>
                    </div>
                    <div className="w-full bg-gray-800 rounded-full h-2">
                      <div
                        className="bg-blue-500 h-2 rounded-full transition-all duration-300"
                        style={{ width: `${progress}%` }}
                      ></div>
                    </div>
                  </div>
                )}
              </div>

              {/* Download Card */}
              {job?.status === 'done' && job.downloadUrl && (
                <div className="bg-green-50 border border-green-200 rounded-xl p-6 flex flex-col gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center">
                        <CheckCircle className="w-6 h-6 text-green-600" />
                      </div>
                      <div>
                        <h3 className="font-bold text-green-800">Ready for Download</h3>
                        <p className="text-xs text-green-600">Audiobook successfully generated</p>
                      </div>
                    </div>

                    <a
                      href={job.downloadUrl}
                      download
                      className="bg-green-600 hover:bg-green-700 text-white px-6 py-2 rounded-lg font-medium transition-colors shadow-sm"
                    >
                      Download
                    </a>
                  </div>

                  <audio controls src={job.downloadUrl} className="w-full mt-2" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
