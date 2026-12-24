/**
 * @module web/ui/panes/Audit
 *
 * Access Hygiene & Audit Dashboard: surfaces dormant credentials, active unknown/unassigned cards (with snapshot
 * shortcuts), high-frequency / possibly leaked entry codes, and gate traffic & cycle volume from `tx_history`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select, SelectOption, Tab, Tabs } from 'material/react';
import type { AccessAuditReply, ResidentRow, UnknownCardActivity } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import type { CardSnapshotTarget } from '../camera/SnapViews.tsx';
import { fmtDate, fmtTime } from '../format.ts';
import { usePhone } from '../phone.ts';
import {
  Alert,
  DataTable,
  Inline,
  InteractiveRow,
  Link,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '../ui/index.ts';
import { HourlyActivityChart } from './AuditSections.tsx';
import { MobileFilterChip } from './MobilePrimitives.tsx';

interface AuditProps {
  gapi: GateApi;
  residents: ResidentRow[];
  onOpenResident: (resident: ResidentRow) => void;
  onOpenSnap: (target: CardSnapshotTarget) => void;
}

type AuditTab = 'dormant' | 'dormantCards' | 'dormantCodes' | 'unknown' | 'codes' | 'traffic';

const AUDIT_TAB_KEYS: readonly AuditTab[] = [
  'dormant',
  'dormantCards',
  'dormantCodes',
  'unknown',
  'codes',
  'traffic',
];

function isAuditTab(value: string | null | undefined): value is AuditTab {
  return typeof value === 'string' && (AUDIT_TAB_KEYS as readonly string[]).includes(value);
}

const PERIOD_OPTIONS: readonly (readonly [string, string])[] = [
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['180', 'Last 180 days'],
  ['365', 'Last 365 days'],
];

const MOBILE_PERIODS: readonly string[] = ['30', '90', '180', '365'];

/**
 * Access Hygiene & Insights page (`GET /api/gates/:phone/audit`).
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.residents - Loaded resident/vendor rows for one-click navigation.
 * @param props.onOpenResident - Jumps to a resident/vendor entry.
 * @param props.onOpenSnap - Opens the snapshot viewer for a transaction minute.
 * @returns Rendered React element.
 */
