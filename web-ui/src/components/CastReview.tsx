import React, { useEffect, useState } from 'react';
import { Play, Square, Loader2, Wand2 } from 'lucide-react';
import { MIN_LINES_FOR_VOICE } from '@/lib/cast';
import type { CastMember } from '@/lib/cast';
import { PHONON_VOICES } from '@/lib/phonon';
import { sampleUrl, usePreview } from '@/lib/usePreview';
import { VOICES } from '@/lib/voices';
import type { CustomVoice } from '@/lib/customVoices';

interface CastReviewProps {
  cast: CastMember[];
  narrator: string;
  submitting: boolean;
  onApprove: (voices: Record<string, string>) => void;
  onCancel: () => void;
}

const NAME_MAX = 40;
const DESCRIPTION_MAX = 300;
const DESCRIPTION_MIN = 10;
const NARRATOR_ROW = 'cast:narrator';

const GROUPS = [
  { label: 'Women', gender: 'Female' },
  { label: 'Men', gender: 'Male' },
  { label: 'Characters', gender: 'Character' },
] as const;

interface PlayButtonProps {
  label: string;
  playing: boolean;
  loading: boolean;
  onClick: () => void;
}

function PlayButton({ label, playing, loading, onClick }: PlayButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={playing ? `Stop ${label}` : `Play ${label}`}
      className={`
        w-11 h-11 shrink-0 flex items-center justify-center rounded-full transition-all
        ${playing || loading ? 'bg-blue-600 text-white shadow-md' : 'bg-gray-100 text-gray-600 hover:bg-blue-100 hover:text-blue-600'}
      `}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : playing ? (
        <Square className="w-4 h-4 fill-current" />
      ) : (
        <Play className="w-4 h-4 fill-current" />
      )}
    </button>
  );
}

