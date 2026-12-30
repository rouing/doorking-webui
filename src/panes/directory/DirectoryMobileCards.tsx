import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { Button, Divider, IconButton } from 'material/react';
import type { DeviceRange, ResidentRow, TransactionRow } from '../../types.ts';
import { cardKind, phoneFull } from '../../format.ts';
import { deviceNameFor } from '../../lib/shared.ts';
import { DEV_TYPE_LABELS_1812, hasDirCodeAnomaly1812 } from '../resident1812.ts';
import type { Snaps } from '../../camera/snapshots.ts';
import { errorText, type GateApi } from '../../api.ts';
import { MobileRecentTransactions } from './DirectoryHistory.tsx';
import type { DuplicateIndex } from './shared.ts';
import {
  ICON_SVG,
  Icon,
  Inline,
  InteractiveRow,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../../ui/index.ts';

interface ConfirmOptions {
  title: string;
  body: string;
  action: string;
  color: 'red' | 'blue';
}

interface DirectoryMobileCardsProps {
  visibleRows: ResidentRow[];
  readOnly: boolean;
  vendor: boolean;
  is1812: boolean;
  selectionMode: boolean;
  selected: Set<string>;
  open: string | null;
  setOpen: (code: string | null) => void;
  highlight: string | null;
  devices: DeviceRange[];
  dups: DuplicateIndex;
  dupCell: (resident: ResidentRow, column: string) => boolean;
  tx: TransactionRow[] | null;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
  longPressRef: RefObject<{
    timer: number | null;
    startX: number;
    startY: number;
    triggered: boolean;
    code: string | null;
  }>;
  clearLongPress: () => void;
  handleCardPointerDown: (event: ReactPointerEvent<HTMLElement>, code: string) => void;
  handleCardPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  toggleSelected: (code: string) => void;
  onEdit: (resident: ResidentRow) => void;
  onWelcome: (resident: ResidentRow) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  gapi: GateApi;
  onReload: () => Promise<void>;
  onError: (msg: string) => void;
}

const CARD_ICON = {
  remote: 'sensorsOutlined',
  fob: 'keyOutlined',
  card: 'creditCardOutlined',
} as const;

export function DirectoryMobileCards({
  visibleRows,
  readOnly,
  vendor,
  is1812,
  selectionMode,
  selected,
  open,
  setOpen,
  highlight,
  devices,
  dups,
  dupCell,
  tx,
  snaps,
  onOpenSnap,
  longPressRef,
  clearLongPress,
  handleCardPointerDown,
  handleCardPointerMove,
  toggleSelected,
  onEdit,
  onWelcome,
  confirm,
  gapi,
  onReload,
  onError,
}: DirectoryMobileCardsProps) {
  const [copiedCard, setCopiedCard] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopyCard = (cardNum: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(cardNum).then(
      () => {
        if (!mountedRef.current) return;
        setCopiedCard(cardNum);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedCard((cur) => (cur === cardNum ? null : cur));
        }, 2000);
      },
      () => {},
    );
  };

  return (
    <Stack gap={10}>
      <span role="status" aria-live="polite" className="dk-sr-only">
        {copiedCard ? `Copied card ${copiedCard}` : ''}
      </span>
      {visibleRows.map((resident) => {
        const isSelecting = !readOnly && (selectionMode || selected.size > 0);
        const isSelected = !readOnly && selected.has(resident.directoryCode);
        const isOpen = !isSelecting && open === resident.directoryCode;
        const phoneText = !vendor ? phoneFull(resident) : '';
        const hasDup =
          dupCell(resident, 'directoryCode') ||
          dupCell(resident, 'entryCode') ||
          dupCell(resident, 'cards') ||
          dupCell(resident, 'deviceNumber');
        const surfaceBg =
          isSelected || resident.directoryCode === highlight
            ? 'color-mix(in srgb, var(--mtrl-sys-color-primary) 14%, var(--mtrl-sys-color-surface-container-low))'
            : hasDup
              ? 'color-mix(in srgb, var(--mtrl-sys-color-error) 10%, var(--mtrl-sys-color-surface-container-low))'
              : undefined;
        return (
          <Surface
            key={resident.directoryCode}
            level={1}
            radius="md"
            pad={16}
            data-code={resident.directoryCode}
            data-selected={isSelected || undefined}
            style={{
              backgroundColor: surfaceBg,
              outline: isSelected ? '2px solid var(--mtrl-sys-color-primary)' : undefined,
              outlineOffset: isSelected ? -2 : undefined,
              color:
                resident.hidden && !vendor ? 'var(--mtrl-sys-color-on-surface-variant)' : undefined,
            }}
          >
            <Stack gap={8}>
              <InteractiveRow
                aria-expanded={isSelecting ? undefined : isOpen}
                aria-pressed={isSelecting ? isSelected : undefined}
                onPointerDown={(event) => {
                  longPressRef.current.triggered = false;
                  handleCardPointerDown(event, resident.directoryCode);
                }}
                onPointerMove={handleCardPointerMove}
                onPointerUp={clearLongPress}
                onPointerCancel={clearLongPress}
                onPointerLeave={clearLongPress}
                onContextMenu={(event) => {
                  if (!readOnly) event.preventDefault();
                }}
                onClick={() => {
                  if (
                    longPressRef.current.triggered &&
                    longPressRef.current.code === resident.directoryCode
                  ) {
                    longPressRef.current.triggered = false;
                    return;
                  }
                  if (isSelecting) {
                    toggleSelected(resident.directoryCode);
                    return;
                  }
                  setOpen(isOpen ? null : resident.directoryCode);
                }}
                style={{
                  display: 'block',
                  padding: 0,
                  borderRadius: 8,
                  userSelect: !readOnly ? 'none' : undefined,
                  WebkitUserSelect: !readOnly ? 'none' : undefined,
                  WebkitTouchCallout: !readOnly ? 'none' : undefined,
                }}
              >
                <Stack gap={8} as="span">
                  <Inline gap={8} align="center" as="span">
                    {isSelecting && (
                      <Icon
                        name={isSelected ? 'checkCircle' : 'radioButtonUnchecked'}
                        size={22}
                        style={{
                          color: isSelected
                            ? 'var(--mtrl-sys-color-primary)'
                            : 'var(--mtrl-sys-color-on-surface-variant)',
                        }}
                      />
                    )}
                    <Typography
                      variant="titleMedium"
                      noWrap
                      as="span"
                      style={{ flex: 1, minWidth: 0, fontWeight: 500 }}
                    >
                      {resident.name || '(Unnamed)'}
                    </Typography>
                    <StatusChip
                      size="sm"
                      tone="primary"
                      label={
                        vendor ? `#${resident.directoryCode}` : `Unit ${resident.directoryCode}`
                      }
                    />
                    {!isSelecting && (
                      <Icon
                        name={isOpen ? 'expandLess' : 'expandMore'}
                        size={22}
                        style={{ color: 'var(--mtrl-sys-color-on-surface-variant)' }}
                      />
                    )}
                  </Inline>
                  <Inline gap={6} align="center" wrap as="span">
                    {resident.entryCode && (
                      <StatusChip
                        size="sm"
                        tone={dupCell(resident, 'entryCode') ? 'error' : 'success'}
                        label={`#${resident.entryCode}`}
                      />
                    )}
                    {phoneText && <StatusChip size="sm" label={phoneText} />}
                    {resident.cards.length > 0 && (
                      <StatusChip
                        size="sm"
                        label={`${resident.cards.length} card${resident.cards.length === 1 ? '' : 's'}`}
                      />
                    )}
                    {resident.portalEnabled && !vendor && (
                      <StatusChip size="sm" tone="success" label="Portal" />
                    )}
                    {vendor && <StatusChip size="sm" label="Vendor" />}
                    {resident.hidden && !vendor && (
                      <StatusChip size="sm" tone="warning" label="Hidden" />
                    )}
                    {is1812 && (resident.deviceOnly || resident.type === 'Device') && (
                      <StatusChip size="sm" label="Device-Only" />
                    )}
                    {is1812 && resident.devType && resident.deviceNumber && (
                      <StatusChip
                        size="sm"
                        tone={dupCell(resident, 'deviceNumber') ? 'error' : 'neutral'}
                        label={`${DEV_TYPE_LABELS_1812[resident.devType]} ${resident.deviceNumber}`}
                      />
                    )}
                    {is1812 && hasDirCodeAnomaly1812(resident) && (
                      <StatusChip
                        size="sm"
                        tone="warning"
                        icon="warningAmberOutlined"
                        label="DirCode mismatch"
                      />
                    )}
                    {hasDup && (
                      <StatusChip size="sm" tone="error" icon="errorOutline" label="Duplicate" />
                    )}
                  </Inline>
                </Stack>
              </InteractiveRow>

              {isOpen && (
                <Stack gap={10} style={{ paddingTop: 4 }}>
                  <Divider />
                  {resident.cards.length > 0 && (
                    <Stack gap={8}>
                      <Inline align="center" justify="space-between" style={{ paddingInline: 6 }}>
                        <Typography variant="labelMedium" tone="muted" as="span">
                          Access cards &amp; remotes
                        </Typography>
                        <StatusChip size="sm" tone="primary" label={`${resident.cards.length}`} />
                      </Inline>
                      <Stack gap={4}>
                        {resident.cards.map((cardNum, idx) => {
                          const devLabel = deviceNameFor(devices, cardNum) || 'Access Card';
                          const kindOfCard = cardKind(devLabel);
                          const isDupCard = dups.card.has(cardNum);
                          const isCopied = copiedCard === cardNum;
                          const topR = idx === 0 ? '12px' : '4px';
                          const botR = idx === resident.cards.length - 1 ? '12px' : '4px';
                          return (
                            <Surface
                              key={cardNum}
                              level={2}
                              radius="none"
                              style={{
                                padding: '8px 12px',
                                borderRadius: `${topR} ${topR} ${botR} ${botR}`,
                                backgroundColor: isDupCard
                                  ? 'var(--mtrl-sys-color-error-container)'
                                  : undefined,
                                color: isDupCard
                                  ? 'var(--mtrl-sys-color-on-error-container)'
                                  : undefined,
                              }}
                            >
                              <Inline gap={10} align="center">
                                <Icon
                                  name={CARD_ICON[kindOfCard]}
                                  size={18}
                                  style={{
                                    color: isDupCard
                                      ? 'var(--mtrl-sys-color-on-error-container)'
                                      : 'var(--mtrl-sys-color-primary)',
                                  }}
                                />
                                <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                                  <Typography
                                    variant="bodySmall"
                                    tone={isDupCard ? undefined : 'muted'}
                                    as="span"
                                    style={{ lineHeight: 1.2 }}
                                  >
                                    {devLabel}
                                  </Typography>
                                  <Typography
                                    variant="bodyMedium"
                                    mono
                                    as="span"
                                    style={{ fontWeight: 700 }}
                                  >
                                    #{cardNum}
                                  </Typography>
                                </Stack>
                                <IconButton
                                  variant="standard"
                                  size="xs"
                                  ariaLabel={
                                    isCopied ? `Copied card ${cardNum}` : `Copy card ${cardNum}`
                                  }
                                  icon={isCopied ? ICON_SVG.check : ICON_SVG.contentCopyOutlined}
                                  className={isCopied ? 'dk-tone-success' : undefined}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    handleCopyCard(cardNum);
                                  }}
                                  style={
                                    isCopied || !isDupCard
                                      ? undefined
                                      : ({
                                          color: 'var(--mtrl-sys-color-on-error-container)',
                                          '--mtrl-sys-color-on-surface-variant':
                                            'var(--mtrl-sys-color-on-error-container)',
                                        } as CSSProperties)
                                  }
                                />
                              </Inline>
                            </Surface>
                          );
                        })}
                      </Stack>
                    </Stack>
                  )}
                  {resident.note && (
                    <Typography variant="bodyMedium" tone="muted">
                      Note: {resident.note}
                    </Typography>
                  )}
                  <MobileRecentTransactions
                    resident={resident}
                    tx={tx}
                    snaps={snaps}
                    onOpenSnap={onOpenSnap}
                  />
                  <Inline gap={8} align="center">
                    {!readOnly && (
                      <Button variant="filled" onClick={() => onEdit(resident)} style={{ flex: 1 }}>
                        <Inline gap={6} align="center" as="span">
                          <Icon name="editOutlined" size={18} />
                          <span>Edit</span>
                        </Inline>
                      </Button>
                    )}
                    {!vendor && (
                      <Button
                        variant="tonal"
                        onClick={() => onWelcome(resident)}
                        style={{ flex: 1 }}
                      >
                        <Inline gap={6} align="center" as="span">
                          <Icon name="pictureAsPdfOutlined" size={18} />
                          <span>PDF</span>
                        </Inline>
                      </Button>
                    )}
                    {!readOnly && (
                      <IconButton
                        variant="tonal"
                        className="dk-tone-error"
                        icon={ICON_SVG.deleteOutlined}
                        aria-label={`Delete ${resident.name || resident.directoryCode}`}
                        onClick={async () => {
                          if (
                            !(await confirm({
                              title: `Delete ${resident.name || resident.directoryCode}?`,
                              body: 'Removes this entry in the working copy. Nothing touches the physical gate until you Send to gate.',
                              action: 'Delete',
                              color: 'red',
                            }))
                          )
                            return;
                          try {
                            await gapi(
                              'DELETE',
                              `/residents/${encodeURIComponent(resident.directoryCode)}`,
                            );
                            setOpen(null);
                            await onReload();
                          } catch (err) {
                            onError(errorText(err));
                          }
                        }}
                      />
                    )}
                  </Inline>
                </Stack>
              )}
            </Stack>
          </Surface>
        );
      })}
    </Stack>
  );
}
