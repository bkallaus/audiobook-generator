import React from 'react';
import type { ChapterSummary } from '@/lib/chapterSelection';

interface ChapterPickerProps {
  chapters: ChapterSummary[];
  speed: number;
  onChange: (chapters: ChapterSummary[]) => void;
}

const CHARACTERS_PER_MINUTE = 150 * 6;

function formatLength(characters: number, speed: number) {
  const minutes = Math.round(characters / CHARACTERS_PER_MINUTE / speed);
  if (characters === 0) return '0m';
  if (minutes < 1) return '< 1m';
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function ChapterPicker({ chapters, speed, onChange }: ChapterPickerProps) {
  const selected = chapters.filter((chapter) => chapter.selected);
  const characters = selected.reduce((sum, chapter) => sum + chapter.characters, 0);

  const setAll = (value: boolean) => onChange(chapters.map((chapter) => ({ ...chapter, selected: value })));
  const toggle = (index: number) =>
    onChange(chapters.map((chapter) => (chapter.index === index ? { ...chapter, selected: !chapter.selected } : chapter)));

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-gray-50 border-b border-gray-200">
        <div className="text-sm text-gray-700">
          <span className="font-semibold">{selected.length} of {chapters.length} chapters</span>
          <span className="text-gray-500"> · estimated length {formatLength(characters, speed)}</span>
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setAll(true)}
            className="min-h-[44px] px-3 text-xs font-semibold text-blue-600 hover:bg-white rounded-md"
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setAll(false)}
            className="min-h-[44px] px-3 text-xs font-semibold text-blue-600 hover:bg-white rounded-md"
          >
            None
          </button>
        </div>
      </div>
      <ul className="max-h-64 overflow-y-auto divide-y divide-gray-100">
        {chapters.map((chapter) => (
          <li key={chapter.index}>
            <label className="flex items-center gap-3 min-h-[44px] px-4 py-2 cursor-pointer hover:bg-gray-50">
              <input
                type="checkbox"
                checked={chapter.selected}
                onChange={() => toggle(chapter.index)}
                className="w-5 h-5 shrink-0 accent-blue-600"
              />
              <span className="text-sm text-gray-800 break-words min-w-0">{chapter.title || `Chapter ${chapter.index + 1}`}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