export function Audit({ gapi, residents, onOpenResident, onOpenSnap }: AuditProps) {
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
  useEffect(() => {
    void load();
  }, [load]);

  const byCode = useMemo(
    () => new Map(residents.map((res) => [res.directoryCode, res])),
    [residents],
  );
  const openByCode = (code: string) => {
    const found = byCode.get(code);
    if (found) onOpenResident(found);
  };
  const openMinuteSnap = (card: UnknownCardActivity) =>
    onOpenSnap({ minute: card.lastMinute, cardNumber: card.cardNumber });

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
      <Stack gap={12}>
        <Inline gap={6} wrap>
          {MOBILE_PERIODS.map((opt) => (
            <MobileFilterChip
              key={opt}
              label={`${opt}d`}
              selected={days === opt}
              onClick={() => setDays(opt)}
            />
          ))}
        </Inline>

        {error && <Alert severity="error">{error}</Alert>}

        {audit && (
          <>
            <div
              style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}
            >
              {[
                ['Total Events', audit.traffic.totalEvents.toLocaleString()],
                ['Admits', audit.traffic.admits.toLocaleString()],
                ['Denies', audit.traffic.denies.toLocaleString()],
                ['Open Cycles', audit.traffic.openCycles.toLocaleString()],
              ].map(([label, val]) => (
                <Surface key={label} level={1} radius="md" pad={16}>
                  <Typography as="span" variant="bodySmall" tone="muted">
                    {label}
                  </Typography>
                  <Typography
                    variant="headlineSmall"
                    tabularNums
                    style={{ fontWeight: 500, marginTop: 4 }}
                  >
                    {val}
                  </Typography>
                </Surface>
              ))}
            </div>

            <HourlyActivityChart byHour={audit.traffic.byHour} days={audit.days} phone />

            <div
              style={{
                display: 'flex',
                gap: 6,
                overflowX: 'auto',
                scrollbarWidth: 'none',
              }}
            >
              {mobileTabs.map((t) => (
                <MobileFilterChip
                  key={t.key}
                  label={t.label}
                  selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                />
              ))}
            </div>

            {tab === 'dormant' && (
              <Stack gap={10}>
                {audit.dormant.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No dormant residents in the last {days} days.
                    </Typography>
                  </Surface>
                ) : (
                  audit.dormant.map((entry) => (
                    <Surface
                      key={entry.directoryCode}
                      level={1}
                      radius="md"
                      pad={0}
                      style={{ overflow: 'hidden' }}
                    >
                      <InteractiveRow
                        onClick={() => openByCode(entry.directoryCode)}
                        style={{
                          flexDirection: 'column',
                          alignItems: 'stretch',
                          gap: 8,
                          padding: 16,
                        }}
                      >
                        <Inline as="span" justify="space-between" align="center" gap={8}>
                          <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
                            {entry.name || `Unit ${entry.directoryCode}`}
                          </Typography>
                          <StatusChip
                            size="sm"
                            tone="primary"
                            label={`Unit ${entry.directoryCode}`}
                          />
                        </Inline>
                        <Inline as="span" gap={6} wrap>
                          <StatusChip size="sm" label={entry.type} />
                          {entry.entryCode && (
                            <StatusChip size="sm" tone="success" label={`#${entry.entryCode}`} />
                          )}
                          <StatusChip
                            size="sm"
                            tone="warning"
                            label={
                              entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'
                            }
                          />
                        </Inline>
                      </InteractiveRow>
                    </Surface>
                  ))
                )}
              </Stack>
            )}

            {tab === 'dormantCards' && (
              <Stack gap={10}>
                {dormantCards.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No dormant cards in the last {days} days.
                    </Typography>
                  </Surface>
                ) : (
                  dormantCards.map((entry) => {
                    const body = (
                      <Stack as="span" gap={8} style={{ width: '100%' }}>
                        <Inline as="span" justify="space-between" align="center" gap={8}>
                          <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
                            Card #{entry.cardNumber}
                          </Typography>
                          <StatusChip
                            size="sm"
                            tone={entry.directoryCode ? 'primary' : 'neutral'}
                            label={
                              entry.directoryCode ? `Unit ${entry.directoryCode}` : 'Unassigned'
                            }
                          />
                        </Inline>
                        <Inline as="span" gap={6} wrap>
                          {entry.name && <StatusChip size="sm" label={entry.name} />}
                          {entry.type && <StatusChip size="sm" label={entry.type} />}
                          <StatusChip
                            size="sm"
                            tone="warning"
                            label={
                              entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'
                            }
                          />
                        </Inline>
                      </Stack>
                    );
                    return (
                      <Surface
                        key={`${entry.directoryCode}-${entry.cardNumber}`}
                        level={1}
                        radius="md"
                        pad={0}
                        style={{ overflow: 'hidden' }}
                      >
                        {entry.directoryCode ? (
                          <InteractiveRow
                            onClick={() => openByCode(entry.directoryCode)}
                            style={{ flexDirection: 'column', alignItems: 'stretch', padding: 16 }}
                          >
                            {body}
                          </InteractiveRow>
                        ) : (
                          <div style={{ padding: 16 }}>{body}</div>
                        )}
                      </Surface>
                    );
                  })
                )}
              </Stack>
            )}

            {tab === 'dormantCodes' && (
              <Stack gap={10}>
                {dormantCodes.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No dormant entry codes in the last {days} days.
                    </Typography>
                  </Surface>
                ) : (
                  dormantCodes.map((entry) => {
                    const body = (
                      <Stack as="span" gap={8} style={{ width: '100%' }}>
                        <Inline as="span" justify="space-between" align="center" gap={8}>
                          <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
                            {entry.name ||
                              (entry.directoryCode ? `Unit ${entry.directoryCode}` : 'Unassigned')}
                          </Typography>
                          <StatusChip size="sm" tone="primary" label={`#${entry.entryCode}`} />
                        </Inline>
                        <Inline as="span" gap={6} wrap>
                          {entry.directoryCode && (
                            <StatusChip size="sm" label={`Unit ${entry.directoryCode}`} />
                          )}
                          {entry.type && <StatusChip size="sm" label={entry.type} />}
                          <StatusChip
                            size="sm"
                            tone="warning"
                            label={
                              entry.lastSeen ? `Last seen ${fmtDate(entry.lastSeen)}` : 'Never seen'
                            }
                          />
                        </Inline>
                      </Stack>
                    );
                    return (
                      <Surface
                        key={`${entry.directoryCode}-${entry.entryCode}`}
                        level={1}
                        radius="md"
                        pad={0}
                        style={{ overflow: 'hidden' }}
                      >
                        {entry.directoryCode ? (
                          <InteractiveRow
                            onClick={() => openByCode(entry.directoryCode)}
                            style={{ flexDirection: 'column', alignItems: 'stretch', padding: 16 }}
                          >
                            {body}
                          </InteractiveRow>
                        ) : (
                          <div style={{ padding: 16 }}>{body}</div>
                        )}
                      </Surface>
                    );
                  })
                )}
              </Stack>
            )}

            {tab === 'unknown' && (
              <Stack gap={10}>
                {audit.unknownCards.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No unknown card activity in the last {days} days.
                    </Typography>
                  </Surface>
                ) : (
                  audit.unknownCards.map((card) => (
                    <Surface key={card.cardNumber} level={1} radius="md" pad={16}>
                      <Stack gap={8}>
                        <Inline justify="space-between" align="center" gap={8}>
                          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                            Card #{card.cardNumber}
                          </Typography>
                          <StatusChip size="sm" tone="warning" label={`${card.uses} uses`} />
                        </Inline>
                        <Inline gap={6} wrap align="center">
                          {card.admits > 0 && (
                            <StatusChip size="sm" tone="success" label={`${card.admits} admit`} />
                          )}
                          {card.denies > 0 && (
                            <StatusChip size="sm" tone="error" label={`${card.denies} deny`} />
                          )}
                          {card.lastSeen && (
                            <StatusChip size="sm" label={`Last ${fmtDate(card.lastSeen)}`} />
                          )}
                          {card.hasSnapshot && (
                            <Button size="s" variant="tonal" onClick={() => openMinuteSnap(card)}>
                              Snapshot
                            </Button>
                          )}
                        </Inline>
                      </Stack>
                    </Surface>
                  ))
                )}
              </Stack>
            )}

            {tab === 'codes' && (
              <Stack gap={10}>
                {audit.entryCodes.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No entry code usage recorded in the last {days} days.
                    </Typography>
                  </Surface>
                ) : (
                  audit.entryCodes.map((entry) => (
                    <Surface
                      key={`${entry.directoryCode}-${entry.entryCode}`}
                      level={1}
                      radius="md"
                      pad={0}
                      style={{ overflow: 'hidden' }}
                    >
                      <InteractiveRow
                        onClick={() => openByCode(entry.directoryCode)}
                        style={{
                          flexDirection: 'column',
                          alignItems: 'stretch',
                          gap: 8,
                          padding: 16,
                        }}
                      >
                        <Inline as="span" justify="space-between" align="center" gap={8}>
                          <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
                            {entry.name || `Unit ${entry.directoryCode}`}
                          </Typography>
                          <StatusChip
                            size="sm"
                            tone={entry.flagged ? 'error' : 'primary'}
                            label={`#${entry.entryCode}`}
                          />
                        </Inline>
                        <Inline as="span" gap={6} wrap>
                          <StatusChip size="sm" label={`${entry.uses} uses`} />
                          <StatusChip size="sm" label={`${entry.distinctDays} days`} />
                          {entry.offHoursUses > 0 && (
                            <StatusChip
                              size="sm"
                              tone="warning"
                              label={`${entry.offHoursUses} off-hours`}
                            />
                          )}
                          {entry.flagged && <StatusChip size="sm" tone="error" label="Flagged" />}
                        </Inline>
                      </InteractiveRow>
                    </Surface>
                  ))
                )}
              </Stack>
            )}

            {tab === 'traffic' && (
              <Stack gap={10}>
                {audit.traffic.byDay.length === 0 ? (
                  <Surface level={1} radius="md" pad={16}>
                    <Typography variant="bodyMedium">
                      No daily volume recorded in the last 30 days.
                    </Typography>
                  </Surface>
                ) : (
                  [...audit.traffic.byDay].reverse().map((day) => (
                    <Surface key={day.date} level={1} radius="md" pad={14}>
                      <Inline justify="space-between" align="center" gap={8}>
                        <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                          {day.date}
                        </Typography>
                        <Inline gap={6} wrap>
                          <StatusChip
                            size="sm"
                            tone="success"
                            label={`${day.admits} admit${day.admits === 1 ? '' : 's'}`}
                          />
                          <StatusChip
                            size="sm"
                            tone={day.denies > 0 ? 'error' : 'neutral'}
                            label={`${day.denies} ${day.denies === 1 ? 'deny' : 'denies'}`}
                          />
                        </Inline>
                      </Inline>
                    </Surface>
                  ))
                )}
              </Stack>
            )}
          </>
        )}
      </Stack>
    );
  }

  return (
    <Stack gap={16}>
      <Typography as="h1" variant="headlineSmall">
        Insights
      </Typography>
      <Inline gap={12} wrap align="center">
        <Select
          variant="filled"
          label="Audit period"
          value={days}
          onChange={(event) => {
            const next = event.detail.value;
            if (next) setDays(next);
          }}
        >
          {PERIOD_OPTIONS.map(([val, label]) => (
            <SelectOption key={val} value={val} label={label} />
          ))}
        </Select>
        <Button variant="tonal" disabled={loading} onClick={load}>
          Refresh
        </Button>
        {loading && (
          <Typography as="span" variant="bodyMedium" tone="muted">
            Loading…
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}

      {audit && (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 16,
            }}
          >
            <Surface level={1} radius="lg" pad={16}>
              <Typography as="span" variant="bodySmall" tone="muted">
                Total Events
              </Typography>
              <Typography variant="headlineMedium" tabularNums>
                {audit.traffic.totalEvents.toLocaleString()}
              </Typography>
              <Typography as="span" variant="bodySmall" tone="muted">
                Last {audit.days} days
              </Typography>
            </Surface>
            <Surface level={1} radius="lg" pad={16}>
              <Typography as="span" variant="bodySmall" tone="muted">
                Admits
              </Typography>
              <Typography
                variant="headlineMedium"
                tabularNums
                tone={audit.traffic.admits ? 'success' : undefined}
              >
                {audit.traffic.admits.toLocaleString()}
              </Typography>
              <Typography as="span" variant="bodySmall" tone="muted">
                Last {audit.days} days
              </Typography>
            </Surface>
            <Surface level={1} radius="lg" pad={16}>
              <Typography as="span" variant="bodySmall" tone="muted">
                Denies
              </Typography>
              <Typography
                variant="headlineMedium"
                tabularNums
                tone={audit.traffic.denies ? 'error' : undefined}
              >
                {audit.traffic.denies.toLocaleString()}
              </Typography>
              <Typography as="span" variant="bodySmall" tone="muted">
                Last {audit.days} days
              </Typography>
            </Surface>
            <Surface level={1} radius="lg" pad={16}>
              <Typography as="span" variant="bodySmall" tone="muted">
                Open Cycles
              </Typography>
              <Typography variant="headlineMedium" tabularNums>
                {audit.traffic.openCycles.toLocaleString()}
              </Typography>
              <Typography as="span" variant="bodySmall" tone="muted">
                Last {audit.days} days
              </Typography>
            </Surface>
          </div>

          <HourlyActivityChart byHour={audit.traffic.byHour} days={audit.days} phone={false} />

          <div style={{ borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)' }}>
            <Tabs
              value={tab}
              scrollable
              aria-label="Insights sections"
              onChange={(event) => {
                const next = event.detail.value;
                if (isAuditTab(next)) setTab(next);
              }}
            >
              <Tab value="dormant" label={`Dormant Residents (${audit.dormant.length})`} />
              <Tab value="dormantCards" label={`Dormant Cards (${dormantCards.length})`} />
              <Tab value="dormantCodes" label={`Dormant Codes (${dormantCodes.length})`} />
              <Tab value="unknown" label={`Unknown cards (${audit.unknownCards.length})`} />
              <Tab value="codes" label={`Entry codes (${audit.entryCodes.length})`} />
              <Tab value="traffic" label="Daily Volume" />
            </Tabs>
          </div>

          {tab === 'dormant' && (
            <Stack gap={12}>
              <Typography variant="bodyMedium" tone="muted">
                Active residents and vendors with cards or an entry code who have had zero recorded
                events in the last {audit.days} days.
              </Typography>
              {audit.dormant.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No dormant residents found.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Code</TableCell>
                        <TableCell header>Name</TableCell>
                        <TableCell header>Type</TableCell>
                        <TableCell header>Entry code</TableCell>
                        <TableCell header>Cards</TableCell>
                        <TableCell header>Last seen</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {audit.dormant.map((entry) => (
                        <TableRow key={entry.directoryCode}>
                          <TableCell label="Code">{entry.directoryCode}</TableCell>
                          <TableCell label="Name">
                            <Link onClick={() => openByCode(entry.directoryCode)}>
                              {entry.name}
                            </Link>
                          </TableCell>
                          <TableCell label="Type">{entry.type}</TableCell>
                          <TableCell label="Entry code">{entry.entryCode || '—'}</TableCell>
                          <TableCell label="Cards">{entry.cards.join(', ') || '—'}</TableCell>
                          <TableCell label="Last seen">
                            {entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}

          {tab === 'dormantCards' && (
            <Stack gap={12}>
              <Typography variant="bodyMedium" tone="muted">
                Assigned cards and remotes with zero recorded events in the last {audit.days} days.
              </Typography>
              {dormantCards.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No dormant cards found.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Card</TableCell>
                        <TableCell header>Owner</TableCell>
                        <TableCell header>Type</TableCell>
                        <TableCell header>Last seen</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {dormantCards.map((entry) => (
                        <TableRow key={`${entry.directoryCode}-${entry.cardNumber}`}>
                          <TableCell label="Card">
                            <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                              {entry.cardNumber}
                            </Typography>
                          </TableCell>
                          <TableCell label="Owner">
                            {entry.directoryCode ? (
                              <Link onClick={() => openByCode(entry.directoryCode)}>
                                {entry.name || entry.directoryCode} ({entry.directoryCode})
                              </Link>
                            ) : (
                              <Typography as="span" variant="bodyMedium" tone="muted">
                                Unassigned
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell label="Type">{entry.type || '—'}</TableCell>
                          <TableCell label="Last seen">
                            {entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}

          {tab === 'dormantCodes' && (
            <Stack gap={12}>
              <Typography variant="bodyMedium" tone="muted">
                Assigned entry codes with zero recorded events in the last {audit.days} days.
              </Typography>
              {dormantCodes.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No dormant entry codes found.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Entry code</TableCell>
                        <TableCell header>Owner</TableCell>
                        <TableCell header>Type</TableCell>
                        <TableCell header>Last seen</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {dormantCodes.map((entry) => (
                        <TableRow key={`${entry.directoryCode}-${entry.entryCode}`}>
                          <TableCell label="Entry code">
                            <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                              {entry.entryCode}
                            </Typography>
                          </TableCell>
                          <TableCell label="Owner">
                            {entry.directoryCode ? (
                              <Link onClick={() => openByCode(entry.directoryCode)}>
                                {entry.name || entry.directoryCode} ({entry.directoryCode})
                              </Link>
                            ) : (
                              <Typography as="span" variant="bodyMedium" tone="muted">
                                Unassigned
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell label="Type">{entry.type || '—'}</TableCell>
                          <TableCell label="Last seen">
                            {entry.lastSeen ? fmtTime(entry.lastSeen) : 'Never'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}

          {tab === 'unknown' && (
            <Stack gap={12}>
              <Typography variant="bodyMedium" tone="muted">
                Card numbers seen in transaction history during the last {audit.days} days that are
                not assigned to any resident in the working copy.
              </Typography>
              {audit.unknownCards.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No unknown cards seen.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Card</TableCell>
                        <TableCell header>Uses</TableCell>
                        <TableCell header>Admits / Denies</TableCell>
                        <TableCell header>Last seen</TableCell>
                        <TableCell header>Camera</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {audit.unknownCards.map((card) => (
                        <TableRow key={card.cardNumber}>
                          <TableCell label="Card">
                            <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                              {card.cardNumber}
                            </Typography>
                          </TableCell>
                          <TableCell label="Uses">{card.uses}</TableCell>
                          <TableCell label="Admits / Denies">
                            {card.admits} / {card.denies}
                          </TableCell>
                          <TableCell label="Last seen">{fmtTime(card.lastSeen)}</TableCell>
                          <TableCell label="Camera">
                            {card.hasSnapshot ? (
                              <Button size="s" variant="tonal" onClick={() => openMinuteSnap(card)}>
                                View snapshot
                              </Button>
                            ) : (
                              <Typography as="span" variant="bodySmall" tone="muted">
                                —
                              </Typography>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}

          {tab === 'codes' && (
            <Stack gap={12}>
              <Typography variant="bodyMedium" tone="muted">
                Admitted entry codes ranked by usage in the last {audit.days} days. High-frequency
                or heavy off-hours codes are flagged as potential leaks.
              </Typography>
              {audit.entryCodes.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No admitted entry-code uses in this period.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Entry code</TableCell>
                        <TableCell header>Owner</TableCell>
                        <TableCell header>Uses</TableCell>
                        <TableCell header>Active days</TableCell>
                        <TableCell header>Off-hours (11p–5a)</TableCell>
                        <TableCell header>Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {audit.entryCodes.map((entry) => (
                        <TableRow key={entry.entryCode}>
                          <TableCell label="Entry code">
                            <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                              {entry.entryCode}
                            </Typography>
                          </TableCell>
                          <TableCell label="Owner">
                            {entry.directoryCode ? (
                              <Link onClick={() => openByCode(entry.directoryCode)}>
                                {entry.name || entry.directoryCode} ({entry.directoryCode})
                              </Link>
                            ) : (
                              <Typography as="span" variant="bodyMedium" tone="muted">
                                Unassigned
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell label="Uses">{entry.uses}</TableCell>
                          <TableCell label="Active days">{entry.distinctDays}</TableCell>
                          <TableCell label="Off-hours (11p–5a)">{entry.offHoursUses}</TableCell>
                          <TableCell label="Status">
                            {entry.flagged ? (
                              <StatusChip size="sm" tone="error" label="High usage" />
                            ) : (
                              <StatusChip size="sm" label="Normal" />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}

          {tab === 'traffic' && (
            <Stack gap={12}>
              <Typography as="h2" variant="titleLarge">
                Daily Volume (last 30 days)
              </Typography>
              {audit.traffic.byDay.length === 0 ? (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="bodyMedium" tone="muted">
                    No daily volume recorded in this period.
                  </Typography>
                </Surface>
              ) : (
                <TableContainer>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Date</TableCell>
                        <TableCell header>Admits</TableCell>
                        <TableCell header>Denies</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {[...audit.traffic.byDay].reverse().map((day) => (
                        <TableRow key={day.date}>
                          <TableCell label="Date">{day.date}</TableCell>
                          <TableCell label="Admits">{day.admits}</TableCell>
                          <TableCell label="Denies">{day.denies}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
