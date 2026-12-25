import React, { useEffect, useState } from 'react';
import { Play, Square, Loader2, Check, Trash2 } from 'lucide-react';
import { PHONON_VOICES } from '@/lib/phonon';
import { sampleUrl, usePreview } from '@/lib/usePreview';
import { voiceEngine } from '@/lib/voiceSpec';
import type { CustomVoice } from '@/lib/customVoices';

interface NarratorPickerProps {
  selected: string | null;
  onSelect: (voiceId: string | null) => void;
  active?: boolean;
}

type Tab = 'ready' | 'describe';
type Filter = 'All' | 'Women' | 'Men' | 'Characters';

const FILTERS: Filter[] = ['All', 'Women', 'Men', 'Characters'];
const FILTER_GENDER = { Women: 'Female', Men: 'Male', Characters: 'Character' } as const;
const NAME_MAX = 40;
const DESCRIPTION_MAX = 300;
const DESCRIPTION_MIN = 10;
const HOURS_PER_TEN = '7 to 9';
const EXAMPLES = [
  'A warm, unhurried older woman with a soft British accent, like a bedtime storyteller.',
  'A deep, steady male voice with a calm American accent, clear and authoritative.',
  'A bright, friendly young woman who sounds curious and encouraging.',
];

const segmentClass = (on: boolean) => `
  flex-1 min-h-[44px] px-2 py-1.5 text-xs font-semibold rounded-md transition-all
  ${on ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}
`;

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

const rowClass = (on: boolean) => `
  flex items-center gap-2 rounded-xl border transition-all
  ${on ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500 shadow-sm' : 'bg-white border-gray-200 hover:border-blue-300 hover:bg-gray-50'}
`;

