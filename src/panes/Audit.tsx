/**
 * @module web/ui/panes/Audit
 *
 * Access Hygiene & Audit Dashboard: surfaces dormant credentials, active unknown/unassigned cards (with snapshot
 * shortcuts), high-frequency / possibly leaked entry codes, and gate traffic & cycle volume from `tx_history`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CardContent,
  Chip,
  Link,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material';
import type { AccessAuditReply, ResidentRow, TransactionRow, UnknownCardActivity } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { fmtDate, fmtTime } from '../format.ts';
import { usePhone } from '../phone.ts';
import { HourlyActivityChart } from './AuditSections.tsx';

interface AuditProps {
  gapi: GateApi;
  residents: ResidentRow[];
  transactions: TransactionRow[];
  onOpenResident: (resident: ResidentRow) => void;
  onOpenSnap: (transaction: TransactionRow) => void;
}

type AuditTab = 'dormant' | 'dormantCards' | 'dormantCodes' | 'unknown' | 'codes' | 'traffic';

/**
 * Access Hygiene & Insights page (`GET /api/gates/:phone/audit`).
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.residents - Loaded resident/vendor rows for one-click navigation.
 * @param props.transactions - Loaded transaction rows for opening unknown-card snapshots.
 * @param props.onOpenResident - Jumps to a resident/vendor entry.
 * @param props.onOpenSnap - Opens the snapshot viewer for a transaction minute.
 * @returns Rendered React element.
 */
