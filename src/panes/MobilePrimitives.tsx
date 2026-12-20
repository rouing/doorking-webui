/**
 * @module web/ui/panes/MobilePrimitives
 *
 * Pixel-exact Material 3 mobile primitives matching the native Android app (`DoorKingComponents.kt`):
 * - MobileSearchBar: 56px tall borderless pill `material/react` Search (inline, non-expanding).
 * - MobileFilterChip: 32px tall, 8px corner radius M3 FilterChip (selected = secondaryContainer no border,
 *   unselected = transparent + 1px outline border).
 */
import { Search } from 'material/react';
import { ICON_SVG, Icon, InteractiveRow } from '../ui/index.ts';

interface MobileSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
}

export function MobileSearchBar({ value, onChange, placeholder, ariaLabel }: MobileSearchBarProps) {
  return (
    <Search
      variant="divided"
      value={value}
      placeholder={placeholder}
      ariaLabel={ariaLabel || placeholder}
      leadingIcon={ICON_SVG.search}
      noExpandOnFocus
      noCollapseOnBlur
      fullWidth
      onInput={(event) => onChange(event.detail.value)}
    />
  );
}

interface MobileFilterChipProps {
  label: string;
  selected: boolean;
  onClick: () => void;
  showCheck?: boolean;
}

export function MobileFilterChip({ label, selected, onClick, showCheck = false }: MobileFilterChipProps) {
  return (
    <InteractiveRow
      onClick={onClick}
      aria-pressed={selected}
      style={{
        display: 'inline-flex',
        justifyContent: 'center',
        width: 'auto',
        height: 32,
        padding: selected && showCheck ? '0 10px' : '0 14px',
        gap: 6,
        borderRadius: 8,
        fontSize: '0.875rem',
        fontWeight: 500,
        lineHeight: 1,
        flexShrink: 0,
        backgroundColor: selected ? 'var(--mtrl-sys-color-secondary-container)' : 'transparent',
        color: selected ? 'var(--mtrl-sys-color-on-secondary-container)' : 'var(--mtrl-sys-color-on-surface-variant)',
        border: selected ? '1px solid transparent' : '1px solid var(--mtrl-sys-color-outline)',
        transition: 'background-color 140ms ease, border-color 140ms ease, color 140ms ease',
      }}
    >
      {selected && showCheck && <Icon name="check" size={16} />}
      <span>{label}</span>
    </InteractiveRow>
  );
}
