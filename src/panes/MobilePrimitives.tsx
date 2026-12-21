/**
 * @module web/ui/panes/MobilePrimitives
 *
 * Pixel-exact Material 3 mobile primitives matching the native Android app (`DoorKingComponents.kt`):
 * - MobileSearchBar: 56px tall borderless pill `material/react` Search (inline, non-expanding).
 * - MobileFilterChip: 32px tall, 8px corner radius M3 FilterChip (selected = secondaryContainer no border,
 *   unselected = transparent + 1px outline border).
 */
import { Search } from 'material/react';
import { ICON_SVG, Icon } from '../ui/index.ts';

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
  const hasLeadingIcon = selected && showCheck;
  const classes = [
    'dk-filter-chip',
    selected ? 'dk-filter-chip-selected' : '',
    hasLeadingIcon ? 'dk-filter-chip-with-icon' : '',
  ].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      className={classes}
      onClick={onClick}
      aria-pressed={selected}
    >
      {hasLeadingIcon && <Icon name="check" size={18} />}
      <span>{label}</span>
    </button>
  );
}
