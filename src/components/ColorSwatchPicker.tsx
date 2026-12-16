import type { GCalSwatch } from '../utils/colors';

interface ColorSwatchPickerProps {
  swatches: GCalSwatch[];
  value: string;
  onChange: (hex: string) => void;
  size?: 'sm' | 'md';
  allowCustom?: boolean;
}

export function ColorSwatchPicker({
  swatches,
  value,
  onChange,
  size = 'md',
  allowCustom = true,
}: ColorSwatchPickerProps) {
  const dimClass = size === 'sm' ? 'w-4 h-4' : 'w-6 h-6';
  const inputClass = size === 'sm' ? 'w-5 h-5' : 'w-7 h-7';
  const normalized = value.toLowerCase();

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {swatches.map((sw) => {
        const selected = sw.hex.toLowerCase() === normalized;
        return (
          <button
            key={sw.hex}
            type="button"
            onClick={() => onChange(sw.hex)}
            title={sw.name}
            aria-label={`Select color ${sw.name}`}
            className={`${dimClass} rounded-full transition-transform ${
              selected
                ? 'ring-2 ring-offset-1 dark:ring-offset-[#232529] ring-gcal-blue scale-110'
                : 'hover:scale-110'
            }`}
            style={{ backgroundColor: sw.hex }}
          />
        );
      })}
      {allowCustom && (
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          title="Custom color"
          aria-label="Custom color"
          className={`${inputClass} rounded cursor-pointer border-0 bg-transparent p-0`}
        />
      )}
    </div>
  );
}

