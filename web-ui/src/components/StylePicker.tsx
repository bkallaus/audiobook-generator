import React from 'react';
import { STYLES } from '@/lib/styles';

interface StylePickerProps {
  selectedStyle: string;
  onStyleSelect: (styleId: string) => void;
}

export function StylePicker({ selectedStyle, onStyleSelect }: StylePickerProps) {
  return (
    <div className="flex flex-wrap gap-1 bg-gray-100 p-1 rounded-lg">
      {STYLES.map((style) => (
        <button
          key={style.id}
          type="button"
          aria-pressed={selectedStyle === style.id}
          onClick={() => onStyleSelect(style.id)}
          className={`
            px-3 py-1.5 text-xs font-semibold rounded-md transition-all
            ${selectedStyle === style.id
              ? 'bg-white text-blue-600 shadow-sm'
              : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'
            }
          `}
        >
          {style.name}
        </button>
      ))}
    </div>
  );
}
