import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Select, SelectOption, TextField } from 'material/react';
import type { DeviceRange } from '../types.ts';
import { formatPhoneDigits } from '../format.ts';
import { deviceNameFor, MAX_CARDS_PER_ENTRY } from '../lib/shared.ts';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import { validateCardNumber } from './card-validation.ts';
import {
  Alert,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

// material/react Select treats "" as cleared/unselected, so map explicit empty-string options through a sentinel.
export const EMPTY_OPTION_VALUE = '__dk_empty__';

interface FieldProps {
  label: string;
  help?: string;
  children: ReactNode;
}

/**
 * A labelled form field with optional inline HelpTip.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function Field({ label, help, children }: FieldProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <Typography
        variant="bodyMedium"
        as="div"
        style={{ fontWeight: 500, display: 'flex', alignItems: 'center' }}
      >
        {label}
        {help && <HelpTip of={help} />}
      </Typography>
      {children}
    </div>
  );
}

type ChoiceOption = string | readonly [value: string, label: string];
interface ChoiceProps {
  value: string;
  options: readonly ChoiceOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}

/**
 * A drop-down select; each option is a string or `[value, label]` tuple.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function Choice({ value, options, onChange, disabled, title, ariaLabel }: ChoiceProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const normalized = options.map((option) => {
    const [val, label] = typeof option === 'string' ? [option, option] : option;
    return { val, label: label || '—' };
  });
  const hasEmpty = normalized.some((option) => option.val === '');
  const encodedValue = value === '' && hasEmpty ? EMPTY_OPTION_VALUE : value;

  return (
    <Select
      variant="filled"
      density={phone ? 'default' : 'compact'}
      value={encodedValue}
      disabled={disabled || pageDisabled}
      title={title}
      ariaLabel={ariaLabel}
      onChange={(event) => {
        const next = event.detail.value ?? '';
        onChange(next === EMPTY_OPTION_VALUE ? '' : next);
      }}
      style={{ minWidth: 0 }}
    >
      {normalized.map(({ val, label }) => {
        const encoded = val === '' ? EMPTY_OPTION_VALUE : val;
        return <SelectOption key={encoded} value={encoded} label={label} />;
      })}
    </Select>
  );
}

interface PhoneFieldProps {
  value: string;
  onChange: (v: string) => void;
  ariaLabel?: string;
}

/**
 * Phone input that formats as you type (`(918) 555-0142`, `1 (918) 555-0142`, or `555-0142`) preserving caret position.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function PhoneField({ value, onChange, ariaLabel }: PhoneFieldProps) {
  const pageDisabled = usePageDisabled();
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current !== null && ref.current)
      ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return (
    <NativeField
      ref={ref}
      type="tel"
      inputMode="tel"
      fullWidth
      placeholder="(918) 555-0142"
      aria-label={ariaLabel}
      disabled={pageDisabled || undefined}
      value={value}
      onChange={(event) => {
        const input = event.target;
        let before = input.value
          .slice(0, input.selectionStart ?? input.value.length)
          .replace(/\D/g, '').length;
        let digits = input.value.replace(/\D/g, '');
        if (
          'inputType' in event.nativeEvent &&
          event.nativeEvent.inputType === 'deleteContentBackward' &&
          digits === value.replace(/\D/g, '') &&
          before > 0
        ) {
          digits = digits.slice(0, before - 1) + digits.slice(before);
          before -= 1;
        }
        const text = formatPhoneDigits(digits.slice(0, digits[0] === '1' ? 11 : 10));
        let pos = 0;
        for (let seen = 0; pos < text.length && seen < before; pos++)
          if (/\d/.test(text[pos] ?? '')) seen++;
        caret.current = pos;
        onChange(text);
      }}
    />
  );
}

interface CardNumberProps {
  card: string;
  devices: DeviceRange[];
  duplicate?: boolean;
}

/**
 * A lightweight light-DOM card number chip with native title/aria-label; highlighted error when unassigned or duplicated.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function CardNumber({ card, devices, duplicate = false }: CardNumberProps) {
  const dev = deviceNameFor(devices, card);
  const label = `${card} · ${dev || 'not in any device range'}${duplicate ? ' · ALSO ASSIGNED TO ANOTHER DIRECTORY CODE' : ''}`;
  return (
    <StatusChip
      size="sm"
      label={duplicate ? `${card} (dup)` : card}
      tone={duplicate || !dev ? 'error' : 'neutral'}
      title={label}
      aria-label={label}
      style={{
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: '0.78rem',
      }}
    />
  );
}

interface CardListProps {
  cards: string[];
  devices: DeviceRange[];
  dups?: Set<string>;
}

/**
 * Wrapped list of assigned card chips.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function CardList({ cards, devices, dups }: CardListProps) {
  return (
    <Inline gap={4} wrap style={{ maxWidth: '24rem' }}>
      {cards.map((card) => (
        <CardNumber
          key={card}
          card={card}
          devices={devices}
          duplicate={Boolean(dups && dups.has(card))}
        />
      ))}
    </Inline>
  );
}

interface CardsEditorProps {
  cards: string[];
  devices: DeviceRange[];
  onChange: (cards: string[]) => void;
}

/**
 * Device (card) editor using light-DOM StatusChips (`00000-65405`, up to `MAX_CARDS_PER_ENTRY`).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function CardsEditor({ cards, devices, onChange }: CardsEditorProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [add, setAdd] = useState('');
  const [error, setError] = useState('');
  const addNow = () => {
    if (!add.trim()) return;
    const result = validateCardNumber(add);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (cards.some((existing) => Number(existing) === result.number)) {
      setError(`Card ${result.number} is already added.`);
      setAdd('');
      return;
    }
    if (cards.length >= MAX_CARDS_PER_ENTRY) {
      setError(`At most ${MAX_CARDS_PER_ENTRY} cards per directory code`);
      return;
    }
    onChange([...cards, String(result.number)]);
    setAdd('');
    setError('');
  };
  return (
    <Stack gap={8}>
      <Typography
        variant="bodyMedium"
        as="div"
        style={{ fontWeight: 500, display: 'flex', alignItems: 'center' }}
      >
        Devices / cards
        <HelpTip of="cards" />
      </Typography>
      <Inline gap={8} wrap>
        {cards.map((num, i) => {
          const dev = deviceNameFor(devices, num);
          return (
            <StatusChip
              key={num}
              size="sm"
              label={`${num} · ${dev || 'no device'}`}
              tone={dev ? 'neutral' : 'error'}
              deleteLabel={`Remove card ${num}`}
              onDelete={pageDisabled ? undefined : () => onChange(cards.filter((_, j) => j !== i))}
            />
          );
        })}
      </Inline>
      <Inline gap={8} align="center" wrap>
        <TextField
          density={phone ? 'default' : 'compact'}
          placeholder="Card number"
          value={add}
          inputmode="numeric"
          maxlength={5}
          ariaLabel="Card number"
          disabled={pageDisabled || undefined}
          onInput={(event) => setAdd(event.detail.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addNow();
            }
          }}
          style={{ width: 150 }}
        />
        <Button
          variant="tonal"
          size="s"
          onClick={addNow}
          disabled={pageDisabled || cards.length >= MAX_CARDS_PER_ENTRY}
        >
          Add device
        </Button>
        <Typography variant="bodySmall" tone="muted">
          {cards.length} of {MAX_CARDS_PER_ENTRY}
        </Typography>
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}