export function CastReview({ cast, narrator, submitting, onApprove, onCancel }: CastReviewProps) {
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(cast.map(member => [member.name, member.voice]))
  );
  const [custom, setCustom] = useState<CustomVoice[]>([]);
  const [creating, setCreating] = useState<string | null>(null);
  const [createError, setCreateError] = useState<{ name: string; message: string } | null>(null);
  const { playingId, loadingId, toggle, stop } = usePreview();

  useEffect(() => {
    let cancelled = false;
    fetch('/api/voices')
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load saved voices');
        return data.voices as CustomVoice[];
      })
      .then(loaded => {
        if (cancelled) return;
        setCustom(prev => [...loaded, ...prev.filter(voice => !loaded.some(item => item.id === voice.id))]);
      })
      .catch((err: unknown) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => stop, [stop]);

  const voiceName = (id: string) =>
    PHONON_VOICES.find(voice => voice.id === id)?.name
    ?? VOICES.find(voice => voice.id === id)?.name
    ?? custom.find(voice => voice.id === id)?.name
    ?? 'Saved voice';

  const major = cast.filter(member => member.lines >= MIN_LINES_FOR_VOICE);
  const minor = cast.filter(member => member.lines < MIN_LINES_FOR_VOICE);

  const createVoice = async (member: CastMember) => {
    setCreating(member.name);
    setCreateError(null);
    try {
      const response = await fetch('/api/voices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: member.name.trim().slice(0, NAME_MAX), description: member.description.trim().slice(0, DESCRIPTION_MAX) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create the voice');
      const created: CustomVoice = data;
      setCustom(prev => [...prev.filter(voice => voice.id !== created.id), created]);
      setChoices(prev => ({ ...prev, [member.name]: created.id }));
    } catch (err: unknown) {
      console.error(err);
      setCreateError({ name: member.name, message: err instanceof Error ? err.message : 'Could not create the voice' });
    } finally {
      setCreating(null);
    }
  };

  const renderMember = (member: CastMember) => {
    const row = `cast:${member.name}`;
    const voice = choices[member.name];
    const canCreate = creating === null && member.description.trim().length >= DESCRIPTION_MIN;
    return (
      <li key={member.name} className="flex flex-col gap-2 p-3 border border-gray-200 rounded-xl bg-white">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold text-gray-900 break-words min-w-0">{member.name}</span>
          <span className="text-xs text-gray-500 shrink-0">{member.lines} {member.lines === 1 ? 'line' : 'lines'}</span>
        </div>
        {member.description && <p className="text-sm text-gray-600">{member.description}</p>}
        <div className="flex items-center gap-2">
          <select
            aria-label={`Voice for ${member.name}`}
            value={voice}
            onChange={e => setChoices(prev => ({ ...prev, [member.name]: e.target.value }))}
            className="flex-1 min-w-0 min-h-[44px] px-3 border border-gray-200 rounded-xl bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none text-base sm:text-sm"
          >
            <optgroup label="Narrator">
              <option value={narrator}>{voiceName(narrator)} (narrator&apos;s voice)</option>
            </optgroup>
            {GROUPS.map(group => (
              <optgroup key={group.label} label={group.label}>
                {PHONON_VOICES.filter(item => item.gender === group.gender && item.id !== narrator).map(item => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </optgroup>
            ))}
            {custom.filter(item => item.id !== narrator).length > 0 && (
              <optgroup label="Your voices">
                {custom.filter(item => item.id !== narrator).map(item => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </optgroup>
            )}
          </select>
          <PlayButton
            label={`${member.name}'s voice`}
            playing={playingId === row}
            loading={loadingId === row}
            onClick={() => toggle(row, sampleUrl(voice))}
          />
        </div>
        <button
          type="button"
          onClick={() => createVoice(member)}
          disabled={!canCreate}
          className="min-h-[44px] px-3 text-sm font-semibold text-blue-600 border border-blue-200 rounded-xl flex items-center justify-center gap-2 hover:bg-blue-50 transition-colors disabled:text-gray-400 disabled:border-gray-200 disabled:hover:bg-transparent disabled:cursor-not-allowed"
        >
          {creating === member.name ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          Create a voice from this description
        </button>
        {creating === member.name && (
          <p role="status" className="text-sm text-gray-600">Creating the voice. This can take a minute.</p>
        )}
        {createError?.name === member.name && (
          <p role="alert" className="text-sm text-red-600">{createError.message}</p>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-lg font-bold text-gray-800">Review the cast</h3>
        <p className="text-sm text-gray-600 mt-1">
          Lines without &quot;he said&quot; or &quot;she said&quot; are sometimes given to the wrong character.
        </p>
      </div>

      <div className="flex items-center gap-2 p-3 border border-gray-200 rounded-xl bg-gray-50">
        <div className="flex-1 min-w-0">
          <span className="block text-xs font-semibold text-gray-500 uppercase tracking-wider">Narrator</span>
          <span className="block font-semibold text-gray-900 break-words">{voiceName(narrator)}</span>
        </div>
        <PlayButton
          label="the narrator"
          playing={playingId === NARRATOR_ROW}
          loading={loadingId === NARRATOR_ROW}
          onClick={() => toggle(NARRATOR_ROW, sampleUrl(narrator))}
        />
      </div>

      {cast.length === 0 && (
        <p className="text-sm text-gray-600">No one else speaks in this text, so the narrator reads everything.</p>
      )}

      {major.length > 0 && <ul className="flex flex-col gap-3">{major.map(renderMember)}</ul>}

      {minor.length > 0 && (
        <details className="border border-gray-200 rounded-xl">
          <summary className="min-h-[44px] px-4 py-3 text-sm font-semibold text-gray-700 cursor-pointer">
            {minor.length} minor {minor.length === 1 ? 'character' : 'characters'}, read by the narrator
          </summary>
          <ul className="flex flex-col gap-3 p-3 border-t border-gray-200">{minor.map(renderMember)}</ul>
        </details>
      )}

      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => onApprove(choices)}
          disabled={submitting || creating !== null}
          className="w-full min-h-[44px] py-4 rounded-xl font-bold text-white shadow-lg flex items-center justify-center gap-2 transition-all bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60"
        >
          {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5 fill-current" />}
          Generate with this cast
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Cancel this audiobook? The list of speakers will have to be worked out again.')) onCancel();
          }}
          disabled={submitting}
          className="w-full min-h-[44px] py-3 rounded-xl font-semibold text-gray-700 border border-gray-200 hover:bg-gray-50 transition-colors disabled:opacity-60"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