export function NarratorPicker({ selected, onSelect, active = true }: NarratorPickerProps) {
  const [tab, setTab] = useState<Tab>('ready');
  const [filter, setFilter] = useState<Filter>('All');
  const [voices, setVoices] = useState<CustomVoice[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { playingId, loadingId, toggle, stop } = usePreview();

  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  const [reloadKey, setReloadKey] = useState(0);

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
        setVoices(prev => {
          const extra = (prev ?? []).filter(voice => !loaded.some(item => item.id === voice.id));
          return [...loaded, ...extra];
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error(err);
        setListError(err instanceof Error ? err.message : 'Could not load saved voices');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const retryLoad = () => {
    setListError(null);
    setReloadKey(key => key + 1);
  };

  useEffect(() => {
    if (!selected || voices === null) return;
    const engine = voiceEngine(selected);
    const exists = engine === 'phonon'
      ? PHONON_VOICES.some(voice => voice.id === selected)
      : engine === 'breeze' && voices.some(voice => voice.id === selected);
    if (!exists) onSelect(null);
  }, [selected, voices, onSelect]);

  const preview = (id: string) => toggle(id, sampleUrl(id));

  const filtered = PHONON_VOICES.filter(
    voice => filter === 'All' || voice.gender === FILTER_GENDER[filter]
  );

  const fillExample = (example: string) => {
    const current = description.trim();
    if (current && !EXAMPLES.includes(current) && !window.confirm('Replace what you typed with this example?')) return;
    setDescription(example);
  };

  const removeVoice = async (voice: CustomVoice) => {
    if (!window.confirm(`Delete the voice "${voice.name}"? This cannot be undone.`)) return;
    try {
      const response = await fetch(`/api/voices/${encodeURIComponent(voice.id)}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) throw new Error('Could not delete the voice');
      if (playingId === voice.id || loadingId === voice.id) stop();
      setVoices(prev => (prev ?? []).filter(item => item.id !== voice.id));
      if (selected === voice.id) onSelect(null);
      setListError(null);
    } catch (err: unknown) {
      console.error(err);
      setListError(err instanceof Error ? err.message : 'Could not delete the voice');
    }
  };

  const descriptionLength = description.trim().length;
  const canCreate = !creating && name.trim().length > 0 && descriptionLength >= DESCRIPTION_MIN;

  const createVoice = async () => {
    if (!canCreate) return;
    setCreating(true);
    setFormError(null);
    try {
      const response = await fetch('/api/voices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create the voice');
      const created: CustomVoice = data;
      setVoices(prev => [...(prev ?? []).filter(item => item.id !== created.id), created]);
      onSelect(created.id);
      setName('');
      setDescription('');
      toggle(created.id, sampleUrl(created.id));
    } catch (err: unknown) {
      console.error(err);
      setFormError(err instanceof Error ? err.message : 'Could not create the voice');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" className="flex bg-gray-100 p-1 rounded-lg gap-1">
        <button
          type="button"
          role="tab"
          id="narrator-tab-ready"
          aria-selected={tab === 'ready'}
          aria-controls="narrator-panel-ready"
          onClick={() => setTab('ready')}
          className={segmentClass(tab === 'ready')}
        >
          Ready-made (fast)
        </button>
        <button
          type="button"
          role="tab"
          id="narrator-tab-describe"
          aria-selected={tab === 'describe'}
          aria-controls="narrator-panel-describe"
          onClick={() => setTab('describe')}
          className={segmentClass(tab === 'describe')}
        >
          Describe your own (best quality, slow)
        </button>
      </div>

      <div
        role="tabpanel"
        id="narrator-panel-ready"
        aria-labelledby="narrator-tab-ready"
        hidden={tab !== 'ready'}
        className="flex flex-col gap-3"
      >
        <div className="flex bg-gray-100 p-1 rounded-lg">
          {FILTERS.map(item => (
            <button
              key={item}
              type="button"
              aria-pressed={filter === item}
              onClick={() => setFilter(item)}
              className={segmentClass(filter === item)}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 max-h-80 overflow-y-auto pr-2 custom-scrollbar">
          {filtered.map(voice => (
            <div key={voice.id} className={rowClass(selected === voice.id)}>
              <button
                type="button"
                aria-pressed={selected === voice.id}
                onClick={() => onSelect(voice.id)}
                className="flex-1 min-w-0 min-h-[44px] p-3 text-left"
              >
                <span className={`block font-medium break-words ${selected === voice.id ? 'text-blue-900' : 'text-gray-900'}`}>
                  {voice.name}
                </span>
                <span className="block text-xs text-gray-500">
                  {voice.accent} {voice.gender}
                </span>
              </button>
              {selected === voice.id && <Check className="w-5 h-5 text-blue-600 shrink-0" />}
              <div className="pr-2">
                <PlayButton
                  label={voice.name}
                  playing={playingId === voice.id}
                  loading={loadingId === voice.id}
                  onClick={() => preview(voice.id)}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        role="tabpanel"
        id="narrator-panel-describe"
        aria-labelledby="narrator-tab-describe"
        hidden={tab !== 'describe'}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Saved voices</p>
          {voices === null && !listError && (
            <p className="text-sm text-gray-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading saved voices...
            </p>
          )}
          {voices !== null && voices.length === 0 && (
            <p className="text-sm text-gray-500">No saved voices yet. Describe one below.</p>
          )}
          {listError && (
            <p role="alert" className="text-sm text-red-600">
              {listError}{' '}
              {voices === null && (
                <button type="button" onClick={retryLoad} className="underline font-medium">Try again</button>
              )}
            </p>
          )}
          {voices !== null && voices.length > 0 && (
            <div className="grid grid-cols-1 gap-3 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
              {voices.map(voice => (
                <div key={voice.id} className={rowClass(selected === voice.id)}>
                  <button
                    type="button"
                    aria-pressed={selected === voice.id}
                    onClick={() => onSelect(voice.id)}
                    className="flex-1 min-w-0 min-h-[44px] p-3 text-left"
                  >
                    <span className={`block font-medium break-words ${selected === voice.id ? 'text-blue-900' : 'text-gray-900'}`}>
                      {voice.name}
                    </span>
                    <span className="block text-xs text-gray-500 line-clamp-2">{voice.description}</span>
                  </button>
                  {selected === voice.id && <Check className="w-5 h-5 text-blue-600 shrink-0" />}
                  <div className="flex items-center gap-1 pr-2">
                    <PlayButton
                      label={voice.name}
                      playing={playingId === voice.id}
                      loading={loadingId === voice.id}
                      onClick={() => preview(voice.id)}
                    />
                    <button
                      type="button"
                      onClick={() => removeVoice(voice)}
                      aria-label={`Delete ${voice.name}`}
                      className="w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-gray-500 hover:bg-red-50 hover:text-red-600 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          className="flex flex-col gap-3 border-t border-gray-100 pt-4"
          onSubmit={e => {
            e.preventDefault();
            createVoice();
          }}
        >
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Describe a new voice</p>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            Name
            <input
              type="text"
              value={name}
              maxLength={NAME_MAX}
              onChange={e => setName(e.target.value)}
              disabled={creating}
              className="min-h-[44px] px-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none text-base sm:text-sm font-normal"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            Description
            <textarea
              value={description}
              maxLength={DESCRIPTION_MAX}
              onChange={e => setDescription(e.target.value)}
              disabled={creating}
              rows={4}
              className="p-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none resize-none text-base sm:text-sm font-normal leading-relaxed"
            />
          </label>
          <div className="flex justify-between text-xs text-gray-500">
            <span>At least {DESCRIPTION_MIN} characters</span>
            <span>{description.length}/{DESCRIPTION_MAX}</span>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-xs text-gray-500">Examples</p>
            {EXAMPLES.map(example => (
              <button
                key={example}
                type="button"
                disabled={creating}
                onClick={() => fillExample(example)}
                className="min-h-[44px] px-3 py-2 text-left text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg hover:bg-blue-50 hover:border-blue-300 transition-colors disabled:opacity-60"
              >
                {example}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={!canCreate}
            className={`min-h-[44px] rounded-xl font-bold text-white flex items-center justify-center gap-2 transition-all
              ${canCreate ? 'bg-blue-600 hover:bg-blue-700' : 'bg-gray-300 cursor-not-allowed'}
            `}
          >
            {creating && <Loader2 className="w-4 h-4 animate-spin" />}
            Create voice
          </button>
          {creating && (
            <p role="status" className="text-sm text-gray-600">Creating the voice. This can take a minute.</p>
          )}
          {formError && (
            <p role="alert" className="text-sm text-red-600">{formError}</p>
          )}
        </form>

        <p className="text-xs text-gray-500">
          A 10-hour book takes about {HOURS_PER_TEN} hours with these voices.
        </p>
      </div>
    </div>
  );
}