export function Audit({ gapi, residents, transactions, onOpenResident, onOpenSnap }: AuditProps) {
  const [days, setDays] = useState('90');
  const [tab, setTab] = useState<AuditTab>('dormant');
  const [audit, setAudit] = useState<AccessAuditReply | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const phone = usePhone();

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const reply = await gapi<AccessAuditReply>('GET', `/audit?days=${days}`);
      if (reqId.current !== id) return;
      setAudit(reply);
    } catch (err) {
      if (reqId.current !== id) return;
      setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi, days]);
  useEffect(() => { load(); }, [load]);

  const byCode = useMemo(() => new Map(residents.map((res) => [res.directoryCode, res])), [residents]);
  const openByCode = (code: string) => { const found = byCode.get(code); if (found) onOpenResident(found); };
  const openMinuteSnap = (card: UnknownCardActivity) => {
    const match = transactions.find((tx) => tx.minute === card.lastMinute && tx.number === card.cardNumber)
      || transactions.find((tx) => tx.minute === card.lastMinute);
    if (match) {
      onOpenSnap(match);
      return;
    }
    const parsedTs = Date.parse(card.lastSeen);
    const ts = Number.isFinite(parsedTs) ? parsedTs : 0;
    const d = ts ? new Date(ts) : null;
    const minuteMatch = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(card.lastMinute);
    const date = d
      ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`
      : minuteMatch ? `${minuteMatch[2]}/${minuteMatch[3]}/${minuteMatch[1].slice(-2)}` : '';
    const time = d
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : minuteMatch ? `${minuteMatch[4]}:${minuteMatch[5]}` : '';
    onOpenSnap({
      ts,
      minute: card.lastMinute,
      date,
      time,
      eventType: `Card #${card.cardNumber}`,
      number: card.cardNumber,
      lookup: 'card',
      name: '',
      access: '',
      relay: '',
      apb: '',
      directoryCode: '',
      camera: true,
      raw: '',
    });
  };

  const dormantCards = audit?.dormantCards ?? [];
  const dormantCodes = audit?.dormantCodes ?? [];

  if (phone) {
    const mobileTabs: readonly { key: AuditTab; label: string }[] = [
      { key: 'dormant', label: `Dormant Residents (${audit?.dormant.length ?? 0})` },
      { key: 'dormantCards', label: `Dormant Cards (${dormantCards.length})` },
      { key: 'dormantCodes', label: `Dormant Codes (${dormantCodes.length})` },
      { key: 'unknown', label: `Unknown (${audit?.unknownCards.length ?? 0})` },
      { key: 'codes', label: `Codes (${audit?.entryCodes.length ?? 0})` },
      { key: 'traffic', label: 'Daily Volume' },
    ];

    return (
      <Stack spacing={1.5}>
        {/* Borderless 4-pill period selector matching Android InsightsScreen */}
        <Stack direction="row" spacing={1}>
          {['30', '90', '180', '365'].map((opt) => {
            const selected = days === opt;
            return (
              <ButtonBase
                key={opt}
                type="button"
                onClick={() => setDays(opt)}
                aria-pressed={selected}
                sx={{
                  flex: 1,
                  py: 1,
                  borderRadius: '999px',
                  fontSize: '0.875rem',
                  fontWeight: 500,
                  bgcolor: selected ? 'var(--md-primary-container)' : 'var(--md-surface-high)',
                  color: selected ? 'var(--md-on-primary-container)' : 'text.secondary',
                }}
              >
                {opt}d
              </ButtonBase>
            );
          })}
        </Stack>

        {error && <Alert severity="error">{error}</Alert>}

        {audit && (
          <>
            {/* 2x2 borderless tonal KPI tiles matching Android InsightsScreen */}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
              {[
                ['Total Events', audit.traffic.totalEvents.toLocaleString()],
                ['Admits', audit.traffic.admits.toLocaleString()],
                ['Denies', audit.traffic.denies.toLocaleString()],
                ['Open Cycles', audit.traffic.openCycles.toLocaleString()],
              ].map(([label, val]) => (
                <Paper key={label} elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 500, mt: 0.5 }}>{val}</Typography>
                </Paper>
              ))}
            </Box>

            <HourlyActivityChart byHour={audit.traffic.byHour} days={audit.days} phone />

            {/* Borderless tonal scrollable pill switcher */}
            <Box
              sx={{
                display: 'flex',
                gap: '4px',
                p: '4px',
                borderRadius: '999px',
                bgcolor: 'var(--md-surface-high)',
                overflowX: 'auto',
                scrollbarWidth: 'none',
                '&::-webkit-scrollbar': { display: 'none' },
              }}
            >
              {mobileTabs.map((t) => {
                const selected = tab === t.key;
                return (
                  <ButtonBase
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    aria-pressed={selected}
                    sx={{
                      flexShrink: 0,
                      py: 1.1,
                      px: 1.75,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 500,
                      bgcolor: selected ? 'var(--md-primary-container)' : 'transparent',
                      color: selected ? 'var(--md-on-primary-container)' : 'text.secondary',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.label}
                  </ButtonBase>
                );
              })}
            </Box>

            {tab === 'dormant' && (
              <Stack spacing={1.25}>
                {audit.dormant.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No dormant residents in the last {days} days.</Typography>
                  </Paper>
                ) : audit.dormant.map((entry) => (
                  <Paper
                    key={entry.directoryCode}
                    elevation={0}
                    onClick={() => openByCode(entry.directoryCode)}
                    sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)', cursor: 'pointer' }}
                  >
                    <Stack spacing={1}>
                      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{entry.name || `Unit ${entry.directoryCode}`}</Typography>
                        <Chip size="small" color="primary" label={`Unit ${entry.directoryCode}`} sx={{ height: 26 }} />
                      </Stack>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap' }}>
                        <Chip size="small" label={entry.type} sx={{ height: 26 }} />
                        {entry.entryCode && <Chip size="small" color="success" label={`#${entry.entryCode}`} sx={{ height: 26 }} />}
                        <Chip size="small" color="warning" label={entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'} sx={{ height: 26 }} />
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {tab === 'dormantCards' && (
              <Stack spacing={1.25}>
                {dormantCards.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No dormant cards in the last {days} days.</Typography>
                  </Paper>
                ) : dormantCards.map((entry) => (
                  <Paper
                    key={`${entry.directoryCode}-${entry.cardNumber}`}
                    elevation={0}
                    onClick={entry.directoryCode ? () => openByCode(entry.directoryCode) : undefined}
                    sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)', cursor: entry.directoryCode ? 'pointer' : 'default' }}
                  >
                    <Stack spacing={1}>
                      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Card #{entry.cardNumber}</Typography>
                        <Chip
                          size="small"
                          color={entry.directoryCode ? 'primary' : 'default'}
                          label={entry.directoryCode ? `Unit ${entry.directoryCode}` : 'Unassigned'}
                          sx={{ height: 26 }}
                        />
                      </Stack>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap' }}>
                        {entry.name && <Chip size="small" label={entry.name} sx={{ height: 26 }} />}
                        {entry.type && <Chip size="small" label={entry.type} sx={{ height: 26 }} />}
                        <Chip size="small" color="warning" label={entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'} sx={{ height: 26 }} />
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {tab === 'dormantCodes' && (
              <Stack spacing={1.25}>
                {dormantCodes.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No dormant entry codes in the last {days} days.</Typography>
                  </Paper>
                ) : dormantCodes.map((entry) => (
                  <Paper
                    key={`${entry.directoryCode}-${entry.entryCode}`}
                    elevation={0}
                    onClick={entry.directoryCode ? () => openByCode(entry.directoryCode) : undefined}
                    sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)', cursor: entry.directoryCode ? 'pointer' : 'default' }}
                  >
                    <Stack spacing={1}>
                      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                          {entry.name || (entry.directoryCode ? `Unit ${entry.directoryCode}` : 'Unassigned')}
                        </Typography>
                        <Chip size="small" color="primary" label={`#${entry.entryCode}`} sx={{ height: 26 }} />
                      </Stack>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap' }}>
                        {entry.directoryCode && <Chip size="small" label={`Unit ${entry.directoryCode}`} sx={{ height: 26 }} />}
                        {entry.type && <Chip size="small" label={entry.type} sx={{ height: 26 }} />}
                        <Chip size="small" color="warning" label={entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'} sx={{ height: 26 }} />
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {tab === 'unknown' && (
              <Stack spacing={1.25}>
                {audit.unknownCards.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No unknown card activity in the last {days} days.</Typography>
                  </Paper>
                ) : audit.unknownCards.map((card) => (
                  <Paper key={card.cardNumber} elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Stack spacing={1}>
                      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Card #{card.cardNumber}</Typography>
                        <Chip size="small" color="warning" label={`${card.uses} uses`} sx={{ height: 26 }} />
                      </Stack>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {card.admits > 0 && <Chip size="small" color="success" label={`${card.admits} admit`} sx={{ height: 26 }} />}
                        {card.denies > 0 && <Chip size="small" color="error" label={`${card.denies} deny`} sx={{ height: 26 }} />}
                        {card.lastSeen && <Chip size="small" label={`Last ${fmtDate(card.lastSeen)}`} sx={{ height: 26 }} />}
                        {card.hasSnapshot && (
                          <Button size="small" variant="outlined" onClick={() => openMinuteSnap(card)}>Snapshot</Button>
                        )}
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {tab === 'codes' && (
              <Stack spacing={1.25}>
                {audit.entryCodes.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No entry code usage recorded in the last {days} days.</Typography>
                  </Paper>
                ) : audit.entryCodes.map((entry) => (
                  <Paper
                    key={`${entry.directoryCode}-${entry.entryCode}`}
                    elevation={0}
                    onClick={() => openByCode(entry.directoryCode)}
                    sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)', cursor: 'pointer' }}
                  >
                    <Stack spacing={1}>
                      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{entry.name || `Unit ${entry.directoryCode}`}</Typography>
                        <Chip size="small" color={entry.flagged ? 'error' : 'primary'} label={`#${entry.entryCode}`} sx={{ height: 26 }} />
                      </Stack>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap' }}>
                        <Chip size="small" label={`${entry.uses} uses`} sx={{ height: 26 }} />
                        <Chip size="small" label={`${entry.distinctDays} days`} sx={{ height: 26 }} />
                        {entry.offHoursUses > 0 && <Chip size="small" color="warning" label={`${entry.offHoursUses} off-hours`} sx={{ height: 26 }} />}
                        {entry.flagged && <Chip size="small" color="error" label="Flagged" sx={{ height: 26 }} />}
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {tab === 'traffic' && (
              <Stack spacing={1.25}>
                {audit.traffic.byDay.length === 0 ? (
                  <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Typography variant="body2">No daily volume recorded in the last 30 days.</Typography>
                  </Paper>
                ) : [...audit.traffic.byDay].reverse().map((day) => (
                  <Paper key={day.date} elevation={0} sx={{ p: 1.75, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{day.date}</Typography>
                      <Stack direction="row" sx={{ gap: '6px', flexWrap: 'wrap' }}>
                        <Chip size="small" color="success" label={`${day.admits} admit${day.admits === 1 ? '' : 's'}`} sx={{ height: 26 }} />
                        <Chip size="small" color={day.denies > 0 ? 'error' : 'default'} label={`${day.denies} ${day.denies === 1 ? 'deny' : 'denies'}`} sx={{ height: 26 }} />
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </>
        )}
      </Stack>
    );
  }

  return (
    <Stack spacing={2}>
      <Typography variant="h5">Insights</Typography>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Select
          size="small"
          value={days}
          onChange={(event) => setDays(String(event.target.value))}
          inputProps={{ 'aria-label': 'Audit period' }}
        >
          {[['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 180 days'], ['365', 'Last 365 days']].map(([val, label]) => (
            <MenuItem key={val} value={val}>{label}</MenuItem>
          ))}
        </Select>
        <Button variant="outlined" color="inherit" disabled={loading} onClick={load}>Refresh</Button>
        {loading && <Typography variant="body2" color="text.secondary">Loading…</Typography>}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}

      {audit && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
            <Card>
              <CardContent>
                <Typography variant="caption" color="text.secondary">Total Events</Typography>
                <Typography variant="h4">{audit.traffic.totalEvents.toLocaleString()}</Typography>
                <Typography variant="caption" color="text.secondary">Last {audit.days} days</Typography>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <Typography variant="caption" color="text.secondary">Admits</Typography>
                <Typography variant="h4" color={audit.traffic.admits ? 'success.main' : undefined}>
                  {audit.traffic.admits.toLocaleString()}
                </Typography>
                <Typography variant="caption" color="text.secondary">Last {audit.days} days</Typography>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <Typography variant="caption" color="text.secondary">Denies</Typography>
                <Typography variant="h4" color={audit.traffic.denies ? 'error.main' : undefined}>
                  {audit.traffic.denies.toLocaleString()}
                </Typography>
                <Typography variant="caption" color="text.secondary">Last {audit.days} days</Typography>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <Typography variant="caption" color="text.secondary">Open Cycles</Typography>
                <Typography variant="h4">{audit.traffic.openCycles.toLocaleString()}</Typography>
                <Typography variant="caption" color="text.secondary">Last {audit.days} days</Typography>
              </CardContent>
            </Card>
          </Box>

          <HourlyActivityChart byHour={audit.traffic.byHour} days={audit.days} phone={false} />

          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs value={tab} onChange={(_, next: AuditTab) => setTab(next)} variant="scrollable" scrollButtons="auto">
              <Tab value="dormant" label={`Dormant Residents (${audit.dormant.length})`} />
              <Tab value="dormantCards" label={`Dormant Cards (${dormantCards.length})`} />
              <Tab value="dormantCodes" label={`Dormant Codes (${dormantCodes.length})`} />
              <Tab value="unknown" label={`Unknown cards (${audit.unknownCards.length})`} />
              <Tab value="codes" label={`Entry codes (${audit.entryCodes.length})`} />
              <Tab value="traffic" label="Daily Volume" />
            </Tabs>
          </Box>

          {tab === 'dormant' && (
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Active residents and vendors with cards or an entry code who have had zero recorded events in the last {audit.days} days.
                  </Typography>
                  {audit.dormant.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">No dormant residents found.</Typography>
                  ) : (
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Code</TableCell>
                            <TableCell>Name</TableCell>
                            <TableCell>Type</TableCell>
                            <TableCell>Entry code</TableCell>
                            <TableCell>Cards</TableCell>
                            <TableCell>Last seen</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {audit.dormant.map((entry) => (
                            <TableRow key={entry.directoryCode}>
                              <TableCell>{entry.directoryCode}</TableCell>
                              <TableCell>
                                <Link
                                  component="button"
                                  type="button"
                                  onClick={() => openByCode(entry.directoryCode)}
                                  sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                                >
                                  {entry.name}
                                </Link>
                              </TableCell>
                              <TableCell>{entry.type}</TableCell>
                              <TableCell>{entry.entryCode || '—'}</TableCell>
                              <TableCell>{entry.cards.join(', ') || '—'}</TableCell>
                              <TableCell>{entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tab === 'dormantCards' && (
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Assigned cards and remotes with zero recorded events in the last {audit.days} days.
                  </Typography>
                  {dormantCards.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">No dormant cards found.</Typography>
                  ) : (
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Card</TableCell>
                            <TableCell>Owner</TableCell>
                            <TableCell>Type</TableCell>
                            <TableCell>Last seen</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {dormantCards.map((entry) => (
                            <TableRow key={`${entry.directoryCode}-${entry.cardNumber}`}>
                              <TableCell><Typography variant="body2" sx={{ fontWeight: 500 }}>{entry.cardNumber}</Typography></TableCell>
                              <TableCell>
                                {entry.directoryCode ? (
                                  <Link
                                    component="button"
                                    type="button"
                                    onClick={() => openByCode(entry.directoryCode)}
                                    sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                                  >
                                    {entry.name || entry.directoryCode} ({entry.directoryCode})
                                  </Link>
                                ) : <Typography variant="body2" color="text.secondary">Unassigned</Typography>}
                              </TableCell>
                              <TableCell>{entry.type || '—'}</TableCell>
                              <TableCell>{entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tab === 'dormantCodes' && (
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Assigned entry codes with zero recorded events in the last {audit.days} days.
                  </Typography>
                  {dormantCodes.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">No dormant entry codes found.</Typography>
                  ) : (
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Entry code</TableCell>
                            <TableCell>Owner</TableCell>
                            <TableCell>Type</TableCell>
                            <TableCell>Last seen</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {dormantCodes.map((entry) => (
                            <TableRow key={`${entry.directoryCode}-${entry.entryCode}`}>
                              <TableCell><Typography variant="body2" sx={{ fontWeight: 500 }}>{entry.entryCode}</Typography></TableCell>
                              <TableCell>
                                {entry.directoryCode ? (
                                  <Link
                                    component="button"
                                    type="button"
                                    onClick={() => openByCode(entry.directoryCode)}
                                    sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                                  >
                                    {entry.name || entry.directoryCode} ({entry.directoryCode})
                                  </Link>
                                ) : <Typography variant="body2" color="text.secondary">Unassigned</Typography>}
                              </TableCell>
                              <TableCell>{entry.type || '—'}</TableCell>
                              <TableCell>{entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tab === 'unknown' && (
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Card numbers seen in transaction history during the last {audit.days} days that are not assigned to any resident in the working copy.
                  </Typography>
                  {audit.unknownCards.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">No unknown cards seen.</Typography>
                  ) : (
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Card</TableCell>
                            <TableCell>Uses</TableCell>
                            <TableCell>Admits / Denies</TableCell>
                            <TableCell>Last seen</TableCell>
                            <TableCell>Camera</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {audit.unknownCards.map((card) => (
                            <TableRow key={card.cardNumber}>
                              <TableCell><Typography variant="body2" sx={{ fontWeight: 500 }}>{card.cardNumber}</Typography></TableCell>
                              <TableCell>{card.uses}</TableCell>
                              <TableCell>{card.admits} / {card.denies}</TableCell>
                              <TableCell>{fmtTime(card.lastSeen)}</TableCell>
                              <TableCell>
                                {card.hasSnapshot
                                  ? <Button size="small" variant="outlined" onClick={() => openMinuteSnap(card)}>View snapshot</Button>
                                  : <Typography variant="caption" color="text.secondary">—</Typography>}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tab === 'codes' && (
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Admitted entry codes ranked by usage in the last {audit.days} days. High-frequency or heavy off-hours codes are flagged as potential leaks.
                  </Typography>
                  {audit.entryCodes.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">No admitted entry-code uses in this period.</Typography>
                  ) : (
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Entry code</TableCell>
                            <TableCell>Owner</TableCell>
                            <TableCell>Uses</TableCell>
                            <TableCell>Active days</TableCell>
                            <TableCell>Off-hours (11p–5a)</TableCell>
                            <TableCell>Status</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {audit.entryCodes.map((entry) => (
                            <TableRow key={entry.entryCode}>
                              <TableCell><Typography variant="body2" sx={{ fontWeight: 500 }}>{entry.entryCode}</Typography></TableCell>
                              <TableCell>
                                {entry.directoryCode
                                  ? (
                                    <Link
                                      component="button"
                                      type="button"
                                      onClick={() => openByCode(entry.directoryCode)}
                                      sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                                    >
                                      {entry.name || entry.directoryCode} ({entry.directoryCode})
                                    </Link>
                                  )
                                  : <Typography variant="body2" color="text.secondary">Unassigned</Typography>}
                              </TableCell>
                              <TableCell>{entry.uses}</TableCell>
                              <TableCell>{entry.distinctDays}</TableCell>
                              <TableCell>{entry.offHoursUses}</TableCell>
                              <TableCell>
                                {entry.flagged ? <Chip size="small" color="error" label="High usage" /> : <Chip size="small" label="Normal" />}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tab === 'traffic' && (
            <Card>
              <CardContent>
                <Typography variant="h6" gutterBottom>Daily Volume (last 30 days)</Typography>
                {audit.traffic.byDay.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">No daily volume recorded in this period.</Typography>
                ) : (
                  <TableContainer component={Paper} variant="outlined">
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Date</TableCell>
                          <TableCell>Admits</TableCell>
                          <TableCell>Denies</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {[...audit.traffic.byDay].reverse().map((day) => (
                          <TableRow key={day.date}>
                            <TableCell>{day.date}</TableCell>
                            <TableCell>{day.admits}</TableCell>
                            <TableCell>{day.denies}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </Stack>
  );
}
