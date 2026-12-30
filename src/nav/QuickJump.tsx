/**
 * @module web/ui/nav/QuickJump
 *
 * Global Cmd/Ctrl+K quick-jump search dialog for the open gate: instant search across residents, vendors, cards,
 * entry codes, phone numbers, notes, recent transactions, and pages.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Dialog } from 'material/react';
import type { GateCapabilities, ResidentRow, TransactionRow } from '../types.ts';
import { useBackLayer } from '../back.ts';
import {
  InteractiveRow,
  NativeField,
  OverlayHost,
  Stack,
  StatusChip,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';

import type { NavKey } from './pages.ts';
import { searchGate, type QuickJumpHit } from './quick-jump-search.ts';

interface QuickJumpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  residents: ResidentRow[];
  transactions: TransactionRow[];
  elevators: boolean;
  capabilities?: GateCapabilities | null;
  onGoPage: (page: NavKey) => void;
  onOpenResident: (resident: ResidentRow) => void;
  onOpenTransaction: (transaction: TransactionRow) => void;
}

const KIND_BADGE: Record<QuickJumpHit['kind'], { label: string; tone: StatusChipTone }> = {
  resident: { label: 'Directory', tone: 'primary' },
  transaction: { label: 'Activity', tone: 'warning' },
  page: { label: 'Page', tone: 'neutral' },
};

/**
 * Global Quick-Jump dialog (`Cmd/Ctrl+K`) for jumping directly to any resident, card, entry code, transaction, or page.
 *
 * @param props - Component props.
 * @param props.open - Whether the dialog is open.
 * @param props.onOpenChange - Callback toggling open state.
 * @param props.residents - Loaded working-copy resident/vendor rows.
 * @param props.transactions - Loaded transaction rows.
 * @param props.elevators - Whether elevator pages are shown.
 * @param props.capabilities - Gate capabilities hiding pages the board family lacks.
 * @param props.onGoPage - Navigates to a gate page.
 * @param props.onOpenResident - Jumps to and highlights a resident/vendor.
 * @param props.onOpenTransaction - Opens a transaction (or its snapshot viewer).
 * @returns Rendered React element.
 */
export function QuickJump({
  open,
  onOpenChange,
  residents,
  transactions,
  elevators,
  capabilities,
  onGoPage,
  onOpenResident,
  onOpenTransaction,
}: QuickJumpProps) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrollOnSelect = useRef(false);

  useBackLayer(open, () => onOpenChange(false));

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const hits = useMemo(
    () => searchGate(query, { residents, transactions, elevators, capabilities }),
    [query, residents, transactions, elevators, capabilities],
  );
  const activeIndex = hits.length > 0 ? Math.min(selected, hits.length - 1) : -1;
  const activeOptionId = activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    if (!scrollOnSelect.current) return;
    scrollOnSelect.current = false;
    itemRefs.current[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const choose = (hit: QuickJumpHit) => {
    onOpenChange(false);
    if (hit.kind === 'page') {
      onGoPage(hit.page);
      return;
    }
    if (hit.kind === 'resident') {
      onOpenResident(hit.resident);
      return;
    }
    onOpenTransaction(hit.transaction);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!hits.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      scrollOnSelect.current = true;
      setSelected((current) => (current + 1) % hits.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      scrollOnSelect.current = true;
      setSelected((current) => (current - 1 + hits.length) % hits.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const hit = hits[Math.min(selected, hits.length - 1)];
      if (hit) choose(hit);
    }
  };

  return (
    <OverlayHost open={open}>
      <Dialog
        open
        size="medium"
        headline="Quick jump"
        closeButton
        onClose={() => onOpenChange(false)}
        onKeyDown={handleKeyDown}
      >
        <Stack gap={12}>
          <NativeField
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={open && hits.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            autoComplete="off"
            enterKeyHint="go"
            fullWidth
            placeholder="Search residents, cards, entry codes, phones, notes, or pages…"
            value={query}
            aria-label="Search residents, cards, entry codes, phones, notes, or pages"
            onChange={(event) => setQuery(event.target.value)}
          />
          <span role="status" aria-live="polite" className="dk-sr-only">
            {open
              ? hits.length === 0
                ? 'No matches'
                : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`
              : ''}
          </span>
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {hits.length === 0 ? (
              <Typography variant="bodyMedium" tone="muted" style={{ paddingBlock: 8 }}>
                No matches.
              </Typography>
            ) : (
              <Stack id={listboxId} role="listbox" aria-label="Search results" gap={2}>
                {hits.map((hit, index) => {
                  const active = index === activeIndex;
                  const badge = KIND_BADGE[hit.kind];
                  return (
                    <InteractiveRow
                      key={hit.id}
                      id={`${listboxId}-opt-${index}`}
                      tabIndex={-1}
                      ref={(el) => {
                        itemRefs.current[index] = el;
                      }}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setSelected(index)}
                      onClick={() => choose(hit)}
                      style={{
                        borderRadius: 10,
                        padding: '8px 12px',
                        gap: 12,
                        backgroundColor: active
                          ? 'var(--mtrl-sys-color-secondary-container)'
                          : undefined,
                        color: active ? 'var(--mtrl-sys-color-on-secondary-container)' : undefined,
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 2,
                        }}
                      >
                        <Typography
                          variant="bodyMedium"
                          as="span"
                          noWrap
                          style={{ fontWeight: 500 }}
                        >
                          {hit.title}
                        </Typography>
                        {hit.subtitle && (
                          <Typography
                            variant="bodySmall"
                            as="span"
                            noWrap
                            tone={active ? undefined : 'muted'}
                          >
                            {hit.subtitle}
                          </Typography>
                        )}
                      </span>
                      <StatusChip
                        size="sm"
                        tone={badge.tone}
                        label={badge.label}
                        style={{ flexShrink: 0 }}
                      />
                    </InteractiveRow>
                  );
                })}
              </Stack>
            )}
          </div>
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}
