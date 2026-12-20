import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Box, Button, ButtonBase, Chip, Divider, IconButton, Paper, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckIcon from '@mui/icons-material/Check';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import SensorsOutlinedIcon from '@mui/icons-material/SensorsOutlined';
import type { DeviceRange, ResidentRow, TransactionRow } from '../../types.ts';
import { cardKind, phoneFull } from '../../format.ts';
import { deviceNameFor } from '../../lib/shared.ts';
import { DEV_TYPE_LABELS_1812, hasDirCodeAnomaly1812 } from '../resident1812.ts';
import type { Snaps } from '../../camera/snapshots.ts';
import { errorText, type GateApi } from '../../api.ts';
import { MobileRecentTransactions } from './DirectoryHistory.tsx';
import type { DuplicateIndex } from './shared.ts';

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
    void navigator.clipboard.writeText(cardNum).then(() => {
      if (!mountedRef.current) return;
      setCopiedCard(cardNum);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedCard((cur) => (cur === cardNum ? null : cur));
      }, 2000);
    }, () => {});
  };

  return (
    <Stack spacing={1.25}>
      <Box component="span" role="status" aria-live="polite" sx={{ position: 'absolute', width: 1, height: 1, p: 0, m: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }}>
        {copiedCard ? `Copied card ${copiedCard}` : ''}
      </Box>
      {visibleRows.map((resident) => {
        const isSelecting = !readOnly && (selectionMode || selected.size > 0);
        const isSelected = !readOnly && selected.has(resident.directoryCode);
        const isOpen = !isSelecting && open === resident.directoryCode;
        const phoneText = !vendor ? phoneFull(resident) : '';
        const hasDup = dupCell(resident, 'directoryCode') || dupCell(resident, 'entryCode') || dupCell(resident, 'cards') || dupCell(resident, 'deviceNumber');
        return (
          <Paper
            key={resident.directoryCode}
            elevation={0}
            data-code={resident.directoryCode}
            data-selected={isSelected || undefined}
            sx={{
              p: 2,
              borderRadius: '12px',
              bgcolor: isSelected || resident.directoryCode === highlight
                ? (theme) => alpha(theme.palette.primary.main, 0.14)
                : hasDup
                  ? (theme) => alpha(theme.palette.error.main, 0.1)
                  : 'var(--md-surface-low)',
              outline: isSelected ? '2px solid' : undefined,
              outlineColor: isSelected ? 'primary.main' : undefined,
              outlineOffset: isSelected ? '-2px' : undefined,
              color: resident.hidden && !vendor ? 'text.secondary' : undefined,
            }}
          >
            <Stack spacing={1}>
              <ButtonBase
                type="button"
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
                onContextMenu={(event) => { if (!readOnly) event.preventDefault(); }}
                onClick={() => {
                  if (longPressRef.current.triggered && longPressRef.current.code === resident.directoryCode) {
                    longPressRef.current.triggered = false;
                    return;
                  }
                  if (isSelecting) {
                    toggleSelected(resident.directoryCode);
                    return;
                  }
                  setOpen(isOpen ? null : resident.directoryCode);
                }}
                sx={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  userSelect: !readOnly ? 'none' : undefined,
                  WebkitUserSelect: !readOnly ? 'none' : undefined,
                  WebkitTouchCallout: !readOnly ? 'none' : undefined,
                }}
              >
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    {isSelecting && (
                      isSelected ? (
                        <CheckCircleIcon sx={{ fontSize: 22, color: 'primary.main', flexShrink: 0 }} />
                      ) : (
                        <RadioButtonUncheckedIcon sx={{ fontSize: 22, color: 'text.disabled', flexShrink: 0 }} />
                      )
                    )}
                    <Typography
                      sx={{
                        fontSize: '1rem',
                        lineHeight: 1.4,
                        fontWeight: 500,
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {resident.name || '(Unnamed)'}
                    </Typography>
                    <Chip
                      size="small"
                      color="primary"
                      label={vendor ? `#${resident.directoryCode}` : `Unit ${resident.directoryCode}`}
                      sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }}
                    />
                    {!isSelecting && (
                      isOpen ? (
                        <ExpandLessIcon sx={{ fontSize: 22, color: 'text.secondary', flexShrink: 0 }} />
                      ) : (
                        <ExpandMoreIcon sx={{ fontSize: 22, color: 'text.secondary', flexShrink: 0 }} />
                      )
                    )}
                  </Stack>
                  <Stack direction="row" sx={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {resident.entryCode && (
                      <Chip
                        size="small"
                        color={dupCell(resident, 'entryCode') ? 'error' : 'success'}
                        label={`#${resident.entryCode}`}
                        sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }}
                      />
                    )}
                    {phoneText && (
                      <Chip size="small" label={phoneText} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {resident.cards.length > 0 && (
                      <Chip
                        size="small"
                        label={`${resident.cards.length} card${resident.cards.length === 1 ? '' : 's'}`}
                        sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }}
                      />
                    )}
                    {resident.portalEnabled && !vendor && (
                      <Chip size="small" color="success" label="Portal" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {vendor && (
                      <Chip size="small" label="Vendor" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {resident.hidden && !vendor && (
                      <Chip size="small" color="warning" label="Hidden" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {is1812 && (resident.deviceOnly || resident.type === 'Device') && (
                      <Chip size="small" label="Device-Only" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {is1812 && resident.devType && resident.deviceNumber && (
                      <Chip
                        size="small"
                        color={dupCell(resident, 'deviceNumber') ? 'error' : undefined}
                        label={`${DEV_TYPE_LABELS_1812[resident.devType]} ${resident.deviceNumber}`}
                        sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }}
                      />
                    )}
                    {is1812 && hasDirCodeAnomaly1812(resident) && (
                      <Chip size="small" color="warning" label="DirCode mismatch" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                    {hasDup && (
                      <Chip size="small" color="error" label="Duplicate" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                    )}
                  </Stack>
                </Stack>
              </ButtonBase>

              {isOpen && (
                <Stack spacing={1.25} sx={{ pt: 0.5 }}>
                  <Divider />
                  {resident.cards.length > 0 && (
                    <Paper elevation={0} sx={{ p: 1.5, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
                      <Stack spacing={1}>
                        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                            Access cards &amp; remotes
                          </Typography>
                          <Chip size="small" color="primary" label={`${resident.cards.length}`} sx={{ height: 22 }} />
                        </Stack>
                        <Stack spacing="4px">
                          {resident.cards.map((cardNum, idx) => {
                            const devLabel = deviceNameFor(devices, cardNum) || 'Access Card';
                            const kindOfCard = cardKind(devLabel);
                            const isDupCard = dups.card.has(cardNum);
                            const topR = idx === 0 ? '12px' : '4px';
                            const botR = idx === resident.cards.length - 1 ? '12px' : '4px';
                            return (
                              <Paper
                                key={cardNum}
                                elevation={0}
                                sx={{
                                  px: 1.5,
                                  py: 1,
                                  borderRadius: `${topR} ${topR} ${botR} ${botR}`,
                                  bgcolor: isDupCard ? 'var(--md-error-container)' : 'var(--md-surface-lowest)',
                                }}
                              >
                                <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                                  {kindOfCard === 'remote' ? (
                                    <SensorsOutlinedIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                                  ) : kindOfCard === 'fob' ? (
                                    <KeyOutlinedIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                                  ) : (
                                    <CreditCardOutlinedIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                                  )}
                                  <Box sx={{ flex: 1, minWidth: 0 }}>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
                                      {devLabel}
                                    </Typography>
                                    <Typography sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.875rem' }}>
                                      #{cardNum}
                                    </Typography>
                                  </Box>
                                  <IconButton
                                    size="small"
                                    aria-label={copiedCard === cardNum ? `Copied card ${cardNum}` : `Copy card ${cardNum}`}
                                    onClick={() => handleCopyCard(cardNum)}
                                    sx={{ color: 'text.secondary' }}
                                  >
                                    {copiedCard === cardNum ? (
                                      <CheckIcon color="success" sx={{ fontSize: 16 }} />
                                    ) : (
                                      <ContentCopyOutlinedIcon sx={{ fontSize: 16 }} />
                                    )}
                                  </IconButton>
                                </Stack>
                              </Paper>
                            );
                          })}
                        </Stack>
                      </Stack>
                    </Paper>
                  )}
                  {resident.note && (
                    <Typography variant="body2" color="text.secondary">
                      Note: {resident.note}
                    </Typography>
                  )}
                  <MobileRecentTransactions resident={resident} tx={tx} snaps={snaps} onOpenSnap={onOpenSnap} />
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    {!readOnly && (
                      <Button
                        variant="contained"
                        startIcon={<EditOutlinedIcon sx={{ fontSize: 18 }} />}
                        onClick={() => onEdit(resident)}
                        sx={{ flex: 1, minHeight: 44, borderRadius: '14px' }}
                      >
                        Edit
                      </Button>
                    )}
                    {!vendor && (
                      <Button
                        variant="outlined"
                        startIcon={<PictureAsPdfOutlinedIcon sx={{ fontSize: 18 }} />}
                        onClick={() => onWelcome(resident)}
                        sx={{ flex: 1, minHeight: 44, borderRadius: '14px' }}
                      >
                        PDF
                      </Button>
                    )}
                    {!readOnly && (
                      <IconButton
                        aria-label={`Delete ${resident.name || resident.directoryCode}`}
                        onClick={async () => {
                          if (!await confirm({
                            title: `Delete ${resident.name || resident.directoryCode}?`,
                            body: 'Removes this entry in the working copy. Nothing touches the physical gate until you Send to gate.',
                            action: 'Delete',
                            color: 'red',
                          })) return;
                          try {
                            await gapi('DELETE', `/residents/${encodeURIComponent(resident.directoryCode)}`);
                            setOpen(null);
                            await onReload();
                          } catch (err) {
                            onError(errorText(err));
                          }
                        }}
                        sx={{
                          width: 44,
                          height: 44,
                          borderRadius: '14px',
                          bgcolor: 'var(--md-error-container)',
                          color: 'var(--md-on-error-container)',
                          '&:hover': { bgcolor: 'var(--md-error-container)', filter: 'brightness(0.95)' },
                        }}
                      >
                        <DeleteOutlinedIcon />
                      </IconButton>
                    )}
                  </Stack>
                </Stack>
              )}
            </Stack>
          </Paper>
        );
      })}
    </Stack>
  );
}
